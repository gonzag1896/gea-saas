"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { FileUp } from "lucide-react";
import { Button } from "@/components/ui/Button";
import { Modal } from "@/components/ui/Modal";
import { Alert } from "@/components/ui/Alert";

type Muestra<T> = { total: number; muestra: T[] };
type Cambio = { codigo: string; nombre: string; antes: unknown; despues: unknown };
type Aviso = { codigo: string; nombre: string; detalle?: string };
type Vista = {
  resumen: { lineasLeidas: number; incompletas: number; coincidenPorCodigo: number; recodificados: number; coincidenPorNombre: number; nuevos: number; ambiguos: number; sinCodigoSinPar: number; soloEnGea: number };
  codigo: Muestra<Cambio>; iva: Muestra<Cambio>; unidad: Muestra<Cambio>; precio: Muestra<Cambio>;
  descripcionAdicional: { total: number };
  nuevos: Muestra<{ codigo: string; nombre: string }>;
  avisos: Record<"tasaMinima" | "ivaNoSoportado" | "ivaVacio" | "sinMoneda" | "nombreDistinto" | "ambiguos" | "sinCodigoSinPar", Muestra<Aviso>>;
};

const texto = (v: unknown) => (v && typeof v === "object" ? `${(v as { precio: number }).precio} ${(v as { moneda: string }).moneda}` : String(v));

function Detalle({ titulo, total, children }: { titulo: string; total: number; children: React.ReactNode }) {
  if (total === 0) return null;
  return (
    <details className="rounded-md border border-border px-3 py-2">
      <summary className="cursor-pointer font-medium">{titulo}: {total}</summary>
      <ul className="mt-2 flex max-h-40 flex-col gap-1 overflow-y-auto text-xs text-muted-foreground">{children}</ul>
    </details>
  );
}

