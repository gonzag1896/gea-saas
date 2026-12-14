import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { prisma } from "@/lib/db";
import { crearFerreteriaConUsuario, borrarFixture } from "@/lib/test-fixtures";

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
import { auth } from "@/lib/auth";
import { POST } from "./route";
import { GET as BUSCAR } from "../buscar/route";

const mockAuth = auth as unknown as ReturnType<typeof vi.fn>;

function sesionDe(usuarioId: string, ferreteriaId: string, rol: "DUENO" | "CAJERO" | "DEPOSITO", soporte = false) {
  mockAuth.mockResolvedValue({
    user: { id: usuarioId, ferreteriaId, ferreteriaNombre: "", rol, isSuperAdmin: false, soporte, emitidoEn: Date.now() },
  });
}

const asociar = (productoId: string, codigoBarras: unknown) =>
  POST(new Request("http://test/api/productos/asociar-codigo-barras", { method: "POST", body: JSON.stringify({ productoId, codigoBarras }) }));
const escanear = async (codigo: string) =>
  (await (await BUSCAR(new Request(`http://test/api/productos/buscar?codigoBarras=${encodeURIComponent(codigo)}`))).json()).productos as { id: string }[];

describe("POST /api/productos/asociar-codigo-barras — el catálogo aprende los códigos al escanear", () => {
  const sufijo = `barras-${Date.now()}`;
  let ferreteria: { id: string };
  let dueno: { id: string };
  let cajero: { id: string };
  let deposito: { id: string };
  let otraFerreteria: { id: string };
  let otroDueno: { id: string };
  let subCategoriaId: string;
  let marcaId: string;
  let subOtra: string;
  let marcaOtra: string;

  beforeAll(async () => {
    ({ ferreteria, usuario: dueno } = await crearFerreteriaConUsuario(sufijo, "DUENO"));
    const crearMiembro = async (email: string, rol: "CAJERO" | "DEPOSITO") => {
      const usuario = await prisma.usuario.create({ data: { email, estado: "ACTIVO" } });
      await prisma.ferreteriaUsuario.create({ data: { ferreteriaId: ferreteria.id, usuarioId: usuario.id, rol } });
      return usuario;
    };
    cajero = await crearMiembro(`${sufijo}-cajero@test.gea`, "CAJERO");
    deposito = await crearMiembro(`${sufijo}-deposito@test.gea`, "DEPOSITO");
    ({ ferreteria: otraFerreteria, usuario: otroDueno } = await crearFerreteriaConUsuario(`${sufijo}-otra`, "DUENO"));

    const categoria = await prisma.categoria.create({ data: { ferreteriaId: ferreteria.id, nombre: "Cat" } });
    subCategoriaId = (await prisma.subCategoria.create({ data: { ferreteriaId: ferreteria.id, categoriaId: categoria.id, nombre: "Sub" } })).id;
    marcaId = (await prisma.marca.create({ data: { ferreteriaId: ferreteria.id, nombre: "Marca" } })).id;
    const catOtra = await prisma.categoria.create({ data: { ferreteriaId: otraFerreteria.id, nombre: "Cat" } });
    subOtra = (await prisma.subCategoria.create({ data: { ferreteriaId: otraFerreteria.id, categoriaId: catOtra.id, nombre: "Sub" } })).id;
    marcaOtra = (await prisma.marca.create({ data: { ferreteriaId: otraFerreteria.id, nombre: "Marca" } })).id;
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
  const crearProducto = (extra: Record<string, unknown> = {}, ferreteriaId = ferreteria.id) => {
    n += 1;
    return prisma.producto.create({
      data: {
        ferreteriaId, codigo: `FAC-${sufijo}-${n}`, descripcion: `Producto ${n}`,
        subCategoriaId: ferreteriaId === ferreteria.id ? subCategoriaId : subOtra,
        marcaId: ferreteriaId === ferreteria.id ? marcaId : marcaOtra,
        ...extra,
      },
    });
  };
  const codigoDe = async (id: string) => (await prisma.producto.findUniqueOrThrow({ where: { id } })).codigoBarras;

  it("el caso real: producto con código de factura 123; se escanea 456, se asocia, y el escaneo siguiente lo trae", async () => {
    const producto = await crearProducto({ codigo: `123-${sufijo}` });
    sesionDe(cajero.id, ferreteria.id, "CAJERO");

    expect(await escanear("456")).toEqual([]); // desconocido: hoy diría "ningún producto..."
    const res = await asociar(producto.id, "456");
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, producto: { id: producto.id, codigoBarras: "456" } });

    const encontrados = await escanear("456");
    expect(encontrados.map((p) => p.id)).toEqual([producto.id]);
    // el código de la factura sigue siendo el mismo: no se tocó
    expect((await prisma.producto.findUniqueOrThrow({ where: { id: producto.id } })).codigo).toBe(`123-${sufijo}`);

    const evento = await prisma.auditLog.findFirst({ where: { accion: "PRODUCTO_CODIGO_BARRAS_ASOCIA", entidadId: producto.id } });
    expect(evento?.usuarioId).toBe(cajero.id);
    expect(evento?.detalle).toMatchObject({ codigoBarras: "456" });
  });

  it("limpia espacios y caracteres de control que mete el lector", async () => {
    const producto = await crearProducto();
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    expect((await asociar(producto.id, "  7891234567890\r\n")).status).toBe(200);
    expect(await codigoDe(producto.id)).toBe("7891234567890");
  });

  it("nunca pisa un código de barras que el producto ya tiene", async () => {
    const producto = await crearProducto({ codigoBarras: `EXISTENTE-${sufijo}` });
    sesionDe(dueno.id, ferreteria.id, "DUENO");

    const res = await asociar(producto.id, "OTRO-CODIGO");
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain(`ya tiene otro código de barras (EXISTENTE-${sufijo})`);
    expect(await codigoDe(producto.id)).toBe(`EXISTENTE-${sufijo}`);

    expect((await (await asociar(producto.id, `EXISTENTE-${sufijo}`)).json()).error).toContain("ya tiene ese código");
  });

  it("un código ya usado por otro producto no se mueve: dice cuál lo tiene", async () => {
    const dueno1 = await crearProducto({ codigoBarras: `COMPARTIDO-${sufijo}` });
    const producto = await crearProducto();
    sesionDe(dueno.id, ferreteria.id, "DUENO");

    const res = await asociar(producto.id, `COMPARTIDO-${sufijo}`);
    expect(res.status).toBe(409);
    expect((await res.json()).error).toContain(dueno1.codigo);
    expect(await codigoDe(producto.id)).toBeNull();
    expect(await codigoDe(dueno1.id)).toBe(`COMPARTIDO-${sufijo}`);
  });

  it("la misma ferretería no ve ni toca productos de otra", async () => {
    const ajeno = await crearProducto({}, otraFerreteria.id);
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    expect((await asociar(ajeno.id, "9999")).status).toBe(404);
    expect(await codigoDe(ajeno.id)).toBeNull();

    // el mismo código de barras SÍ puede existir en dos ferreterías distintas
    const mio = await crearProducto();
    expect((await asociar(mio.id, "CODIGO-EN-DOS-FERRETERIAS")).status).toBe(200);
    sesionDe(otroDueno.id, otraFerreteria.id, "DUENO");
    expect((await asociar(ajeno.id, "CODIGO-EN-DOS-FERRETERIAS")).status).toBe(200);
  });

  it("producto inexistente o dado de baja: 404", async () => {
    const baja = await crearProducto({ activo: false });
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    expect((await asociar("no-existe", "1234")).status).toBe(404);
    expect((await asociar(baja.id, "1234")).status).toBe(404);
  });

  it("valida el pedido: falta el producto o el código, o el código es larguísimo", async () => {
    const producto = await crearProducto();
    sesionDe(dueno.id, ferreteria.id, "DUENO");
    expect((await asociar("", "1234")).status).toBe(400);
    expect((await asociar(producto.id, "")).status).toBe(400);
    expect((await asociar(producto.id, " \r\n ")).status).toBe(409); // solo espacios: queda vacío
    expect((await asociar(producto.id, "9".repeat(65))).status).toBe(409);
    expect(await codigoDe(producto.id)).toBeNull();
  });

  it("lo puede hacer quien escanea (Cajero en ventas, Depósito en compras); modo soporte no", async () => {
    const a = await crearProducto();
    const b = await crearProducto();
    const c = await crearProducto();
    sesionDe(cajero.id, ferreteria.id, "CAJERO");
    expect((await asociar(a.id, `CAJ-${sufijo}`)).status).toBe(200);
    sesionDe(deposito.id, ferreteria.id, "DEPOSITO");
    expect((await asociar(b.id, `DEP-${sufijo}`)).status).toBe(200);
    sesionDe(dueno.id, ferreteria.id, "DUENO", true);
    expect((await asociar(c.id, `SOP-${sufijo}`)).status).toBe(403);
    expect(await codigoDe(c.id)).toBeNull();
  });

  it("dos cajas escaneando a la vez: un código no termina en dos productos, y un producto no recibe dos códigos", async () => {
    const p1 = await crearProducto();
    const p2 = await crearProducto();
    sesionDe(dueno.id, ferreteria.id, "DUENO");

    // el mismo código para dos productos distintos
    const mismoCodigo = await Promise.all([asociar(p1.id, `CARRERA-${sufijo}`), asociar(p2.id, `CARRERA-${sufijo}`)]);
    expect(mismoCodigo.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await prisma.producto.count({ where: { ferreteriaId: ferreteria.id, codigoBarras: `CARRERA-${sufijo}` } })).toBe(1);

    // dos códigos distintos para el mismo producto
    const p3 = await crearProducto();
    const mismoProducto = await Promise.all([asociar(p3.id, `UNO-${sufijo}`), asociar(p3.id, `DOS-${sufijo}`)]);
    expect(mismoProducto.map((r) => r.status).sort()).toEqual([200, 409]);
    expect([`UNO-${sufijo}`, `DOS-${sufijo}`]).toContain(await codigoDe(p3.id));
  });
});
