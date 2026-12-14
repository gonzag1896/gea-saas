import { normalizarUnidad, type LineaUruware } from "@/lib/uruware";

// Importación del listado EXPORTADO por Uruware a GEA. Esta parte es PURA (no
// toca la base): compara las líneas de Uruware contra los productos de GEA y
// arma un plan de cambios que se muestra antes de aplicarlo.
//
// Reglas decididas con el cliente:
//  - La CLAVE es el código. Si Uruware tiene un código que GEA no, pero hay
//    un único producto de GEA con el mismo nombre (y cuyo código no aparece en
//    Uruware), es el mismo producto recodificado: GEA adopta el código de
//    Uruware.
//  - IVA: manda Uruware (1 = exento, 3 = 22%). La tasa mínima (2) y los demás
//    indicadores todavía no los maneja GEA: se avisan y NO se tocan.
//  - Precio: manda Uruware, junto con su moneda (un precio sin moneda no
//    significa nada: si Uruware no trae moneda, no se toca el precio).
//  - Unidad de medida: se completa desde Uruware; un "N/A" de Uruware nunca
//    pisa una unidad que GEA ya tenga.
//  - Descripción adicional: solo se completa si GEA la tiene vacía.
//  - Nombres: NO se tocan (no se decidió); las diferencias se avisan.
//  - Productos que solo están en Uruware: se pueden crear (opcional).
//  - Nunca se resuelve una duda a ciegas: lo ambiguo se informa y no se toca.

export type Moneda = "UYU" | "USD";
export type Iva = "EXENTO" | "TOTAL";

export type ProductoGea = {
  id: string;
  codigo: string;
  descripcion: string;
  precioVenta: number;
  moneda: Moneda;
  ivaDefecto: Iva;
  unidadMedida: string;
  descripcionAdicional: string | null;
};

export type Cambio<T> = { productoId: string; codigo: string; nombre: string; antes: T; despues: T };
export type Aviso = { codigo: string; nombre: string; detalle?: string };
export type NuevoProducto = {
  codigo: string;
  nombre: string;
  precio: number;
  moneda: Moneda;
  monedaAsumida: boolean; // Uruware no traía moneda: se creó en pesos
  iva: Iva;
  tasaMinima: boolean; // en Uruware es tasa mínima: se creó al 22% (GEA todavía no la maneja)
  unidad: string;
  descripcionAdicional: string;
};

export type Plan = {
  resumen: {
    lineasLeidas: number;
    incompletas: number;
    coincidenPorCodigo: number;
    recodificados: number;
    coincidenPorNombre: number;
    nuevos: number;
    ambiguos: number;
    sinCodigoSinPar: number;
    soloEnGea: number;
  };
  codigo: Cambio<string>[];
  iva: Cambio<Iva>[];
  unidad: Cambio<string>[];
  precio: Cambio<{ precio: number; moneda: Moneda }>[];
  descripcionAdicional: Cambio<string | null>[];
  nuevos: NuevoProducto[];
  avisos: {
    tasaMinima: Aviso[];
    ivaNoSoportado: Aviso[];
    ivaVacio: Aviso[];
    sinMoneda: Aviso[];
    nombreDistinto: Aviso[];
    ambiguos: Aviso[];
    sinCodigoSinPar: Aviso[];
  };
};

const k = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
const redondear = (n: number) => Math.round(n * 100) / 100;

function agrupar<T>(items: T[], clave: (x: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const it of items) {
    const key = clave(it);
    const lista = m.get(key);
    if (lista) lista.push(it); else m.set(key, [it]);
  }
  return m;
}

type Par = { linea: LineaUruware; producto: ProductoGea; via: "codigo" | "recodificado" | "nombre" };

