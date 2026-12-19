import { describe, it, expect } from "vitest";
import { archivoUruware, lineaUruware, normalizarUnidad, indFacturacion, LARGO_NOMBRE, type ProductoParaUruware } from "@/lib/uruware";

const base: ProductoParaUruware = {
  codigo: "ferre 00654",
  descripcion: "zocalo autoadhesivo marron",
  unidadMedida: "N/A",
  precioVenta: "359.83",
  ivaDefecto: "TOTAL",
  descripcionAdicional: null,
  moneda: "UYU",
};
const linea = (p: Partial<ProductoParaUruware> = {}) => lineaUruware({ ...base, ...p }).linea;

describe("formato de importación de Uruware", () => {
  it("arma la línea con las 8 columnas en el orden de Uruware (la moneda va al final)", () => {
    expect(linea()).toBe("INT1;ferre 00654;zocalo autoadhesivo marron;N/A;359.83;3;;UYU");
    expect(linea().split(";")).toHaveLength(8);
  });

  it("la moneda sale como UYU o USD en la última columna", () => {
    expect(linea({ moneda: "USD" }).split(";")[7]).toBe("USD");
    expect(linea().split(";")[7]).toBe("UYU");
  });

  it("IVA: exento = 1, 22% = 3", () => {
    expect(indFacturacion("EXENTO")).toBe(1);
    expect(indFacturacion("TOTAL")).toBe(3);
    expect(linea({ ivaDefecto: "EXENTO" }).split(";")[5]).toBe("1");
  });

  it("conserva las comillas de pulgada, las comas y los acentos tal cual", () => {
    const l = linea({ descripcion: 'BOLSO DE HERRAMIENTAS 19" ESTAÑO 0,50 L' });
    expect(l.split(";")[2]).toBe('BOLSO DE HERRAMIENTAS 19" ESTAÑO 0,50 L');
    expect(l.split(";")).toHaveLength(8);
  });

  it("un ';' en el nombre no corre las columnas: se reemplaza por ','", () => {
    const l = linea({ descripcion: "tornillo; cabeza plana", descripcionAdicional: "x;y" });
    expect(l.split(";")).toHaveLength(8);
    expect(l.split(";")[2]).toBe("tornillo, cabeza plana");
    expect(l.split(";")[6]).toBe("x,y");
  });

  it("saltos de línea, tabulaciones y espacios sobrantes se limpian", () => {
    const l = linea({ codigo: "  ferre   00654 ", descripcion: " zocalo \r\n  autoadhesivo\tmarron " });
    expect(l.split(";")[1]).toBe("ferre 00654");
    expect(l.split(";")[2]).toBe("zocalo autoadhesivo marron");
    expect(l).not.toMatch(/[\r\n\t]/);
  });

  it("un nombre de más de 80 caracteres se corta y el completo pasa a la descripción adicional", () => {
    const largo = "ING CAGLI261521 AMOL. ANGULAR 115MM 4 1/2\"A BAT.P20S 20V s/c " + "X".repeat(30);
    const { linea: l, nombreCortado } = lineaUruware({ ...base, descripcion: largo });
    const campos = l.split(";");
    expect(nombreCortado).toBe(true);
    expect(campos[2].length).toBeLessThanOrEqual(LARGO_NOMBRE);
    expect(largo.startsWith(campos[2])).toBe(true);
    expect(campos[6]).toBe(largo);
  });

  it("si ya tenía descripción adicional, se agrega después del nombre completo", () => {
    const largo = "N".repeat(90);
    const campos = lineaUruware({ ...base, descripcion: largo, descripcionAdicional: "c/u" }).linea.split(";");
    expect(campos[6]).toBe(`${largo} — c/u`);
  });

  it("un nombre de exactamente 80 caracteres no se corta", () => {
    const r = lineaUruware({ ...base, descripcion: "A".repeat(80) });
    expect(r.nombreCortado).toBe(false);
    expect(r.linea.split(";")[2]).toHaveLength(80);
    expect(r.linea.split(";")[6]).toBe("");
  });

  it("unidad: mayúsculas, hasta 4 caracteres, m² → M2 y N/A cuando no hay", () => {
    expect(normalizarUnidad("kg")).toBe("KG");
    expect(normalizarUnidad(" m² ")).toBe("M2");
    expect(normalizarUnidad("")).toBe("N/A");
    expect(normalizarUnidad(null)).toBe("N/A");
    expect(normalizarUnidad("140")).toBe("N/A");
    expect(normalizarUnidad("UNIDAD")).toBe("UNID");
    expect(normalizarUnidad("C/U")).toBe("C/U");
  });

  it("precio: sin ceros de más, 2 decimales como máximo, vacío si es 0 o no hay", () => {
    expect(linea({ precioVenta: "236.00" }).split(";")[4]).toBe("236");
    expect(linea({ precioVenta: 99.999 }).split(";")[4]).toBe("100");
    expect(linea({ precioVenta: "1315.5" }).split(";")[4]).toBe("1315.5");
    expect(linea({ precioVenta: "0" }).split(";")[4]).toBe("");
    expect(linea({ precioVenta: "abc" }).split(";")[4]).toBe("");
  });

  it("el archivo: una línea por producto, CRLF, y cuenta los nombres cortados", () => {
    const { texto, cantidad, nombresCortados } = archivoUruware([base, { ...base, codigo: "b", descripcion: "Z".repeat(100) }]);
    expect(cantidad).toBe(2);
    expect(nombresCortados).toBe(1);
    expect(texto.endsWith("\r\n")).toBe(true);
    expect(texto.split("\r\n")).toHaveLength(3); // 2 líneas + el vacío final
    expect(archivoUruware([])).toEqual({ texto: "", cantidad: 0, nombresCortados: 0 });
  });
});
