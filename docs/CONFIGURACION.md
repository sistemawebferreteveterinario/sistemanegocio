# Configuración y puesta en marcha

## 1. Variables de entorno (frontend)

Crear `.env.local` (o configurarlas en el hosting):

| Variable | Dónde obtenerla | ¿Secreta? |
|---|---|---|
| `VITE_SUPABASE_URL` | Supabase → Project Settings → API → Project URL | No |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase → Project Settings → API Keys → *publishable* (`sb_publishable_…`) o *anon* | No (pública por diseño; la protege RLS) |

> ❌ Nunca colocar la clave `service_role` / `sb_secret_…` en el frontend ni en GitHub. La app se niega a arrancar si la detecta.

## 2. Aplicar las migraciones

Orden (carpeta `supabase/migrations/`):
1. `20261205052928_core_identity.sql`
2. `20261205053029_catalog_inventory.sql`
3. `20261205053135_commerce.sql`
4. `20261205053213_rls_policies.sql`
5. `20261205053348_rpc_identity.sql`
6. `20261205053357_storage.sql`
7. `20261205062107_catalog_rpc.sql` (Fase 2)
8. `20261205194612_pos_sales.sql` (Fase 3)
9. `20261205203956_customer_credit.sql` (Fase 4)
10. `20261205210543_purchases_cash.sql` (Fase 5)
11. `20261205215740_reports_audit.sql` (Fase 6)
12. `20261205221340_hardening.sql` (auditoría de seguridad: privilegios internos, caja idempotente)
13. `20261206004616_banks.sql` (Bancos: tarjeta y transferencia entran a cuentas bancarias, no a la caja)
14. `20261207012311_reports_unlimited.sql` (Reportes sin límite de periodo; exportación de hasta 5,000 productos)
15. `20261207013935_barcode_unique.sql` (Lector de código de barras: un código no puede repetirse entre productos y presentaciones)
16. `20261207015521_cash_basis_profit.sql` (Ganancia cobrada: el crédito suma a la ganancia conforme el cliente abona)
17. `20261207020202_product_images.sql` (Imágenes de productos: máximo 500 KB por archivo ya comprimido; la ruta debe estar en la carpeta del producto)
18. `20261207023129_edit_sale.sql` (Editar ventas: la original queda «Editada» y la corregida recibe un número nuevo; permisos `sales.edit` y `sales.edit_date`; ventana de 30 días)
19. `20261207023627_pin_profiles.sql` (Multiusuario: código de 4 dígitos por usuario, equipos autorizados, bloqueo por intentos, cierre por inactividad de 15 minutos)
20. `20261207050014_offline_devices.sql` (Programa de escritorio: caja y serie de factura por equipo, descarga de datos para trabajar sin internet)
21. `20261207053516_offline_sales.sql` (Ventas sin internet: envío seguro y sin duplicados, registro de diferencias para revisar, existencias negativas solo por ventas sin internet)
22. `20261207060859_offline_cash_payments.sql` (Caja y abonos sin internet: abrir y cerrar caja, ingresos/egresos y abonos con recibo de la serie del equipo; envío en orden con sync_offline_op)
23. `20261207162350_offline_review.sql` (Revisión de lo hecho sin internet: permiso `offline.review`, lista con motivo y monto, marcar como revisado con nota obligatoria y bitácora)
24. `20261207164712_keepalive.sql` (Latido para que el plan gratuito de Supabase no pause el proyecto por inactividad)
25. `20261207170013_ticket_unit_symbol.sql` (Unidad de medida abreviada en cada línea del ticket: lb, saco, gal, L, kg)
26. `20261207172047_walk_in_customer.sql` (Cliente ocasional: nombre en el ticket sin registrar cliente; solo ventas de contado)
27. `20261207192910_inventory_summary.sql` (Totales del inventario: unidades, valor a precio de venta y costo total; el costo solo con permiso «ver costos»)
28. `20261207203827_dashboard_cash_credit.sql` (Panel: contado y crédito por separado; lo cobrado suma contado + abonos)
29. `20261207233210_report_day_paid.sql` (Reporte «Por día»: Contado incluye lo pagado al vender en ventas mixtas; se agregan Abonos y Cobrado por día)
30. `20261208003602_day_payments.sql` (Panel por día con contado, abonos, cobrado y crédito por separado; lista de abonos en Reportes; abonos del periodo en Ventas)
31. `20261208023917_correct_payment.sql` (Corregir abono: anula el original y registra el corregido con la misma fecha y facturas, en un solo paso)
32. `20261208032911_scan_link.sql` (Teléfono como lector de la computadora: canal privado en vivo solo para usuarios activos del mismo negocio)

