import { NextResponse } from "next/server";
import { z } from "zod";
import { obtenerContextoTenant } from "@/lib/tenant";
import { tienePermiso } from "@/lib/permisos";
import { asociarCodigoBarras } from "@/lib/producto-codigo-barras";
import { manejarErrorNegocio } from "@/lib/errores-negocio";

const schema = z.object({
  productoId: z.string().min(1, "Elegí el producto."),
  codigoBarras: z.string().min(1, "Falta el código de barras."),
});

// Asocia un código de barras escaneado a un producto que todavía no tiene
// uno. El permiso es el de la pantalla donde se escanea (ventas o compras
// "crear"), no "productos:modificar": es a propósito, igual que el alta
// rápida — un Cajero que escanea un código desconocido puede vincularlo sin
// poder editar fichas. Lo que NO puede hacer (nadie, desde acá) es pisar un
// código de barras que el producto ya tiene.
export async function POST(req: Request) {
  const contexto = await obtenerContextoTenant();
  if (!contexto) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const permitido = tienePermiso(contexto.rol, "ventas", "crear") || tienePermiso(contexto.rol, "compras", "crear");
  if (!permitido || contexto.soporte || contexto.inhabilitada) return NextResponse.json({ error: "No autorizado." }, { status: 403 });

  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "Datos inválidos." }, { status: 400 });

  try {
    const producto = await asociarCodigoBarras(contexto.ferreteriaId, parsed.data.productoId, parsed.data.codigoBarras, contexto.usuarioId);
    return NextResponse.json({ ok: true, producto });
  } catch (error) {
    return manejarErrorNegocio(error);
  }
}
