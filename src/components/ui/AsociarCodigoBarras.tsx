"use client";

import { useState } from "react";
import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { ProductoAutocomplete, type ProductoOpcion } from "@/components/ui/ProductoAutocomplete";

// Se muestra cuando se escanea un código de barras que ningún producto tiene:
// en vez de solo avisar "no existe", se elige a qué producto corresponde y
// queda guardado — así el catálogo aprende los códigos a medida que se
// escanean en el mostrador, sin una carga previa. Solo se puede asociar a un
// producto que todavía no tiene código de barras (nunca se pisa uno).
export function AsociarCodigoBarras({
  codigo,
  listaPrecioId,
  onAsociado,
  onCancelar,
}: {
  codigo: string;
  listaPrecioId?: string | null;
  onAsociado: (producto: ProductoOpcion) => void;
  onCancelar: () => void;
}) {
  const [producto, setProducto] = useState<ProductoOpcion | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const yaTieneCodigo = Boolean(producto?.codigoBarras);

  async function asociar() {
    if (!producto || yaTieneCodigo) return;
    setEnviando(true);
    setError(null);
    try {
      const res = await fetch("/api/productos/asociar-codigo-barras", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ productoId: producto.id, codigoBarras: codigo }),
      });
      if (!res.ok) {
        setError((await res.json().catch(() => null))?.error ?? "No se pudo asociar el código.");
        return;
      }
      onAsociado({ ...producto, codigoBarras: codigo });
    } catch {
      setError("No se pudo asociar el código. Revisá la conexión y probá de nuevo.");
    } finally {
      setEnviando(false);
    }
  }

  return (
    <div role="group" aria-label="Asociar código de barras" className="flex flex-col gap-3 rounded-md border border-warning/40 bg-warning/5 p-3">
      <p className="flex items-start gap-2 text-sm text-foreground">
        <Link2 className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden="true" />
        <span>
          Ningún producto tiene el código de barras <span className="font-mono font-semibold">{codigo}</span>. ¿A qué producto corresponde?
          La próxima vez se va a encontrar solo.
        </span>
      </p>

      {/* El Enter del buscador no debe enviar el formulario de la venta/compra que lo contiene. */}
      <div onKeyDown={(e) => { if (e.key === "Enter") e.preventDefault(); }}>
        <ProductoAutocomplete seleccionado={producto} onChange={(p) => { setProducto(p); setError(null); }} listaPrecioId={listaPrecioId} placeholder="Buscá el producto por código o nombre…" />
      </div>

      {yaTieneCodigo && (
        <p className="text-sm text-danger">
          Ese producto ya tiene otro código de barras ({producto?.codigoBarras}). Para cambiarlo, editá el producto.
        </p>
      )}
      {error && <p className="text-sm text-danger">{error}</p>}

      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={asociar} disabled={!producto || yaTieneCodigo} loading={enviando}>
          Asociar y continuar
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancelar} disabled={enviando}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