export function planificarImportacion(lineas: LineaUruware[], gea: ProductoGea[], incompletas = 0): Plan {
  const plan: Plan = {
    resumen: { lineasLeidas: lineas.length + incompletas, incompletas, coincidenPorCodigo: 0, recodificados: 0, coincidenPorNombre: 0, nuevos: 0, ambiguos: 0, sinCodigoSinPar: 0, soloEnGea: 0 },
    codigo: [], iva: [], unidad: [], precio: [], descripcionAdicional: [], nuevos: [],
    avisos: { tasaMinima: [], ivaNoSoportado: [], ivaVacio: [], sinMoneda: [], nombreDistinto: [], ambiguos: [], sinCodigoSinPar: [] },
  };

  // 1) Un código repetido en Uruware no se puede atribuir a un producto: se descartan todas sus líneas.
  const porCodigoU = agrupar(lineas.filter((l) => l.codigo), (l) => k(l.codigo));
  const codigosUruware = new Set(porCodigoU.keys()); // incluye los repetidos: el producto de GEA con ese código no está "libre"
  const validas: LineaUruware[] = [];
  for (const l of lineas) {
    if (l.codigo && (porCodigoU.get(k(l.codigo))?.length ?? 0) > 1) plan.avisos.ambiguos.push({ codigo: l.codigo, nombre: l.nombre, detalle: "El código está repetido en Uruware" });
    else validas.push(l);
  }

  const geaPorCodigo = agrupar(gea, (p) => k(p.codigo));
  const pares: Par[] = [];
  const usados = new Set<string>();

  // 2) Por código (clave principal).
  const sinParDeCodigo: LineaUruware[] = [];
  for (const l of validas) {
    if (!l.codigo) continue;
    const candidatos = geaPorCodigo.get(k(l.codigo));
    if (!candidatos) sinParDeCodigo.push(l);
    else if (candidatos.length === 1) { pares.push({ linea: l, producto: candidatos[0], via: "codigo" }); usados.add(candidatos[0].id); }
    else plan.avisos.ambiguos.push({ codigo: l.codigo, nombre: l.nombre, detalle: "Hay más de un producto en GEA con ese código" });
  }

  // 3) Código nuevo en Uruware: ¿es un producto de GEA que cambió de código? (mismo nombre, único de ambos lados)
  const geaPorNombre = agrupar(gea, (p) => k(p.descripcion));
  const pendientesPorNombre = agrupar(sinParDeCodigo, (l) => k(l.nombre));
  for (const l of sinParDeCodigo) {
    const mismoNombreUruware = pendientesPorNombre.get(k(l.nombre))!.length;
    const candidatos = (geaPorNombre.get(k(l.nombre)) ?? []).filter((p) => !usados.has(p.id) && !codigosUruware.has(k(p.codigo)));
    if (candidatos.length === 0) {
      plan.nuevos.push({
        codigo: l.codigo, nombre: l.nombre, precio: l.precio, moneda: l.moneda ?? "UYU", monedaAsumida: l.moneda === null,
        iva: l.indFacturacion === 1 ? "EXENTO" : "TOTAL", tasaMinima: l.indFacturacion === 2,
        unidad: normalizarUnidad(l.unidad), descripcionAdicional: l.descripcionAdicional,
      });
    } else if (candidatos.length === 1 && mismoNombreUruware === 1) {
      pares.push({ linea: l, producto: candidatos[0], via: "recodificado" });
      usados.add(candidatos[0].id);
    } else {
      plan.avisos.ambiguos.push({ codigo: l.codigo, nombre: l.nombre, detalle: `Mismo nombre en ${candidatos.length} producto(s) de GEA y ${mismoNombreUruware} línea(s) de Uruware: no se sabe cuál es cuál` });
    }
  }

  // 4) Sin código en Uruware: solo se asocian por nombre si es único de ambos lados. El código de GEA no se toca.
  const sinCodigo = validas.filter((l) => !l.codigo);
  const sinCodigoPorNombre = agrupar(sinCodigo, (l) => k(l.nombre));
  for (const l of sinCodigo) {
    const candidatos = (geaPorNombre.get(k(l.nombre)) ?? []).filter((p) => !usados.has(p.id));
    if (candidatos.length === 1 && sinCodigoPorNombre.get(k(l.nombre))!.length === 1) {
      pares.push({ linea: l, producto: candidatos[0], via: "nombre" });
      usados.add(candidatos[0].id);
    } else {
      plan.avisos.sinCodigoSinPar.push({ codigo: "", nombre: l.nombre, detalle: candidatos.length === 0 ? "No está en GEA" : "Hay más de un producto con ese nombre" });
    }
  }

  // 5) Cambios por cada par.
  for (const { linea: l, producto: p, via } of pares) {
    const base = { productoId: p.id, codigo: p.codigo, nombre: p.descripcion };
    const aviso = (detalle?: string): Aviso => ({ codigo: p.codigo, nombre: p.descripcion, detalle });

    if (via === "recodificado") plan.codigo.push({ ...base, antes: p.codigo, despues: l.codigo });

    if (l.indFacturacion === 1 || l.indFacturacion === 3) {
      const nuevo: Iva = l.indFacturacion === 1 ? "EXENTO" : "TOTAL";
      if (nuevo !== p.ivaDefecto) plan.iva.push({ ...base, antes: p.ivaDefecto, despues: nuevo });
    } else if (l.indFacturacion === 2) plan.avisos.tasaMinima.push(aviso("Tasa mínima en Uruware: GEA todavía no la maneja"));
    else if (l.indFacturacion === null) plan.avisos.ivaVacio.push(aviso("Sin IVA en Uruware"));
    else plan.avisos.ivaNoSoportado.push(aviso(`IndFacturacion ${l.indFacturacion}: GEA todavía no lo maneja`));

    const unidad = normalizarUnidad(l.unidad);
    if (unidad !== "N/A" && unidad !== normalizarUnidad(p.unidadMedida)) plan.unidad.push({ ...base, antes: p.unidadMedida, despues: unidad });

    if (l.moneda === null) plan.avisos.sinMoneda.push(aviso("Sin moneda en Uruware: no se tocó el precio"));
    else if (l.precio > 0) {
      const precio = redondear(l.precio);
      if (Math.abs(precio - p.precioVenta) >= 0.005 || l.moneda !== p.moneda) {
        plan.precio.push({ ...base, antes: { precio: p.precioVenta, moneda: p.moneda }, despues: { precio, moneda: l.moneda } });
      }
    }

    if (l.descripcionAdicional && !(p.descripcionAdicional ?? "").trim()) plan.descripcionAdicional.push({ ...base, antes: p.descripcionAdicional, despues: l.descripcionAdicional });

    if (via === "codigo" && k(l.nombre) !== k(p.descripcion)) plan.avisos.nombreDistinto.push(aviso(`En Uruware: ${l.nombre}`));
  }

  plan.resumen.coincidenPorCodigo = pares.filter((x) => x.via === "codigo").length;
  plan.resumen.recodificados = plan.codigo.length;
  plan.resumen.coincidenPorNombre = pares.filter((x) => x.via === "nombre").length;
  plan.resumen.nuevos = plan.nuevos.length;
  plan.resumen.ambiguos = plan.avisos.ambiguos.length;
  plan.resumen.sinCodigoSinPar = plan.avisos.sinCodigoSinPar.length;
  plan.resumen.soloEnGea = gea.length - usados.size;
  return plan;
}