export function ImportarUruware() {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [abierto, setAbierto] = useState(false);
  const [archivo, setArchivo] = useState<File | null>(null);
  const [vista, setVista] = useState<Vista | null>(null);
  const [crearNuevos, setCrearNuevos] = useState(false);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hecho, setHecho] = useState<string | null>(null);

  function cerrar() { setAbierto(false); setArchivo(null); setVista(null); setError(null); setHecho(null); setCrearNuevos(false); }

  async function enviar(aplicar: boolean) {
    if (!archivo) return;
    setCargando(true); setError(null);
    const form = new FormData();
    form.set("archivo", archivo);
    if (aplicar) form.set("aplicar", "1");
    if (aplicar && crearNuevos) form.set("crearNuevos", "1");
    try {
      const res = await fetch("/api/productos/importar-uruware", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { setError(data.error ?? "No se pudo procesar el archivo."); return; }
      if (data.aplicado) {
        const r = data.resultado;
        setHecho(`Listo: ${r.actualizados} productos actualizados (${r.preciosCambiados} precios, ${r.ivaCambiados} IVA, ${r.codigosCambiados} códigos)${r.creados ? ` y ${r.creados} productos nuevos` : ""}.`);
        setVista(null);
        router.refresh();
      } else setVista(data);
    } catch { setError("No se pudo conectar. Probá de nuevo."); } finally { setCargando(false); }
  }

  const cambios = vista ? vista.precio.total + vista.iva.total + vista.codigo.total + vista.unidad.total + vista.descripcionAdicional.total : 0;
  const lista = (m: Muestra<Cambio>) => m.muestra.map((c, i) => <li key={i}>{c.codigo} · {c.nombre}: {texto(c.antes)} → {texto(c.despues)}</li>);
  const avisos = (m: Muestra<Aviso>) => m.muestra.map((a, i) => <li key={i}>{a.codigo || "(sin código)"} · {a.nombre}{a.detalle ? ` — ${a.detalle}` : ""}</li>);

  return (
    <>
      <Button variant="outline" onClick={() => setAbierto(true)}><FileUp className="h-4 w-4" /> Importar desde Uruware</Button>
      <Modal open={abierto} onClose={cerrar} title="Importar listado de Uruware"
        footer={hecho ? <Button onClick={cerrar}>Cerrar</Button> : (
          <>
            <Button variant="outline" onClick={cerrar}>Cancelar</Button>
            {!vista && <Button disabled={!archivo || cargando} onClick={() => enviar(false)}>{cargando ? "Analizando…" : "Ver cambios"}</Button>}
            {vista && <Button disabled={cargando || (cambios === 0 && !(crearNuevos && vista.nuevos.total > 0))} onClick={() => enviar(true)}>{cargando ? "Aplicando…" : "Aplicar cambios"}</Button>}
          </>
        )}>
        <div className="flex flex-col gap-3">
          {hecho && <Alert variant="success">{hecho}</Alert>}
          {error && <Alert>{error}</Alert>}
          {!hecho && !vista && (
            <>
              <p>Subí el listado de productos que se descarga desde Uruware (Excel). Antes de guardar nada vas a ver qué va a cambiar.</p>
              <input ref={input} type="file" accept=".xlsx,.txt,.csv" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
            </>
          )}
          {vista && (
            <>
              <p>Se leyeron <b>{vista.resumen.lineasLeidas}</b> productos de Uruware. Coinciden <b>{vista.resumen.coincidenPorCodigo + vista.resumen.recodificados + vista.resumen.coincidenPorNombre}</b> con los de GEA. Uruware manda en precio, moneda, IVA y unidad; los nombres no se tocan.</p>
              <div className="flex flex-col gap-2">
                <Detalle titulo="Precios o moneda que cambian" total={vista.precio.total}>{lista(vista.precio)}</Detalle>
                <Detalle titulo="IVA que cambia" total={vista.iva.total}>{lista(vista.iva)}</Detalle>
                <Detalle titulo="Códigos que se actualizan al de Uruware" total={vista.codigo.total}>{lista(vista.codigo)}</Detalle>
                <Detalle titulo="Unidades de medida que se completan" total={vista.unidad.total}>{lista(vista.unidad)}</Detalle>
                {vista.descripcionAdicional.total > 0 && <p className="text-xs text-muted-foreground">Descripciones adicionales que se completan: {vista.descripcionAdicional.total}</p>}
              </div>
              {cambios === 0 && <Alert variant="info">No hay cambios para aplicar: GEA ya coincide con Uruware.</Alert>}
              {vista.nuevos.total > 0 && (
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1" checked={crearNuevos} onChange={(e) => setCrearNuevos(e.target.checked)} />
                  <span>Crear los <b>{vista.nuevos.total}</b> productos que están en Uruware y no en GEA (quedan sin clasificar y con precio y moneda de Uruware).</span>
                </label>
              )}
              <p className="text-xs font-medium text-muted-foreground">Para revisar (no se modifican)</p>
              <div className="flex flex-col gap-2">
                <Detalle titulo="Con tasa mínima en Uruware (GEA todavía no la maneja)" total={vista.avisos.tasaMinima.total}>{avisos(vista.avisos.tasaMinima)}</Detalle>
                <Detalle titulo="Sin IVA en Uruware" total={vista.avisos.ivaVacio.total}>{avisos(vista.avisos.ivaVacio)}</Detalle>
                <Detalle titulo="Otros tipos de IVA sin soporte" total={vista.avisos.ivaNoSoportado.total}>{avisos(vista.avisos.ivaNoSoportado)}</Detalle>
                <Detalle titulo="Sin moneda en Uruware (no se tocó el precio)" total={vista.avisos.sinMoneda.total}>{avisos(vista.avisos.sinMoneda)}</Detalle>
                <Detalle titulo="Nombre distinto entre Uruware y GEA" total={vista.avisos.nombreDistinto.total}>{avisos(vista.avisos.nombreDistinto)}</Detalle>
                <Detalle titulo="No se pudo saber a qué producto corresponden" total={vista.avisos.ambiguos.total}>{avisos(vista.avisos.ambiguos)}</Detalle>
                <Detalle titulo="Sin código en Uruware y sin equivalente en GEA" total={vista.avisos.sinCodigoSinPar.total}>{avisos(vista.avisos.sinCodigoSinPar)}</Detalle>
              </div>
            </>
          )}
        </div>
      </Modal>
    </>
  );
}
