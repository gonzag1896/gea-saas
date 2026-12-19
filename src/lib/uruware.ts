// Exportación del listado de productos en el formato de importación de Uruware
// (pantalla "Procesar Archivo" -> "Ver formato"). Una línea por producto, sin
// encabezado, columnas separadas por ";":
//   TipoCodigo ; Codigo ; Nombre ; UnidadMedida ; PrecioUnitario ; IndFacturacion ; DescrAdicional ; Moneda
// Solo Nombre es obligatorio en Uruware. La 8ª columna (Moneda, UYU o USD) no
// figura en el manual v2.21 pero la mesa de ayuda de Uruware confirmó (18/12/2026)
// que va al final, p. ej.: INT1;AGROXXI 005;MALLA 1.80X 25M;N/A;3524.59;3;;UYU
//
// Decisiones (ver también la memoria del proyecto sobre Uruware):
//  - Separador ";" y no ",": las comas y las comillas de pulgada (19") son
//    comunes en los nombres de ferretería; ";" no aparece en ningún nombre
//    real. Si aparece uno, se reemplaza por "," para no correr las columnas.
//  - UTF-8 sin BOM y fin de línea CRLF.
//  - Nombre de hasta 80 caracteres y unidad de hasta 4: son los largos del
//    estándar DGI e-Factura (NO confirmados en la documentación de Uruware).
//    Si el nombre es más largo se corta y el nombre completo pasa a la
//    descripción adicional.
//  - Moneda: UYU o USD del producto, como última columna. Si el archivo no la
//    trae, Uruware obliga a cargarla a mano producto por producto.
export const SEPARADOR = ";";
export const LARGO_NOMBRE = 80;
export const LARGO_UNIDAD = 4;
export const TIPO_CODIGO = "INT1"; // código interno

export type ProductoParaUruware = {
  codigo: string;
  descripcion: string;
  unidadMedida: string | null;
  precioVenta: number | string | { toString(): string };
  ivaDefecto: "EXENTO" | "TOTAL";
  descripcionAdicional: string | null;
  moneda: "UYU" | "USD";
};

// Espacios múltiples y bordes fuera; y nada que pueda romper una línea o una
// columna (saltos de línea, tabulaciones y el propio separador).
const limpiar = (s: string | null | undefined) =>
  String(s ?? "").replace(/[\r\n\t]+/g, " ").replace(/;/g, ",").replace(/\s+/g, " ").trim();

// IndFacturacion de Uruware: 1 = exento de IVA, 3 = gravado a tasa básica
// (22%). Los demás valores (2 = tasa mínima, 5, 6, 7, 10, 11, 12) no los
// maneja GEA todavía.
export const indFacturacion = (iva: "EXENTO" | "TOTAL") => (iva === "EXENTO" ? 1 : 3);

export function normalizarUnidad(unidad: string | null | undefined): string {
  const u = limpiar(unidad).toUpperCase().replace("²", "2").slice(0, LARGO_UNIDAD);
  return !u || /^\d+$/.test(u) ? "N/A" : u;
}

export function lineaUruware(p: ProductoParaUruware): { linea: string; nombreCortado: boolean } {
  const nombreCompleto = limpiar(p.descripcion);
  let nombre = nombreCompleto;
  let adicional = limpiar(p.descripcionAdicional);
  const nombreCortado = nombreCompleto.length > LARGO_NOMBRE;
  if (nombreCortado) {
    nombre = nombreCompleto.slice(0, LARGO_NOMBRE).trimEnd();
    adicional = adicional ? `${nombreCompleto} — ${adicional}` : nombreCompleto;
  }

  const precio = Number(p.precioVenta.toString());
  const precioTexto = Number.isFinite(precio) && precio > 0 ? String(Math.round(precio * 100) / 100) : "";

  const campos = [TIPO_CODIGO, limpiar(p.codigo), nombre, normalizarUnidad(p.unidadMedida), precioTexto, String(indFacturacion(p.ivaDefecto)), adicional, p.moneda === "USD" ? "USD" : "UYU"];
  return { linea: campos.join(SEPARADOR), nombreCortado };
}

export function archivoUruware(productos: ProductoParaUruware[]) {
  let nombresCortados = 0;
  const lineas = productos.map((p) => {
    const { linea, nombreCortado } = lineaUruware(p);
    if (nombreCortado) nombresCortados++;
    return linea;
  });
  return { texto: lineas.length ? lineas.join("\r\n") + "\r\n" : "", cantidad: lineas.length, nombresCortados };
}

// ---------------------------------------------------------------------------
// Lectura del EXPORT de Uruware (el listado que descarga el cliente)
// ---------------------------------------------------------------------------
// Una línea por producto, SIN encabezado y SIN comillas ni escape, separada
// por comas, con 10 campos:
//   TipoCodigo, Codigo, Nombre, UnidadMedida, PrecioUnitario (6 decimales),
//   IndFacturacion, DescrAdicional, Moneda (UYU/USD), TipoCodigoAdicional,
//   CodigoAdicional
// Como el nombre y la descripción pueden traer comas (y no hay escape), la
// línea se lee desde los dos extremos: los campos de los costados no tienen
// comas y el precio (numérico) marca dónde termina el nombre.
const RE_LINEA_URUWARE = /^([^,]*),([^,]*),(.*),([^,]*),(\d+(?:\.\d+)?),(\d*),(.*),(UYU|USD|),([^,]*),([^,]*)$/;

export type LineaUruware = {
  tipoCodigo: string;
  codigo: string;
  nombre: string;
  unidad: string;
  precio: number;
  indFacturacion: number | null;
  descripcionAdicional: string;
  moneda: "UYU" | "USD" | null;
  tipoCodigoAdicional: string;
  codigoAdicional: string;
};

const colapsar = (s: string) => s.replace(/\s+/g, " ").trim();

// null = la línea no tiene la forma de un producto de Uruware (por ejemplo, las
// que traen solo el nombre y todo lo demás vacío).
export function parsearLineaUruware(linea: string): LineaUruware | null {
  const m = RE_LINEA_URUWARE.exec(linea.replace(/[\r\n]+$/, ""));
  if (!m) return null;
  const nombre = colapsar(m[3]);
  if (!nombre) return null;
  return {
    tipoCodigo: colapsar(m[1]),
    codigo: colapsar(m[2]),
    nombre,
    unidad: colapsar(m[4]),
    precio: Number(m[5]),
    indFacturacion: m[6] === "" ? null : Number(m[6]),
    descripcionAdicional: colapsar(m[7]),
    moneda: m[8] === "UYU" || m[8] === "USD" ? m[8] : null,
    tipoCodigoAdicional: colapsar(m[9]),
    codigoAdicional: colapsar(m[10]),
  };
}
