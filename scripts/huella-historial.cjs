/* eslint-disable */
// SOLO LEE. Calcula una "huella" (cantidad de filas + md5 del contenido) de cada
// tabla del historial: ventas, compras, devoluciones, caja, cuentas corrientes,
// stock, etc. Se corre ANTES y DESPUÉS de importar/aplicar cambios al catálogo y
// se comparan: si las huellas son iguales, el historial no se tocó.
// Solo mira las tablas del historial (ventas, compras, devoluciones, caja, cuentas
// corrientes, stock, clientes, proveedores y listas de precio). Quedan afuera las
// que cambian solas (sesiones, usuarios, rate limit, auditoría) y las del
// catálogo que la importación SÍ modifica (Producto, Categoria, SubCategoria, Marca).
//
// Uso (PowerShell, desde C:\Apps\GEA):
//   $env:DATABASE_URL = "<url de la base>"
//   node scripts/huella-historial.cjs > huella-antes.txt
//   (...importar / aplicar...)
//   node scripts/huella-historial.cjs > huella-despues.txt
//   fc huella-antes.txt huella-despues.txt      # sin diferencias = historial intacto
const { PrismaClient } = require("@prisma/client");
const prisma = new PrismaClient();
const HISTORIAL = /^(Venta|Compra|Devolucion|Cierre|Cuenta|Movimiento|Cobro|Recibo|Pago(?!Plataforma)|Cliente|Proveedor|PrecioProducto|ListaPrecio)/;
(async () => {
  const tablas = (await prisma.$queryRawUnsafe(`select table_name from information_schema.tables where table_schema='public' and table_type='BASE TABLE' order by 1`)).map((t) => t.table_name).filter((t) => HISTORIAL.test(t));
  for (const t of tablas) {
    const [r] = await prisma.$queryRawUnsafe(`select count(*)::int as n, coalesce(md5(string_agg(x::text, '|' order by x::text)), '-') as h from "${t}" x`);
    console.log(`${t.padEnd(32)} filas=${String(r.n).padStart(6)}  md5=${r.h}`);
  }
  await prisma.$disconnect();
})().catch((e) => { console.error("ERROR:", e.message); process.exit(1); });
