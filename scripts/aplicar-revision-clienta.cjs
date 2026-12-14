/* eslint-disable */
// Carga única: aplica a GEA lo que la clienta (Los Quebrachos) corrigió a mano
// en su Excel "para revisar" y lo que trae su Excel original. Decisiones
// acordadas con ella (14/12/2026):
//   1. Los productos nuevos reciben el código "prefijo + número siguiente".
//   2. Las filas que ella marcó para eliminar se DAN DE BAJA (activo = false),
//      no se borran: se pueden reactivar desde Productos.
//   3. Los códigos manda Uruware: este script NO toca códigos de productos
//      existentes (eso lo hace "Importar desde Uruware" en Productos).
//   4. Se cargan los códigos de barras del Excel original.
// Además aplica sus correcciones: moneda completada, precio completado,
// nombres corregidos y el IVA que definió.
//
// Orden recomendado en producción: primero "Importar desde Uruware" (pantalla
// Productos) y recién después este script, pasándole el mismo export de
// Uruware con --uruware para no crear productos que Uruware ya tiene ni
// repetir códigos.
//
// Por defecto SOLO LEE y muestra qué haría. Escribe únicamente con --aplicar.
// Es idempotente: correrlo dos veces no duplica nada.
//
// Uso (PowerShell, desde C:\Apps\GEA):
//   $env:DATABASE_URL = "<url de la base>"
//   node scripts/aplicar-revision-clienta.cjs --ferreteria="Los Quebrachos" `
//     --revisado="<2-para-revisar...xlsx>" --original="<listado original.xlsx>" `
//     --uruware="<ListadoDeProductos_Servicios ... .xlsx>"            # simulación
//   ... --aplicar                                                      # escribe
const fs = require("fs");
const ExcelJS = require("exceljs");
const { PrismaClient } = require("@prisma/client");

const arg = (n) => { const a = process.argv.find((x) => x.startsWith(`--${n}=`)); return a ? a.slice(n.length + 3) : undefined; };
const APLICAR = process.argv.includes("--aplicar");
const FERRETERIA = arg("ferreteria"), REVISADO = arg("revisado"), ORIGINAL = arg("original"), URUWARE = arg("uruware");
if (!FERRETERIA || !REVISADO || !ORIGINAL) { console.error("Faltan argumentos: --ferreteria, --revisado y --original son obligatorios."); process.exit(1); }

const prisma = new PrismaClient();
const v = (c) => (c && typeof c === "object" && "result" in c ? c.result : c && typeof c === "object" && "richText" in c ? c.richText.map((t) => t.text).join("") : c);
const limpio = (s) => String(s ?? "").replace(/\s+/g, " ").trim();
const kn = (s) => limpio(s).toLowerCase();
const r2 = (n) => Math.round(n * 100) / 100;
const FILAS_A_ELIMINAR = [244, 245, 2091, 2092]; // nota de la clienta en la hoja Resumen
const RE_URUWARE = /^([^,]*),([^,]*),(.*),([^,]*),(\d+(?:\.\d+)?),(\d*),(.*),(UYU|USD|),([^,]*),([^,]*)$/;

async function hojaFilas(ruta, nombre) {
  const wb = new ExcelJS.Workbook(); await wb.xlsx.readFile(ruta);
  const ws = nombre ? wb.getWorksheet(nombre) : wb.worksheets[0]; const out = [];
  ws.eachRow((r, n) => out.push({ n, v: r.values.slice(1).map(v) }));
  return out;
}

