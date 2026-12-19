import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/db";
import { crearFerreteriaConUsuario, borrarFixture } from "@/lib/test-fixtures";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
import { auth } from "@/lib/auth";
import { POST } from "./route";
import { PATCH } from "./[id]/route";
import { GET as BUSCAR } from "./buscar/route";
import { GET as EXPORTAR } from "./exportar-uruware/route";
import { POST as IMPORTAR } from "./importar-uruware/route";

const mockAuth = auth as unknown as ReturnType<typeof vi.fn>;

function sesionDe(usuarioId: string, ferreteriaId: string, rol: "DUENO" | "CAJERO" | "DEPOSITO") {
  mockAuth.mockResolvedValue({
    user: { id: usuarioId, ferreteriaId, ferreteriaNombre: "", rol, isSuperAdmin: false, soporte: false, emitidoEn: Date.now() },
  });
}

describe("productos: datos para comprobantes y exportación para Uruware", () => {
  const sufijo = `uruware-${Date.now()}`;
  let ferreteria: { id: string };
  let dueno: { id: string };
  let cajero: { id: string };
  let deposito: { id: string };
  let otraFerreteria: { id: string };
  let otroDueno: { id: string };
  let subCategoriaId: string;
  let marcaId: string;

  beforeAll(async () => {
    ({ ferreteria, usuario: dueno } = await crearFerreteriaConUsuario(sufijo, "DUENO"));
    const miembro = async (email: string, rol: "CAJERO" | "DEPOSITO") => {
      const usuario = await prisma.usuario.create({ data: { email, estado: "ACTIVO" } });
      await prisma.ferreteriaUsuario.create({ data: { ferreteriaId: ferreteria.id, usuarioId: usuario.id, rol } });
      return usuario;
    };
    cajero = await miembro(`${sufijo}-cajero@test.gea`, "CAJERO");
    deposito = await miembro(`${sufijo}-deposito@test.gea`, "DEPOSITO");
    ({ ferreteria: otraFerreteria, usuario: otroDueno } = await crearFerreteriaConUsuario(`${sufijo}-otra`, "DUENO"));

    const cat = await prisma.categoria.create({ data: { ferreteriaId: ferreteria.id, nombre: "Cat" } });
    subCategoriaId = (await prisma.subCategoria.create({ data: { ferreteriaId: ferreteria.id, categoriaId: cat.id, nombre: "Sub" } })).id;
    marcaId = (await prisma.marca.create({ data: { ferreteriaId: ferreteria.id, nombre: "Marca" } })).id;
  });

  afterAll(async () => {
    for (const f of [ferreteria.id, otraFerreteria.id]) {
      await prisma.auditLog.deleteMany({ where: { ferreteriaId: f } });
      await prisma.producto.deleteMany({ where: { ferreteriaId: f } });
    }
    await prisma.ferreteriaUsuario.deleteMany({ where: { usuarioId: { in: [cajero.id, deposito.id] } } });
    await prisma.usuario.deleteMany({ where: { id: { in: [cajero.id, deposito.id] } } });
    await borrarFixture(ferreteria.id, [dueno.id]);
    await borrarFixture(otraFerreteria.id, [otroDueno.id]);
  });

  let n = 0;
  const alta = (extra: Record<string, unknown> = {}) => {
    n += 1;
    return POST(new Request("http://test/api/productos", {
      method: "POST",
      body: JSON.stringify({ codigo: `U-${sufijo}-${n}`, descripcion: `Producto ${n}`, subCategoriaId, marcaId, ...extra }),
    }));
  };
  const editar = (id: string, cambios: Record<string, unknown>) =>
    PATCH(new Request(`http://test/api/productos/${id}`, { method: "PATCH", body: JSON.stringify(cambios) }), { params: { id } });
  const leer = (id: string) => prisma.producto.findUniqueOrThrow({ where: { id } });

  it("un producto nuevo sin esos datos queda con unidad N/A, IVA 22% y sin descripción adicional", async () => {
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    const res = await alta();
    expect(res.status).toBe(201);
    const p = await leer((await res.json()).producto.id);
    expect(p).toMatchObject({ unidadMedida: "N/A", ivaDefecto: "TOTAL", descripcionAdicional: null });
  });

  it("se pueden indicar al crear: la unidad se guarda en mayúsculas y la descripción adicional sin espacios de más", async () => {
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    const res = await alta({ unidadMedida: " kg ", ivaDefecto: "EXENTO", descripcionAdicional: "  c/u  " });
    expect(res.status).toBe(201);
    expect(await leer((await res.json()).producto.id)).toMatchObject({ unidadMedida: "KG", ivaDefecto: "EXENTO", descripcionAdicional: "c/u" });
  });

  it("valida: unidad de más de 4 caracteres o vacía, IVA desconocido, descripción adicional larguísima", async () => {
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    expect((await alta({ unidadMedida: "UNIDAD" })).status).toBe(400);
    expect((await alta({ unidadMedida: "   " })).status).toBe(400);
    expect((await alta({ ivaDefecto: "MINIMA" })).status).toBe(400);
    expect((await alta({ descripcionAdicional: "x".repeat(1001) })).status).toBe(400);
  });

  it("se editan: la descripción adicional vacía la limpia (NULL) y la unidad vuelve a mayúsculas", async () => {
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    const id = (await (await alta({ descripcionAdicional: "algo" })).json()).producto.id;
    expect((await editar(id, { unidadMedida: "mt", ivaDefecto: "EXENTO", descripcionAdicional: "" })).status).toBe(200);
    expect(await leer(id)).toMatchObject({ unidadMedida: "MT", ivaDefecto: "EXENTO", descripcionAdicional: null });
    expect((await editar(id, { ivaDefecto: "OTRO" })).status).toBe(400);
    expect((await editar(id, { unidadMedida: "LARGA" })).status).toBe(400);
  });

  it("Depósito puede editarlos (edita fichas); Cajero no", async () => {
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    const id = (await (await alta()).json()).producto.id;
    sesionDe(deposito.id, ferreteria.id, "DEPOSITO");
    expect((await editar(id, { unidadMedida: "UN" })).status).toBe(200);
    sesionDe(cajero.id, ferreteria.id, "CAJERO");
    expect((await editar(id, { unidadMedida: "KG" })).status).toBe(403);
    expect((await leer(id)).unidadMedida).toBe("UN");
  });

  it("la búsqueda de productos (la que usa Ventas) devuelve el IVA del producto", async () => {
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    const creado = (await (await alta({ ivaDefecto: "EXENTO" })).json()).producto;
    const res = await BUSCAR(new Request(`http://test/api/productos/buscar?id=${creado.id}`));
    const { productos } = await res.json();
    expect(productos[0]).toMatchObject({ id: creado.id, ivaDefecto: "EXENTO" });
  });

  describe("exportar para Uruware", () => {
    const pedir = (consulta: string) => EXPORTAR(new Request(`http://test/api/productos/exportar-uruware${consulta}`));
    const exportar = async (moneda?: "UYU" | "USD") => {
      const res = await pedir(moneda ? `?moneda=${moneda}` : "");
      return { res, texto: res.status === 200 ? await res.text() : "" };
    };

    it("una línea por producto activo, con el formato de Uruware, y solo de esta ferretería", async () => {
      sesionDe(dueno.id, ferreteria.id, "DUENO");
      const unico = `EXP-${sufijo}`;
      await prisma.producto.createMany({
        data: [
          { ferreteriaId: ferreteria.id, codigo: `${unico}-A`, descripcion: 'Bolso de herramientas 19" 0,50 L', subCategoriaId, marcaId, precioVenta: 359.83, unidadMedida: "UN", ivaDefecto: "TOTAL" },
          { ferreteriaId: ferreteria.id, codigo: `${unico}-B`, descripcion: "Cable exento", subCategoriaId, marcaId, precioVenta: 100, unidadMedida: "MT", ivaDefecto: "EXENTO", descripcionAdicional: "rollo" },
          { ferreteriaId: ferreteria.id, codigo: `${unico}-C`, descripcion: "Dado de baja", subCategoriaId, marcaId, activo: false },
          { ferreteriaId: ferreteria.id, codigo: `${unico}-D`, descripcion: "N".repeat(95), subCategoriaId, marcaId, moneda: "USD", precioVenta: 12 },
        ],
      });
      const ajeno = await prisma.categoria.create({ data: { ferreteriaId: otraFerreteria.id, nombre: "C" } });
      const subAjena = await prisma.subCategoria.create({ data: { ferreteriaId: otraFerreteria.id, categoriaId: ajeno.id, nombre: "S" } });
      const marcaAjena = await prisma.marca.create({ data: { ferreteriaId: otraFerreteria.id, nombre: "M" } });
      await prisma.producto.create({ data: { ferreteriaId: otraFerreteria.id, codigo: `${unico}-AJENO`, descripcion: "De otra ferretería", subCategoriaId: subAjena.id, marcaId: marcaAjena.id } });

      const { res, texto } = await exportar();
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Type")).toContain("text/plain; charset=utf-8");
      expect(res.headers.get("Content-Disposition")).toMatch(/^attachment; filename="productos-uruware-\d{4}-\d{2}-\d{2}\.txt"$/);

      expect(texto.endsWith("\r\n")).toBe(true);
      const lineas = texto.split("\r\n").slice(0, -1);
      expect(lineas.every((l) => l.split(";").length === 8)).toBe(true);
      expect(texto.charCodeAt(0)).not.toBe(0xfeff); // sin BOM

      expect(lineas).toContain(`INT1;${unico}-A;Bolso de herramientas 19" 0,50 L;UN;359.83;3;;UYU`);
      expect(lineas).toContain(`INT1;${unico}-B;Cable exento;MT;100;1;rollo;UYU`);
      expect(texto).not.toContain(`${unico}-C`); // dado de baja
      expect(texto).not.toContain("AJENO"); // otra ferretería
      const dolares = lineas.find((l) => l.includes(`${unico}-D`))!.split(";");
      expect(dolares[7]).toBe("USD"); // un solo archivo: el producto en dólares viaja con su moneda
      expect(dolares[2]).toHaveLength(80);
      expect(Number(res.headers.get("X-Nombres-Cortados"))).toBeGreaterThanOrEqual(1);
      expect(Number(res.headers.get("X-Productos-Exportados"))).toBe(lineas.length);
    });

    it("con ?moneda= se puede bajar solo un lote (para probar), con el nombre largo cortado a 80", async () => {
      sesionDe(dueno.id, ferreteria.id, "DUENO");
      const { res, texto } = await exportar("USD");
      expect(res.headers.get("Content-Disposition")).toMatch(/filename="productos-uruware-dolares-/);
      const larga = texto.split("\r\n").find((l) => l.includes(`EXP-${sufijo}-D`))!.split(";");
      expect(larga[2]).toHaveLength(80);
      expect(larga[6]).toBe("N".repeat(95)); // el nombre completo quedó en la descripción adicional
      expect(larga[7]).toBe("USD");
      expect(texto).not.toContain(`EXP-${sufijo}-A`);
      expect(Number(res.headers.get("X-Nombres-Cortados"))).toBeGreaterThanOrEqual(1);
    });

    it("el resumen cuenta por moneda, y una moneda inválida no descarga nada", async () => {
      sesionDe(dueno.id, ferreteria.id, "DUENO");
      const resumen = await (await pedir("?resumen=1")).json();
      expect(resumen.total).toBe(resumen.pesos.productos + resumen.dolares.productos);
      expect(resumen.dolares.productos).toBeGreaterThanOrEqual(1);
      expect(resumen.dolares.nombresCortados).toBeGreaterThanOrEqual(1);
      expect(resumen.pesos.exentos).toBeGreaterThanOrEqual(1);
      expect((await pedir("?moneda=EUR")).status).toBe(400);
    });

    it("lo puede descargar quien ve productos (Cajero, Depósito); sin sesión no", async () => {
      for (const [u, rol] of [[cajero.id, "CAJERO"], [deposito.id, "DEPOSITO"]] as const) {
        sesionDe(u, ferreteria.id, rol);
        expect((await exportar()).res.status).toBe(200);
      }
      mockAuth.mockResolvedValue(null);
      expect((await pedir("")).status).toBe(401);
    });
  });

  describe("importar desde Uruware: modo soporte", () => {
    const enviar = (aplicar: boolean, crearNuevos = false) => {
      const fd = new FormData();
      fd.set("archivo", new File(["INT1,imp-" + sufijo + ",Producto importado,N/A ,10.000000,3,,UYU,,\r\n"], "listado.txt"));
      if (aplicar) fd.set("aplicar", "1");
      if (crearNuevos) fd.set("crearNuevos", "1");
      return IMPORTAR(new Request("http://test/api/productos/importar-uruware", { method: "POST", body: fd }));
    };
    const comoSoporte = () => mockAuth.mockResolvedValue({
      user: { id: dueno.id, ferreteriaId: ferreteria.id, ferreteriaNombre: "", rol: "DUENO", isSuperAdmin: true, soporte: true, emitidoEn: Date.now() },
    });

    it("en soporte se puede ver la vista previa, pero no aplicar (y no se escribe nada)", async () => {
      comoSoporte();
      const vista = await enviar(false);
      expect(vista.status).toBe(200);
      expect((await vista.json()).aplicado).toBe(false);

      const aplicar = await enviar(true);
      expect(aplicar.status).toBe(403);
      expect((await aplicar.json()).error).toMatch(/vista previa/);
      expect(await prisma.producto.count({ where: { ferreteriaId: ferreteria.id, codigo: `imp-${sufijo}` } })).toBe(0);
    });

    it("el dueño sí aplica; sin sesión, 401", async () => {
      sesionDe(dueno.id, ferreteria.id, "DUENO");
      const res = await enviar(true, true);
      expect(res.status).toBe(200);
      expect(await prisma.producto.count({ where: { ferreteriaId: ferreteria.id, codigo: `imp-${sufijo}` } })).toBe(1);
      mockAuth.mockResolvedValue(null);
      expect((await enviar(false)).status).toBe(401);
    });
  });
});
