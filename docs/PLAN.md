# Plan de implementación

## Diagnóstico inicial (Fase 1)
- Repositorio `sistemanegocio`: vacío (solo README). No había código que conservar.
- Proyecto Supabase `sistemanegocio` (PostgreSQL 17): sin tablas ni migraciones en `public`.
- Decisión: construir desde cero con Vite + React + TS estricto + Tailwind, y diseñar el **esquema completo** en la Fase 1 para que los módulos posteriores se apoyen en reglas de integridad ya probadas.

## Fases

| Fase | Entregables | Criterio de terminado |
|---|---|---|
| **1. Fundamentos** | Esquema completo (30 tablas), RLS, permisos, auditoría, kardex y libro de clientes con triggers, aprovisionamiento, auth (login, recuperación, rutas protegidas, inactividad), layout, usuarios/roles, perfil, panel | Pruebas SQL (121) + unitarias (23) + build/lint/tipos en verde |
| **2. Catálogo e inventario** ✅ | RPC `create_product` (alta atómica con presentaciones y existencia inicial, idempotente), `adjust_inventory` (entrada/salida/conteo físico, idempotente), `get_inventory_movements` (kardex; costos solo con `products.view_cost`), vista `v_product_list`; pantallas de productos, ficha, presentaciones y precios con historial, categorías, unidades y equivalencias, inventario y kardex, imágenes en Storage | Pruebas SQL (181) + unitarias (36) + build/lint/tipos en verde; verificado en Supabase con transacción revertida |
| **3. POS y ventas** ✅ | RPC `create_sale` transaccional e idempotente (`client_op_id`; precios y costos tomados de la BD), descuentos con permisos y tope, contado/tarjeta/transferencia/crédito/mixto con límite de crédito, `void_sale` (revierte inventario, caja y crédito), apertura/cierre de caja con arqueo, `get_sale_costs`; costos de ventas ocultos por permisos de columna; pantallas POS (búsqueda, lector de código, carrito por presentación, F2/F4), cobro, ventas, detalle, anulación y ticket imprimible por navegador (58/80 mm/carta) | Pruebas SQL (247) + unitarias (44) + build/lint/tipos en verde; verificado en Supabase con transacción revertida |
| **4. Clientes y créditos** ✅ | Vista `v_customer_list` (saldo, facturas pendientes, mora), RPC `register_customer_payment` (abono idempotente, aplicación automática a las facturas que vencen primero o manual, efectivo a caja), `void_customer_payment` (revierte facturas, saldo y efectivo); límites y bloqueo de crédito solo con `credit.manage`; pantallas de clientes, ficha con facturas pendientes, abonos y estado de cuenta, cartera y mora, recibo de abono y estado de cuenta imprimibles | Pruebas SQL (298) + unitarias (50) + build/lint/tipos en verde; verificado en Supabase con transacción revertida |
| **5. Compras, proveedores y caja** | RPC `create_purchase` (costo promedio, pago opcional desde caja) ✅, anulación de compras, apertura/cierre de caja, ingresos/egresos, efectivo esperado vs. contado | Pruebas de costo promedio y cierre de caja |
| **6. Reportes, auditoría y configuración** | Reportes con filtros (ventas vs. dinero recibido, crédito, abonos, costo, ganancia), exportación Excel (CSV) e impresión, visor de auditoría, configuración del negocio y logo | Cifras cuadradas contra datos de prueba ✅ |
| **7. Impresión y despliegue** | ESC/POS (WebUSB/servicio local según modelo), pruebas E2E Playwright, ajustes responsive, guía de despliegue | Prueba con la impresora física del cliente |

## Pendientes que requieren al cliente
- Impresora: **AON Business PR-200** (térmica 80 mm, USB, 24 V; puerto de gaveta por confirmar). Falta confirmar el sistema operativo del equipo de caja y si hay gaveta de dinero (Fase 7).
- ~~Correo del primer administrador~~ (aprovisionado: tienda «Mi Negocio»).
- Nombre real del negocio (hoy «Mi Negocio»).
- Confirmar equivalencias propias del negocio (p. ej. quintal = 100 lb; peso de cada saco por producto).