Opción A — Supabase CLI:
```bash
npx supabase login
npx supabase link --project-ref <project-ref>
npx supabase db push
```
Opción B — SQL Editor del Dashboard: pegar y ejecutar cada archivo en orden.

Antes de aplicarlas, se pueden probar localmente: `npm run test:db`.

## 3. Desplegar las Edge Functions

```bash
npx supabase functions deploy admin-users
npx supabase functions deploy pin-auth --no-verify-jwt
npx supabase functions deploy product-lookup
```
- `admin-users`: crear usuarios (con correo, o solo con código) y cambiar contraseñas. Exige sesión y el permiso `users.manage`.
- `pin-auth`: panel de perfiles e ingreso con código. Va **sin** verificación de JWT (`verify_jwt = false` en `supabase/config.toml`) porque se usa antes de iniciar sesión; en su lugar exige el token del equipo autorizado (en la base solo se guarda su hash SHA-256) y el código, con bloqueo tras 5, 10 y 15 intentos fallidos. Autorizar un equipo sí exige la sesión de un administrador.
- `product-lookup`: al registrar un producto nuevo, busca su código de barras en bases públicas y gratuitas (Open Food Facts, Open Pet Food Facts, Open Products Facts y Open Beauty Facts) y propone nombre, marca, descripción y foto. Exige sesión y el permiso `products.manage`; solo envía el código de barras. No necesita claves.

`SUPABASE_URL` y `SUPABASE_SERVICE_ROLE_KEY` las inyecta Supabase automáticamente. Opcional: restringir CORS a su dominio:
```bash
npx supabase secrets set ALLOWED_ORIGINS=https://pos.sudominio.com
```

## 4. Configurar Supabase Auth (Dashboard → Authentication)
- **Sign In / Providers → Email:** desactivar *Allow new users to sign up* (los usuarios los crea el administrador). Aunque alguien se registrara, no vería datos: no tiene membresía.
- **URL Configuration:** *Site URL* = URL pública de la app; agregar `https://<su-dominio>/restablecer-contrasena` (y `http://localhost:5173/restablecer-contrasena` para desarrollo) en *Redirect URLs*.
- **Email Templates → Reset Password** (recomendado, funciona aunque el correo se abra en otro dispositivo):
  ```html
  <a href="{{ .SiteURL }}/restablecer-contrasena?token_hash={{ .TokenHash }}&type=recovery">Restablecer contraseña</a>
  ```
- **Leaked password protection** (Attack Protection / Password security): activarla para rechazar contraseñas que aparecen en filtraciones públicas (HaveIBeenPwned).
- **Password strength:** mínimo 10 caracteres, con minúsculas, mayúsculas y dígitos (coincide con la política del frontend).
- **SMTP:** configurar un proveedor propio para producción (el SMTP de prueba de Supabase tiene límites bajos).

## 5. Crear el primer establecimiento y administrador
1. Dashboard → Authentication → Users → *Add user* (correo + contraseña, marcar *Auto confirm*).
2. SQL Editor (se ejecuta con privilegios de servicio; la función no es accesible desde la API pública):
   ```sql
   select public.provision_store(
     'Nombre comercial del negocio',
     (select id from auth.users where email = 'admin@sudominio.com'),
     'Nombre del administrador'
   );
   ```
   Crea: tienda, configuración, roles Administrador/Vendedor, unidades (unidad, libra, media libra, quintal = 100 lb, saco, kg, g, L, ml, galón), categorías iniciales y "Caja principal".