(async () => {
  const fer = await prisma.ferreteria.findFirst({ where: { OR: [{ id: FERRETERIA }, { nombre: FERRETERIA }] } });
  if (!fer) throw new Error(`No encontré la ferretería "${FERRETERIA}".`);
  console.log(`${APLICAR ? "APLICANDO" : "SIMULACIÓN (no escribe)"} en "${fer.nombre}" — base ${(() => { try { return new URL(process.env.DATABASE_URL).host; } catch { return "?"; } })()}\n`);

  const gea = await prisma.producto.findMany({ where: { ferreteriaId: fer.id } });
  const porNombre = new Map(); for (const p of gea) { const k = kn(p.descripcion); (porNombre.get(k) ?? porNombre.set(k, []).get(k)).push(p); }
  const unico = (...nombres) => { for (const n of nombres) { const l = porNombre.get(kn(n)); if (l?.length === 1) return l[0]; } return null; };

  // Excel original (fila n -> datos) y Excel revisado
  const orig = new Map();
  for (const { n, v: x } of await hojaFilas(ORIGINAL, "Datos")) if (n > 1) orig.set(n, { nombre: limpio(x[4]), barra: x[2], precio: Number(x[7]) || 0, moneda: limpio(x[6]) });
  const revisadas = (await hojaFilas(REVISADO, "Para revisar")).filter((f) => f.n > 1).map((f) => f.v);

  // Códigos y nombres que ya existen en Uruware (si se pasó el export)
  const codigosUruware = new Set(), nombresUruware = new Set();
  if (URUWARE) for (const { v: x } of await hojaFilas(URUWARE)) { const m = RE_URUWARE.exec(String(x[0] ?? "")); if (m) { if (limpio(m[2])) codigosUruware.add(kn(m[2])); nombresUruware.add(kn(m[3])); } }

  const cambios = new Map(); // productoId -> { data, motivos[] }
  const poner = (p, campo, valor, motivo) => { const c = cambios.get(p.id) ?? cambios.set(p.id, { p, data: {}, motivos: [] }).get(p.id); c.data[campo] = valor; c.motivos.push(motivo); };
  const informe = { sinPar: [], precioDistinto: [], barrasConflicto: [], barrasNoEncontradas: 0, barrasInvalidas: [] };

  // 1) Correcciones de la clienta sobre filas existentes
  for (const r of revisadas) {
    const n = r[0]; if (!n) continue;
    const o = orig.get(n); if (!o) continue;
    const nombreNuevo = limpio(r[4]), moneda = limpio(r[7]), precio = Number(r[6]) || 0, ind = Number(r[8]);
    const p = unico(o.nombre, nombreNuevo);
    const cambioAlgo = nombreNuevo !== o.nombre || (!o.moneda && (moneda === "UYU" || moneda === "USD")) || (!o.precio && precio > 0) || ind === 1;
    if (!p) { if (cambioAlgo) informe.sinPar.push(`fila ${n} "${o.nombre}"`); continue; }
    if (nombreNuevo !== o.nombre && kn(p.descripcion) !== kn(nombreNuevo)) poner(p, "descripcion", nombreNuevo, `nombre corregido (fila ${n})`);
    if (!o.moneda && (moneda === "UYU" || moneda === "USD") && p.moneda !== moneda) poner(p, "moneda", moneda, `moneda completada: ${moneda} (fila ${n})`);
    if (!o.precio && precio > 0) { if (Number(p.precioVenta) === 0) { poner(p, "precioVenta", precio, `precio completado: ${precio} (fila ${n})`); poner(p, "fechaUltActualizacionPrecio", new Date(), "precio"); } else if (Number(p.precioVenta) !== precio) informe.precioDistinto.push(`${p.codigo}: GEA ${p.precioVenta} vs su Excel ${precio}`); }
    const iva = ind === 1 ? "EXENTO" : ind === 3 ? "TOTAL" : null;
    if (iva && p.ivaDefecto !== iva) poner(p, "ivaDefecto", iva, `IVA ${iva === "EXENTO" ? "exento" : "22%"} (fila ${n})`);
  }

  // 2) Bajas pedidas por la clienta
  for (const n of FILAS_A_ELIMINAR) { const o = orig.get(n); const p = o && unico(o.nombre); if (!o) continue; if (!p) { informe.sinPar.push(`baja fila ${n} "${o.nombre}" (no está en GEA o está repetido)`); continue; } if (p.activo) poner(p, "activo", false, `dado de baja a pedido de la clienta (fila ${n})`); }

  // 3) Códigos de barras del Excel original
  const barrasUsadas = new Map(gea.filter((p) => p.codigoBarras).map((p) => [p.codigoBarras, p]));
  for (const [n, o] of orig) {
    const barra = o.barra === null || o.barra === undefined ? "" : (typeof o.barra === "number" ? String(Math.round(o.barra)) : limpio(o.barra));
    if (!barra) continue;
    if (!/^\d{6,14}$/.test(barra)) { informe.barrasInvalidas.push(`${o.nombre.slice(0, 30)}: "${barra}"`); continue; }
    const p = unico(o.nombre); if (!p) { informe.barrasNoEncontradas++; continue; }
    if (p.codigoBarras === barra || cambios.get(p.id)?.data.codigoBarras === barra) continue;
    if (p.codigoBarras) { informe.barrasConflicto.push(`${p.codigo}: GEA tiene ${p.codigoBarras}, su Excel ${barra}`); continue; }
    const otro = barrasUsadas.get(barra); if (otro && otro.id !== p.id) { informe.barrasConflicto.push(`${p.codigo}: el código ${barra} ya lo tiene ${otro.codigo}`); continue; }
    poner(p, "codigoBarras", barra, "código de barras"); barrasUsadas.set(barra, p);
  }

  // 4) Productos nuevos (filas sin número): prefijo + número siguiente
  const todosCodigos = new Set([...gea.map((p) => kn(p.codigo)), ...codigosUruware]);
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const siguienteCodigo = (prefijo) => {
    const re = new RegExp(`^${esc(limpio(prefijo))}\\s+0*(\\d+)$`, "i");
    let max = 0, ancho = 0, forma = limpio(prefijo);
    const fuentes = [...gea.map((p) => p.codigo), ...codigosUruware];
    for (const c of fuentes) { const m = re.exec(limpio(c)); if (m) { const num = Number(m[1]); const digitos = /(\d+)$/.exec(limpio(c))[1].length; if (num >= max) { max = num; ancho = Math.max(ancho, digitos); } forma = limpio(c).replace(/\s+\d+$/, ""); } }
    const num = max + 1; if (!ancho) ancho = 4;
    return { codigo: `${forma} ${String(num).padStart(ancho, "0")}`, nuevoPrefijo: max === 0 };
  };
  const nuevos = [], omitidos = [], prefijosNuevos = new Set();
  for (const r of revisadas.filter((x) => !x[0])) {
    const nombre = limpio(r[4]); if (!nombre) continue;
    if (porNombre.has(kn(nombre))) { omitidos.push(`${nombre} (ya está en GEA)`); continue; }
    if (nombresUruware.has(kn(nombre))) { omitidos.push(`${nombre} (ya está en Uruware: lo trae "Importar desde Uruware")`); continue; }
    if (nuevos.some((x) => kn(x.descripcion) === kn(nombre))) { omitidos.push(`${nombre} (repetido en su lista)`); continue; }
    const { codigo, nuevoPrefijo } = siguienteCodigo(r[3]); if (nuevoPrefijo) prefijosNuevos.add(limpio(r[3]));
    todosCodigos.add(kn(codigo)); codigosUruware.add(kn(codigo)); gea.push({ codigo }); // reserva el número para el próximo
    nuevos.push({ codigo, descripcion: nombre, precioVenta: Number(r[6]) || 0, moneda: limpio(r[7]) === "USD" ? "USD" : "UYU", ivaDefecto: Number(r[8]) === 1 ? "EXENTO" : "TOTAL" });
  }

  // ---- Informe
  const porMotivo = {}; for (const c of cambios.values()) for (const m of c.motivos) { const k = m.replace(/\(fila \d+\)/, "").replace(/: [\d.]+|: \w+/, "").trim(); porMotivo[k] = (porMotivo[k] ?? 0) + 1; }
  console.log("Productos existentes que se modifican:", cambios.size, porMotivo);
  for (const c of [...cambios.values()].filter((c) => !c.motivos.every((m) => m === "código de barras")).slice(0, 30)) console.log("  ·", c.p.codigo, "|", c.p.descripcion.slice(0, 40), "→", c.motivos.filter((m) => m !== "precio").join("; "));
  console.log(`\nProductos NUEVOS a crear: ${nuevos.length}`); for (const x of nuevos) console.log(`  + ${x.codigo.padEnd(18)} ${x.descripcion.slice(0, 55)} | ${x.precioVenta} ${x.moneda} | ${x.ivaDefecto}`);
  if (prefijosNuevos.size) console.log("  ⚠ prefijos sin ningún código previo (arrancan en 0001):", [...prefijosNuevos].join(", "));
  console.log(`\nOmitidos: ${omitidos.length}`); omitidos.forEach((o) => console.log("  -", o));
  console.log(`\nSin equivalente en GEA (no se tocan): ${informe.sinPar.length}`); informe.sinPar.slice(0, 15).forEach((o) => console.log("  ?", o));
  console.log(`Precios que difieren (no se pisan): ${informe.precioDistinto.length}`, informe.precioDistinto.slice(0, 5));
  console.log(`Códigos de barras: a cargar ${[...cambios.values()].filter((c) => c.data.codigoBarras).length} | sin producto en GEA ${informe.barrasNoEncontradas} | descartados por no ser un código (${informe.barrasInvalidas.length}) | en conflicto ${informe.barrasConflicto.length}`, informe.barrasConflicto.slice(0, 5));

  if (!APLICAR) { console.log("\n(simulación: no se escribió nada. Agregá --aplicar para guardar.)"); return; }

  // ---- Escritura
  for (const c of cambios.values()) await prisma.producto.update({ where: { id: c.p.id }, data: c.data });
  let creados = 0;
  if (nuevos.length) {
    const cat = await prisma.categoria.upsert({ where: { ferreteriaId_nombre: { ferreteriaId: fer.id, nombre: "Otros" } }, update: {}, create: { ferreteriaId: fer.id, nombre: "Otros" } });
    const sub = await prisma.subCategoria.upsert({ where: { categoriaId_nombre: { categoriaId: cat.id, nombre: "Sin clasificar" } }, update: {}, create: { ferreteriaId: fer.id, categoriaId: cat.id, nombre: "Sin clasificar" } });
    const marca = await prisma.marca.upsert({ where: { ferreteriaId_nombre: { ferreteriaId: fer.id, nombre: "Sin marca (a revisar)" } }, update: {}, create: { ferreteriaId: fer.id, nombre: "Sin marca (a revisar)" } });
    creados = (await prisma.producto.createMany({ data: nuevos.map((x) => ({ ...x, ferreteriaId: fer.id, subCategoriaId: sub.id, marcaId: marca.id, unidadMedida: "N/A" })), skipDuplicates: true })).count;
  }
  await prisma.auditLog.create({ data: { accion: "PRODUCTO_IMPORTA_URUWARE", ferreteriaId: fer.id, detalle: { origen: "aplicar-revision-clienta.cjs", modificados: cambios.size, creados, bajas: [...cambios.values()].filter((c) => c.data.activo === false).length } } });
  console.log(`\nLISTO: ${cambios.size} productos modificados, ${creados} creados.`);
})().catch((e) => { console.error("ERROR:", e.message); process.exit(1); }).finally(() => prisma.$disconnect());
