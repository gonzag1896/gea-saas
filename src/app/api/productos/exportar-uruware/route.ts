import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermiso } from "@/lib/tenant";
import { archivoUruware, lineaUruware } from "@/lib/uruware";

// Listado de productos ACTIVOS de la ferretería en el formato de importación de
// Uruware (ver src/lib/uruware.ts). Mismo permiso que ver el listado de productos.
//
// El formato de importación de Uruware NO tiene columna de moneda (manual UCFE,
// sección 7.3.1.3), así que los productos en pesos y en dólares salen en
// archivos separados: así nunca se mezclan en una misma importación.
//
//   ?resumen=1           -> JSON con el resumen previo a la descarga
//   ?moneda=UYU | USD    -> descarga el archivo de esa moneda
export async function GET(req: Request) {
  const resultado = await requirePermiso("productos", "ver");
  if (!resultado.ok) return NextResponse.json({ error: "No autorizado." }, { status: resultado.status });

  const params = new URL(req.url).searchParams;
  const productos = await prisma.producto.findMany({
    where: { ferreteriaId: resultado.contexto.ferreteriaId, activo: true },
    select: { codigo: true, descripcion: true, unidadMedida: true, precioVenta: true, ivaDefecto: true, descripcionAdicional: true, moneda: true },
    orderBy: { codigo: "asc" },
  });

  if (params.get("resumen") === "1") {
    const resumirMoneda = (moneda: "UYU" | "USD") => {
      const lista = productos.filter((p) => p.moneda === moneda);
      return {
        productos: lista.length,
        nombresCortados: lista.filter((p) => lineaUruware(p).nombreCortado).length,
        sinPrecio: lista.filter((p) => !(Number(p.precioVenta) > 0)).length,
        exentos: lista.filter((p) => p.ivaDefecto === "EXENTO").length,
      };
    };
    return NextResponse.json({ total: productos.length, pesos: resumirMoneda("UYU"), dolares: resumirMoneda("USD") });
  }

  const moneda = params.get("moneda");
  if (moneda !== "UYU" && moneda !== "USD") return NextResponse.json({ error: "Indicá la moneda: UYU o USD." }, { status: 400 });

  const { texto, cantidad, nombresCortados } = archivoUruware(productos.filter((p) => p.moneda === moneda));
  const fecha = new Date().toISOString().slice(0, 10);
  const nombre = `productos-uruware-${moneda === "UYU" ? "pesos" : "dolares"}-${fecha}.txt`;

  return new NextResponse(texto, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "X-Productos-Exportados": String(cantidad),
      "X-Nombres-Cortados": String(nombresCortados),
    },
  });
}