3. Ingresar a la app con ese usuario. Los demás usuarios se crean desde **Usuarios**.
4. En ese primer ingreso el sistema le pide crear su código de 4 números y activar el equipo. Desde entonces, en ese equipo se muestra el panel de perfiles: cada persona toca su nombre y escribe su código.

## 6. Regenerar tipos tras aplicar migraciones
```bash
npx supabase gen types typescript --project-id <project-ref> > src/types/database.ts
```
(Equivalente local sin conexión: `npm run gen:types:local`.)

## Mantener activo el plan gratuito de Supabase

Supabase pausa los proyectos gratuitos tras 7 días sin actividad. La acción **«Mantener Supabase activo»** (`.github/workflows/supabase-keepalive.yml`) llama a `public.keepalive()` lunes, miércoles y viernes: hace una consulta y una escritura real en la base (como mucho una vez cada 10 minutos) y no devuelve datos del negocio. Usa la clave publicable, nunca la `service_role`.

- Para probarla: Actions → «Mantener Supabase activo» → **Run workflow**.
- GitHub desactiva las acciones programadas de repositorios sin cambios durante 60 días; la acción se vuelve a habilitar sola en cada ejecución. Si aun así GitHub la desactiva, avisa por correo: actívela con **Enable workflow**.
- Si falla (correo de GitHub), revise en supabase.com que el proyecto no esté pausado y, si lo está, use **Restore project**.

## Despliegue en GitHub Pages

- El workflow `.github/workflows/deploy-pages.yml` compila y publica en cada push a `main`.
- En GitHub → **Settings → Pages → Build and deployment → Source** debe estar seleccionado **GitHub Actions**.
- URL resultante: `https://<usuario>.github.io/<repo>/`. La ruta base se toma del nombre del repositorio (`BASE_PATH`).
- `404.html` es una copia de `index.html` para que las rutas internas (`/ingresar`, `/usuarios`…) funcionen al recargar.
- En Supabase → **Authentication → URL Configuration**: *Site URL* = la URL de Pages y agregar `https://<usuario>.github.io/<repo>/**` en *Redirect URLs*.

## Medidas de seguridad activas (auditoría)
- **Base de datos:** RLS en todas las tablas, limitada por permiso y por establecimiento; sin privilegios para `anon`; las funciones internas (`private.*`) no son invocables por anónimos; documentos (ventas, compras, abonos, cierres, bitácora) inmutables desde la API.
- **Doble clic / reintentos:** ventas, abonos, compras, ajustes de inventario, productos y movimientos de caja llevan un `client_op_id`; el servidor devuelve la operación ya registrada si llega dos veces. En el navegador, `useSafeMutation` descarta un segundo envío mientras el primero está en curso.
- **Concurrencia:** bloqueos de fila (`FOR UPDATE`) en caja, saldos de clientes, anulaciones y existencias; índices únicos impiden dos cajas abiertas por usuario o por caja física.
- **Navegador:** Content-Security-Policy (solo el propio sitio y el proyecto de Supabase), `referrer` restringido, sin `innerHTML`, y la app rechaza arrancar si detecta una clave secreta o `service_role`.

## Bancos

- Lo cobrado con **tarjeta o transferencia** (ventas y abonos) entra a una cuenta bancaria; solo el efectivo entra a la caja.
- **Antes de cobrar con tarjeta o transferencia** registre al menos una cuenta en «Bancos». Sin cuenta, el sistema no permite esos cobros.
- Con varias cuentas, defina en «Bancos» la cuenta habitual de cada medio; el cajero puede cambiarla al cobrar.
- Anular una venta o un abono revierte automáticamente lo que entró al banco.
- «Caja → Depositar al banco» saca efectivo de la caja y lo suma a la cuenta en una sola operación.
- Permisos: `banks.view` (ver saldos y movimientos) y `banks.manage` (cuentas y movimientos manuales). El administrador los tiene; asígnelos a otros roles en «Usuarios y roles».
