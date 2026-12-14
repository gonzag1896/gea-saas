import { NextResponse } from "next/server";
import { requirePermiso } from "@/lib/tenant";
import { leerArchivoUruware, MAX_BYTES_ARCHIVO } from "@/lib/uruware-archivo";
import { planificarImportacion } from "@/lib/uruware-importar";
import { aplicarPlan, cargarProductosGea } from "@/lib/uruware-importar-aplicar";

export const maxDuration = 60;

const MUESTRA = 40;

// POST multipart: archivo (export de Uruware) + aplicar ("1" para guardar; sin
// eso solo devuelve la vista previa) + crearNuevos ("1" para dar de alta los
// productos que solo están en Uruware). Al aplicar se vuelve a leer y planificar
// el archivo en el servidor: nunca se confía en un plan armado por el navegador.
export async function POST(req: Request) {
  // La vista previa NO escribe: alcanza con poder ver productos (también en modo
  // soporte). Aplicar los cambios exige el permiso de modificar, que el modo
  // soporte nunca tiene.
  const resultado = await requirePermiso("productos", "ver");
  if (!resultado.ok) return NextResponse.json({ error: "No autorizado." }, { status: resultado.status });
  const { ferreteriaId, usuarioId } = resultado.contexto;

  const form = await req.formData().catch(() => null);
  const archivo = form?.get("archivo");
  if (!(archivo instanceof File) || archivo.size === 0) return NextResponse.json({ error: "Falta el archivo de Uruware." }, { status: 400 });
  if (archivo.size > MAX_BYTES_ARCHIVO) return NextResponse.json({ error: "El archivo es demasiado grande (máximo 5 MB)." }, { status: 400 });
  const aplicar = form?.get("aplicar") === "1";
  const crearNuevos = form?.get("crearNuevos") === "1";
  if (aplicar) {
    const modificar = await requirePermiso("productos", "modificar");
    if (!modificar.ok) return NextResponse.json({ error: modificar.status === 403 ? "Solo se puede ver la vista previa: para aplicar los cambios hay que entrar con el usuario de la ferretería (no en modo soporte)." : "No autorizado." }, { status: modificar.status });
  }
  if (aplicar && crearNuevos) {
    const crear = await requirePermiso("productos", "crear");
    if (!crear.ok) return NextResponse.json({ error: "No tenés permiso para crear productos." }, { status: 403 });
  }

  let leido;
  try {
    leido = await leerArchivoUruware(Buffer.from(await archivo.arrayBuffer()), archivo.name);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "No se pudo leer el archivo." }, { status: 400 });
  }
  if (leido.lineas.length === 0) return NextResponse.json({ error: "No se encontraron productos en el archivo. ¿Es el listado exportado desde Uruware?" }, { status: 400 });

  const plan = planificarImportacion(leido.lineas, await cargarProductosGea(ferreteriaId), leido.incompletas);

  if (aplicar) {
    const hecho = await aplicarPlan({ ferreteriaId, usuarioId, plan, crearNuevos, nombreArchivo: archivo.name });
    return NextResponse.json({ aplicado: true, resultado: hecho });
  }

  const recorte = <T,>(l: T[]) => ({ total: l.length, muestra: l.slice(0, MUESTRA) });
  return NextResponse.json({
    aplicado: false,
    resumen: plan.resumen,
    codigo: recorte(plan.codigo), iva: recorte(plan.iva), unidad: recorte(plan.unidad), precio: recorte(plan.precio),
    descripcionAdicional: { total: plan.descripcionAdicional.length }, nuevos: recorte(plan.nuevos),
    avisos: Object.fromEntries(Object.entries(plan.avisos).map(([k, v]) => [k, recorte(v)])),
  });
}
