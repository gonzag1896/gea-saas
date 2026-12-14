import { prisma } from "@/lib/db";
import { auditar } from "@/lib/auditoria";
import { EntidadNoEncontradaError, EstadoInvalidoError } from "@/lib/errores-dominio";

const LARGO_MAXIMO = 64;

// Un lector USB "tipea" el código y puede colar espacios o saltos de línea.
export function normalizarCodigoBarras(codigo: string): string {
  return codigo.replace(/[\u0000-\u001f\u007f]/g, "").trim();
}

// Asocia un código de barras escaneado a un producto que todavía no tiene
// uno: así el catálogo aprende los códigos a medida que se escanean en el
// mostrador, sin una carga previa. Reglas, todas a propósito:
//  - NUNCA pisa un código de barras que el producto ya tiene (para cambiarlo
//    se edita el producto: es una decisión, no un efecto del escaneo).
//  - Un código de barras identifica un solo producto de la ferretería: si ya
//    está en otro, se dice en cuál en vez de moverlo.
export async function asociarCodigoBarras(ferreteriaId: string, productoId: string, codigoCrudo: string, usuarioId: string) {
  const codigo = normalizarCodigoBarras(codigoCrudo);
  if (!codigo) throw new EstadoInvalidoError("El código de barras está vacío.");
  if (codigo.length > LARGO_MAXIMO) throw new EstadoInvalidoError(`El código de barras es demasiado largo (máximo ${LARGO_MAXIMO} caracteres).`);

  const producto = await prisma.producto.findUnique({
    where: { id_ferreteriaId: { id: productoId, ferreteriaId } },
    select: { id: true, codigo: true, descripcion: true, codigoBarras: true, activo: true },
  });
  if (!producto || !producto.activo) throw new EntidadNoEncontradaError("Producto no encontrado.");

  if (producto.codigoBarras) {
    throw new EstadoInvalidoError(
      producto.codigoBarras === codigo
        ? "Ese producto ya tiene ese código de barras."
        : `Ese producto ya tiene otro código de barras (${producto.codigoBarras}). Para cambiarlo, editá el producto.`,
    );
  }

  const yaUsado = await prisma.producto.findFirst({
    where: { ferreteriaId, codigoBarras: codigo },
    select: { codigo: true, descripcion: true },
  });
  if (yaUsado) {
    throw new EstadoInvalidoError(`Ese código de barras ya pertenece a otro producto: ${yaUsado.codigo} — ${yaUsado.descripcion}.`);
  }

  try {
    // El where con codigoBarras: null cierra la carrera con otra persona que
    // asocie otro código al mismo producto en el mismo instante.
    const { count } = await prisma.producto.updateMany({
      where: { id: productoId, ferreteriaId, codigoBarras: null },
      data: { codigoBarras: codigo },
    });
    if (count === 0) throw new EstadoInvalidoError("Ese producto acaba de recibir un código de barras. Probá de nuevo.");
  } catch (error) {
    // UNIQUE (ferreteriaId, codigoBarras): otro producto lo tomó justo antes.
    if (error instanceof Error && "code" in error && error.code === "P2002") {
      throw new EstadoInvalidoError("Ese código de barras ya pertenece a otro producto.");
    }
    throw error;
  }

  await auditar({
    accion: "PRODUCTO_CODIGO_BARRAS_ASOCIA",
    usuarioId,
    ferreteriaId,
    entidad: "Producto",
    entidadId: productoId,
    detalle: { codigoBarras: codigo, productoCodigo: producto.codigo },
  });

  return { id: producto.id, codigoBarras: codigo };
}
