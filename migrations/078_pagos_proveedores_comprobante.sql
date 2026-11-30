-- 078 · Comprobante en los pagos (30-nov-2026)
-- Las reposiciones a quien pagó de su bolsa son filas de pagos_proveedores (un folio PP, proveedor_id nulo).
-- Para anexarles la ficha de la transferencia o el recibo firmado se guarda la ruta del archivo en el bucket
-- privado `comprobantes` (empresa/<id>/reposiciones/...). La columna va al final de la vista (lista explícita).

ALTER TABLE control_obra.pagos_proveedores ADD COLUMN IF NOT EXISTS comprobante_url text NULL;

CREATE OR REPLACE VIEW public.pagos_proveedores WITH (security_invoker = true) AS
 SELECT id, empresa_id, obra_id, gasto_id, orden_compra_id, proveedor_id, numero_pago, fecha_pago, monto,
        metodo_pago, referencia, banco, concepto, notas, created_by, created_at, updated_at, conciliado_at,
        comprobante_url
   FROM control_obra.pagos_proveedores;
