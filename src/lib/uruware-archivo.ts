import ExcelJS from "exceljs";
import { parsearLineaUruware, type LineaUruware } from "@/lib/uruware";

export const MAX_BYTES_ARCHIVO = 5 * 1024 * 1024;
const MAX_LINEAS = 30000;

// Lee el listado exportado desde Uruware. Uruware lo entrega como Excel de UNA
// sola columna (cada celda es una línea de producto); también se acepta el
// mismo contenido en un .txt o .csv.
export async function leerArchivoUruware(buffer: Buffer, nombreArchivo: string): Promise<{ lineas: LineaUruware[]; incompletas: number }> {
  let textos: string[];
  if (/\.xlsx$/i.test(nombreArchivo)) {
    const libro = new ExcelJS.Workbook();
    await libro.xlsx.load(buffer as unknown as ArrayBuffer);
    const hoja = libro.worksheets[0];
    if (!hoja) throw new Error("El Excel no tiene hojas.");
    textos = [];
    hoja.eachRow((fila) => {
      const v = fila.getCell(1).value;
      const t = v && typeof v === "object" ? ("richText" in v ? v.richText.map((x) => x.text).join("") : "result" in v ? String(v.result ?? "") : "") : String(v ?? "");
      if (t.trim()) textos.push(t);
    });
  } else {
    textos = buffer.toString("utf8").replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim());
  }
  if (textos.length > MAX_LINEAS) throw new Error(`El archivo tiene demasiadas líneas (máximo ${MAX_LINEAS}).`);

  const lineas: LineaUruware[] = [];
  let incompletas = 0;
  for (const t of textos) {
    const l = parsearLineaUruware(t);
    if (l) lineas.push(l); else incompletas++;
  }
  return { lineas, incompletas };
}
