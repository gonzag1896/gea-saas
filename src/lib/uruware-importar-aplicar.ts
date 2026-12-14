import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { auditar } from "@/lib/auditoria";
import { obtenerMarcaPendiente, obtenerSubCategoriaPendiente } from "@/lib/producto-rapido";
import type { Plan, ProductoGea } from "@/lib/uruware-importar";

export async function cargarProductosGea(ferreteriaId: string): Promise<ProductoGea[]> {
  const filas = await prisma.producto.findMany({
    where: { ferreteriaId },
    select: { id: true, codigo: true, descripcion: true, precioVenta: true, moneda: true, ivaDefecto: true, unidadMedida: true, descripcionAdicional: true },
  });
  return filas.map((p) => ({ ...p, precioVenta: Number(p.precioVenta) }));
}

const LOTE = 200;

// Aplica el plan. Cada producto se actualiza con UN solo update que junta todos
// sus cambios. Se hace por lotes (cada lote es atómico); si se corta a la
// mitad, volver a importar el mismo archivo completa lo que faltó.
export async function aplicarPlan(params: { ferreteriaId: string; usuarioId: string; plan: Plan; crearNuevos: boolean; nombreArchivo: string }) {
  const { ferreteriaId, usuarioId, plan, crearNuevos } = params;
  const cambios = new Map<string, Prisma.ProductoUpdateInput>();
  const dato = (id: string) => cambios.get(id) ?? cambios.set(id, {}).get(id)!;

  for (const c of plan.codigo) dato(c.productoId).codigo = c.despues;
  for (const c of plan.iva) dato(c.productoId).ivaDefecto = c.despues;
  for (const c of plan.unidad) dato(c.productoId).unidadMedida = c.despues;
  for (const c of plan.descripcionAdicional) dato(c.productoId).descripcionAdicional = c.despues;
  for (const c of plan.precio) {
    const d = dato(c.productoId);
    d.precioVenta = c.despues.precio;
    d.moneda = c.despues.moneda;
    d.fechaUltActualizacionPrecio = new Date();
  }

  const updates = Array.from(cambios.entries()).map(([id, data]) => prisma.producto.update({ where: { id_ferreteriaId: { id, ferreteriaId } }, data }));
  for (let i = 0; i < updates.length; i += LOTE) await prisma.$transaction(updates.slice(i, i + LOTE));

  let creados = 0;
  if (crearNuevos && plan.nuevos.length) {
    const [subCategoria, marca] = await Promise.all([obtenerSubCategoriaPendiente(ferreteriaId), obtenerMarcaPendiente(ferreteriaId)]);
    const filas = plan.nuevos.map((n) => ({
      ferreteriaId, codigo: n.codigo, descripcion: n.nombre, subCategoriaId: subCategoria.id, marcaId: marca.id,
      precioVenta: n.precio, moneda: n.moneda, ivaDefecto: n.iva, unidadMedida: n.unidad,
      descripcionAdicional: n.descripcionAdicional || null,
    }));
    // skipDuplicates: si alguien creó ese código mientras tanto, no se pisa ni se corta la importación.
    for (let i = 0; i < filas.length; i += 500) creados += (await prisma.producto.createMany({ data: filas.slice(i, i + 500), skipDuplicates: true })).count;
  }

  const resultado = {
    actualizados: cambios.size,
    codigosCambiados: plan.codigo.length, ivaCambiados: plan.iva.length, unidadesCompletadas: plan.unidad.length,
    preciosCambiados: plan.precio.length, descripcionesCompletadas: plan.descripcionAdicional.length, creados,
  };
  await auditar({
    accion: "PRODUCTO_IMPORTA_URUWARE", usuarioId, ferreteriaId,
    detalle: { archivo: params.nombreArchivo, ...resultado, precios: plan.precio.slice(0, 500).map((c) => ({ codigo: c.codigo, antes: c.antes, despues: c.despues })) },
  });
  return resultado;
}
