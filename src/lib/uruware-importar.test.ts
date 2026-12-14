import { describe, expect, it } from "vitest";
import { parsearLineaUruware } from "./uruware";
import { planificarImportacion, type ProductoGea } from "./uruware-importar";

const gea = (p: Partial<ProductoGea> & { id: string; codigo: string; descripcion: string }): ProductoGea => ({
  precioVenta: 100, moneda: "UYU", ivaDefecto: "TOTAL", unidadMedida: "N/A", descripcionAdicional: null, ...p,
});
const l = (s: string) => parsearLineaUruware(s)!;

describe("parsearLineaUruware", () => {
  it("lee los 10 campos y limpia espacios", () => {
    const r = l("INT1,pam 158, 17060E MECHA 3PUNTAS ,MT  ,181.960000,3,desc,USD,INT1,cega");
    expect(r).toMatchObject({ codigo: "pam 158", nombre: "17060E MECHA 3PUNTAS", unidad: "MT", precio: 181.96, indFacturacion: 3, moneda: "USD", codigoAdicional: "cega", descripcionAdicional: "desc" });
  });
  it("tolera comas y comillas dentro del nombre", () => {
    expect(l('INT1,a 1, tornillo 1/4", cabeza plana ,N/A ,10.000000,3,,UYU,,').nombre).toBe('tornillo 1/4", cabeza plana');
  });
  it("IVA y moneda vacíos quedan en null", () => {
    const r = l("INT1,a 1,algo,N/A ,10.000000,,,,,");
    expect(r.indFacturacion).toBeNull();
    expect(r.moneda).toBeNull();
  });
  it("una línea de solo nombre no es un producto", () => {
    expect(parsearLineaUruware(",,cadena,,,,,,,")).toBeNull();
  });
});

describe("planificarImportacion", () => {
  it("por código: actualiza precio, moneda, IVA y unidad; no toca el nombre", () => {
    const plan = planificarImportacion(
      [l("INT1,a 1,nombre nuevo,MT  ,250.000000,1,,USD,,")],
      [gea({ id: "p1", codigo: "A 1", descripcion: "nombre viejo" })],
    );
    expect(plan.precio).toHaveLength(1);
    expect(plan.precio[0].despues).toEqual({ precio: 250, moneda: "USD" });
    expect(plan.iva[0].despues).toBe("EXENTO");
    expect(plan.unidad[0].despues).toBe("MT");
    expect(plan.codigo).toHaveLength(0);
    expect(plan.avisos.nombreDistinto).toHaveLength(1);
  });

  it("sin diferencias no genera cambios", () => {
    const plan = planificarImportacion([l("INT1,a 1,x,N/A ,100.000000,3,,UYU,,")], [gea({ id: "p1", codigo: "a 1", descripcion: "x" })]);
    expect(plan.precio.length + plan.iva.length + plan.unidad.length + plan.codigo.length).toBe(0);
  });

  it("código nuevo en Uruware con el mismo nombre que un producto de GEA: lo recodifica", () => {
    const plan = planificarImportacion([l("INT1,pam 158,mecha 6mm,N/A ,100.000000,3,,UYU,,")], [gea({ id: "p1", codigo: "mecha 0006", descripcion: "Mecha 6mm" })]);
    expect(plan.codigo).toEqual([expect.objectContaining({ productoId: "p1", antes: "mecha 0006", despues: "pam 158" })]);
    expect(plan.nuevos).toHaveLength(0);
  });

  it("recodificación ambigua (mismo nombre en dos productos de GEA): no toca nada", () => {
    const plan = planificarImportacion(
      [l("INT1,n 1,tornillo,N/A ,5.000000,3,,UYU,,")],
      [gea({ id: "p1", codigo: "x1", descripcion: "tornillo" }), gea({ id: "p2", codigo: "x2", descripcion: "tornillo" })],
    );
    expect(plan.codigo).toHaveLength(0);
    expect(plan.avisos.ambiguos).toHaveLength(1);
  });

  it("producto que solo existe en Uruware: se propone crear; sin moneda asume pesos", () => {
    const plan = planificarImportacion([l("INT1,n 9,algo nuevo,N/A ,5.000000,2,,,,")], []);
    expect(plan.nuevos[0]).toMatchObject({ codigo: "n 9", moneda: "UYU", monedaAsumida: true, tasaMinima: true, iva: "TOTAL" });
  });

  it("tasa mínima y sin IVA: se avisan y no cambian el IVA", () => {
    const plan = planificarImportacion(
      [l("INT1,a 1,x,N/A ,100.000000,2,,UYU,,"), l("INT1,a 2,y,N/A ,100.000000,,,UYU,,")],
      [gea({ id: "p1", codigo: "a 1", descripcion: "x" }), gea({ id: "p2", codigo: "a 2", descripcion: "y" })],
    );
    expect(plan.iva).toHaveLength(0);
    expect(plan.avisos.tasaMinima).toHaveLength(1);
    expect(plan.avisos.ivaVacio).toHaveLength(1);
  });

  it("sin moneda en Uruware: no se toca el precio", () => {
    const plan = planificarImportacion([l("INT1,a 1,x,N/A ,999.000000,3,,,,")], [gea({ id: "p1", codigo: "a 1", descripcion: "x" })]);
    expect(plan.precio).toHaveLength(0);
    expect(plan.avisos.sinMoneda).toHaveLength(1);
  });

  it("la unidad N/A de Uruware no pisa la que ya tiene GEA", () => {
    const plan = planificarImportacion([l("INT1,a 1,x,N/A ,100.000000,3,,UYU,,")], [gea({ id: "p1", codigo: "a 1", descripcion: "x", unidadMedida: "KG" })]);
    expect(plan.unidad).toHaveLength(0);
  });

  it("descripción adicional: solo completa si GEA la tiene vacía", () => {
    const plan = planificarImportacion(
      [l("INT1,a 1,x,N/A ,100.000000,3,nota,UYU,,"), l("INT1,a 2,y,N/A ,100.000000,3,otra,UYU,,")],
      [gea({ id: "p1", codigo: "a 1", descripcion: "x" }), gea({ id: "p2", codigo: "a 2", descripcion: "y", descripcionAdicional: "ya tiene" })],
    );
    expect(plan.descripcionAdicional).toHaveLength(1);
    expect(plan.descripcionAdicional[0].productoId).toBe("p1");
  });

  it("código repetido en Uruware: se descarta y se avisa", () => {
    const plan = planificarImportacion(
      [l("INT1,sl 2,codo,N/A ,10.000000,3,,UYU,,"), l("INT1,sl 2,casaca,N/A ,20.000000,3,,UYU,,")],
      [gea({ id: "p1", codigo: "sl 2", descripcion: "codo" })],
    );
    expect(plan.avisos.ambiguos).toHaveLength(2);
    expect(plan.precio).toHaveLength(0);
  });

  it("sin código: se asocia por nombre solo si es único, y no cambia el código de GEA", () => {
    const plan = planificarImportacion(
      [l("INT1,,abrazadera,N/A ,50.000000,3,,UYU,,")],
      [gea({ id: "p1", codigo: "SIN-COD-1", descripcion: "Abrazadera" })],
    );
    expect(plan.precio).toHaveLength(1);
    expect(plan.codigo).toHaveLength(0);
    expect(plan.resumen.coincidenPorNombre).toBe(1);
  });
});
