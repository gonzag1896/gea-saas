import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requirePermiso } from "@/lib/tenant";
import { archivoUruware, lineaUruware } from "@/lib/uruware";

// Listado de productos ACTIVOS de la ferretería en el formato de importación de
// Uruware (ver src/lib/uruware.ts). Mismo permiso que ver el listado de productos.
//
// Cada línea lleva su moneda (UYU/USD) como última columna, así que sale UN solo
// archivo. Mezclar pesos y dólares ya no es un problema.
//
//   ?resumen=1           -> JSON con el resumen previo a la descarga
//   (sin parámetros)     -> descarga todos los productos activos
//   ?moneda=UYU | USD    -> solo esa moneda (útil para probar con un lote chico)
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
  if (moneda !== null && moneda !== "UYU" && moneda !== "USD") return NextResponse.json({ error: "La moneda debe ser UYU o USD." }, { status: 400 });

  const { texto, cantidad, nombresCortados } = archivoUruware(moneda ? productos.filter((p) => p.moneda === moneda) : productos);
  const fecha = new Date().toISOString().slice(0, 10);
  const sufijo = moneda === "UYU" ? "-pesos" : moneda === "USD" ? "-dolares" : "";
  const nombre = `productos-uruware${sufijo}-${fecha}.txt`;

  return new NextResponse(texto, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nombre}"`,
      "X-Productos-Exportados": String(cantidad),
      "X-Nombres-Cortados": String(nombresCortados),
    },
  });
}
