# Arquitectura

## Visión general

```
Navegador (React SPA)  ──HTTPS──>  Supabase
  · clave publicable                 · PostgREST → PostgreSQL (RLS + RPC SECURITY DEFINER)
  · JWT del usuario                  · Auth (sesiones, recuperación)
                                     · Storage (buckets privados por tienda)
                                     · Edge Function admin-users (única con service_role)
```

- El frontend **nunca** recibe la clave `service_role`. `src/lib/env.ts` rechaza en tiempo de arranque claves `sb_secret_…` o JWT con rol `service_role`.
- Toda regla crítica vive en PostgreSQL. Ocultar menús en React es solo experiencia de usuario.

## Multi-tienda
Cada tabla comercial lleva `store_id`. Las referencias internas usan **FK compuestas** `(store_id, id)`: aunque alguien adivine el UUID de una categoría de otra tienda, la FK lo rechaza (las FK no respetan RLS, por eso esta defensa es necesaria).

## Permisos
- `permissions` (catálogo global de códigos) → `role_permissions` → `roles` (por tienda) → `store_members` (usuario + rol + activo).
- Roles de sistema por tienda: **Administrador** (todos los permisos, inmodificable) y **Vendedor** (editable). Se pueden crear roles personalizados.
- Políticas RLS: `store_id in (select private.stores_with_permission('<permiso>'))`. La función se evalúa una vez por consulta (subplan), no por fila.
- Funciones auxiliares en el esquema `private` (no expuesto por la API).
- Protecciones: nadie puede quitarse su propio rol ni desactivarse; siempre queda al menos un administrador activo; un usuario desactivado pierde acceso de inmediato (RLS verifica `active` en cada consulta).

## Inventario y unidades
- Cada producto tiene **una unidad base**; la existencia (`inventory_balances`) siempre está en esa unidad.
- `units.ref_unit_id/ref_factor` define equivalencias (quintal = 100 × libra; gramo = 0.001 × kg). Se impiden ciclos y cambios de equivalencia en unidades ya usadas.
- Cada presentación (`product_units`) declara su `factor` en unidades base y su precio. Si la unidad tiene equivalencia configurada con la unidad base, **el factor debe coincidir** (validado por trigger). Unidades sin equivalencia global (saco) se definen por producto.
- Ejemplo verificado en pruebas: 10 qq = 1 000 lb; venta de 25 lb → 975 lb = 9.75 qq.
- `inventory_balances` y `product_costs` **solo** se modifican desde el trigger de `inventory_movements`; cualquier escritura directa es rechazada, incluso por el dueño de la tabla.
- Existencia negativa: requiere `business_settings.allow_negative_stock = true` **y** que el movimiento traiga `allow_negative = true` (autorización expresa).

## Costo: promedio ponderado móvil
- Entradas con costo (compra, inicial, ajuste con costo, devolución por anulación de venta):
  `nuevo = (max(existencia,0)·promedio + cantidad·costo) / (max(existencia,0) + cantidad)`.
- Anulación de compra: retira la compra a su costo.
- Salidas (ventas, ajustes de salida): no alteran el promedio y se valoran al promedio vigente.
- Cada línea de venta guarda `unit_cost` y `cost_total` → cambiar costos después **no altera** resultados históricos.

## Ventas, créditos y caja
- `sales` / `sale_items`: fotografía histórica (nombre, unidad, precio, costo). Inmutables; solo admiten la transición de anulación desde la RPC autorizada (`app.allow_document_void`).
- `sale_payments`: dinero realmente recibido (efectivo/tarjeta/transferencia). `credit_amount` = parte al crédito. Restricción: `paid_amount + credit_amount = total`.
- `receivables`: una cuenta por cobrar por venta al crédito. `customer_payments` (abonos) se aplican con `payment_allocations`.
- `customer_account_movements`: libro mayor del cliente (cargo +, abono −) con `balance_before/after`. El saldo solo cambia por este libro. Verificado: 1 000 + 250 = 1 250; abono 400 → 850.
- `cash_movements`: solo **efectivo** físico. Una venta al crédito no entra en caja; un abono en efectivo sí, cuando se recibe.
- Idempotencia: `client_op_id` único por tienda en ventas, compras y abonos.

## Auditoría
- Trigger genérico `private.tg_audit` en tablas maestras: registra usuario, fecha y diferencias (valor anterior/nuevo).
- Operaciones de negocio (RPC de fases siguientes) registran acciones explícitas con motivo.
- `audit_logs` es inmutable. No existe DELETE en ninguna tabla para los roles de la API.

## Tipos numéricos
Dinero `numeric(14,2)`; cantidades `numeric(16,4)`; costos unitarios `numeric(16,6)`. Nunca `float`.
