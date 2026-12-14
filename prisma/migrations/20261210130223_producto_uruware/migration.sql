-- Datos del producto para emitir comprobantes (formato de importación de Uruware).
-- Todos los productos existentes quedan con IVA 22% y sin unidad de medida (N/A).
ALTER TABLE "Producto" ADD COLUMN     "descripcionAdicional" TEXT,
ADD COLUMN     "ivaDefecto" "TipoIva" NOT NULL DEFAULT 'TOTAL',
ADD COLUMN     "unidadMedida" TEXT NOT NULL DEFAULT 'N/A';
