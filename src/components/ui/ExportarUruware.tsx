"use client";

import { useState } from "react";
import { FileDown } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Alert } from "@/components/ui/Alert";

type Parte = { productos: number; nombresCortados: number; sinPrecio: number; exentos: number };
type Resumen = { total: number; pesos: Parte; dolares: Parte };

function Fila({ etiqueta, valor }: { etiqueta: string; valor: number }) {
  return <li className="flex justify-between gap-4"><span className="text-muted-foreground">{etiqueta}</span><span className="tabular-nums">{valor}</span></li>;
}

function Bloque({ titulo, parte, moneda }: { titulo: string; parte: Parte; moneda: "UYU" | "USD" }) {
  return (
    <section className="flex flex-col gap-1 rounded-md border border-border p-3">
      <h3 className="font-medium">{titulo}: {parte.productos} productos</h3>
      <ul className="flex flex-col gap-0.5 text-xs">
        <Fila etiqueta="Con IVA exento" valor={parte.exentos} />
        <Fila etiqueta="Nombre de más de 80 letras (se corta; el completo va en la descripción)" valor={parte.nombresCortados} />
        <Fila etiqueta="Sin precio (salen sin precio)" valor={parte.sinPrecio} />
      </ul>
      <button type="button" className="mt-1 self-start text-xs text-muted-foreground underline" disabled={parte.productos === 0} onClick={() => { window.location.href = `/api/productos/exportar-uruware?moneda=${moneda}`; }}>
        Descargar solo {moneda === "UYU" ? "los de pesos" : "los de dólares"} (para probar con un lote chico)
      </button>
    </section>
  );
}

export function ExportarUruware() {
  const [abierto, setAbierto] = useState(false);
  const [resumen, setResumen] = useState<Resumen | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function abrir() {
    setAbierto(true); setResumen(null); setError(null);
    try {
      const res = await fetch("/api/productos/exportar-uruware?resumen=1");
      if (!res.ok) { setError("No se pudo preparar el resumen."); return; }
      setResumen(await res.json());
    } catch { setError("No se pudo conectar. Probá de nuevo."); }
  }

  return (
    <>
      <Button variant="outline" onClick={abrir}><FileDown className="h-4 w-4" /> Exportar para Uruware</Button>
      <Modal open={abierto} onClose={() => setAbierto(false)} title="Exportar para Uruware" footer={<Button variant="outline" onClick={() => setAbierto(false)}>Cerrar</Button>}>
        <div className="flex flex-col gap-3">
          {error && <Alert>{error}</Alert>}
          {!resumen && !error && <p className="text-muted-foreground">Preparando el resumen…</p>}
          {resumen && (
            <>
              <p>Se exportan los <b>{resumen.total}</b> productos activos en un solo archivo. Cada línea lleva su moneda (pesos o dólares) al final. En Uruware: <i>Productos y servicios → Importar → Seleccionar archivo</i>, y elegí el punto y coma (;) como separador.</p>
              <Button disabled={resumen.total === 0} onClick={() => { window.location.href = "/api/productos/exportar-uruware"; }}>
                <FileDown className="h-4 w-4" /> Descargar archivo para Uruware
              </Button>
              <Bloque titulo="Pesos" parte={resumen.pesos} moneda="UYU" />
              <Bloque titulo="Dólares" parte={resumen.dolares} moneda="USD" />
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
