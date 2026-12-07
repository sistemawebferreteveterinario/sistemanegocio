# Programa de escritorio (Windows)

Es la misma aplicación que la versión web, instalada como programa en la computadora.
Usa la misma nube (Supabase): los datos, usuarios y permisos son los mismos.

## Fases

| Fase | Qué agrega | Estado |
|---|---|---|
| 1 | Programa instalable, base de datos local (SQLite), aviso «Sin internet», «Guardar como» para reportes, tickets en su propia ventana | Lista |
| 2 | Caja y serie de factura por equipo; descarga de productos, precios, existencias, clientes, saldos, usuarios y configuración | Lista |
| 3 | Vender sin internet (serie de factura por caja), ticket impreso | Lista |
| 4 | Envío automático de lo pendiente al volver el internet | Lista |
| 5 | Abrir y cerrar caja, ingresos/egresos y abonos sin internet | Lista |
| 6 | Entrar y cambiar de usuario con código sin internet | Lista |
| 7 | Revisión de lo que llegó «Revisar» o «Rechazado» | Lista |

> Hoy, sin internet se puede **vender** (contado, tarjeta, transferencia y crédito), **abrir y cerrar caja**, registrar **ingresos y egresos** y **cobrar abonos**. También se puede **cambiar de usuario y entrar con el código** (quien ya entró antes con internet en esa computadora). Todavía se necesita internet para registrar o modificar clientes, anular, ver el historial de cajas y el estado de cuenta, y para entrar con correo y contraseña.

## Obtener el instalador

- **En el sistema:** Configuración → **Programa de escritorio (Windows)** → **Descargar para Windows**. Muestra versión, tamaño, fecha y huella SHA-256.
- Se genera solo con cada cambio en `main` (unos 15 minutos) y el día 1 de cada mes; al terminar, «Desplegar en GitHub Pages» lo publica junto al sistema web en `descargas/SistemaPOS-setup.exe`.
- El archivo está en la misma dirección pública del sistema web: quien tenga el enlace puede descargarlo. No contiene claves secretas (solo la URL y la clave publicable, igual que la web) y sin un usuario autorizado no da acceso a nada.
- Manual: GitHub → **Actions** → «Programa de escritorio (Windows)» → **Run workflow**; al terminar, también se puede bajar **SistemaPOS-Windows** (.zip con el `.exe` y el `.msi`) desde esa ejecución.
- Para publicar una versión: cree la etiqueta `vX.Y.Z` (igual a la versión de `package.json`). Se genera un borrador en **Releases** con los dos instaladores.

## Instalar

- Windows 10 u 11 de 64 bits.
- Ejecute el `.exe`. Windows puede mostrar «Windows protegió su PC» porque el programa aún no tiene firma digital: **Más información → Ejecutar de todas formas**.
- Si la computadora no tiene WebView2 (casi todas lo traen), el instalador lo descarga: la primera instalación necesita internet.

## Dónde guarda los datos

- Base local: `%APPDATA%\com.techworldstudio.sistemapos\pos-local.db` (SQLite).
- Guarda: versión del programa, último inicio, la bitácora de conexión y la **copia de la tienda** (tabla `datos_descargados`): productos, presentaciones y precios, existencias, clientes con su saldo, cuentas por cobrar, usuarios con sus permisos, cajas, bancos y configuración.
- No contiene costos, contraseñas, códigos de 4 dígitos ni claves secretas. Sí contiene nombres y teléfonos de clientes: proteja la computadora con la contraseña de Windows.
- Si un administrador **retira** el equipo, la copia se borra en cuanto el programa vuelve a tener internet.

## Datos sin internet (Fase 2)

1. Active el equipo: un administrador entra con su correo y contraseña en esa computadora y acepta «Activar este equipo».
2. En **Usuarios → Equipos autorizados → Configurar**, asigne a cada computadora su **caja** y su **serie** (F1, F2, F3…). La serie no puede ser la misma de las ventas en línea y, una vez que tenga facturas, no se cambia.
3. El programa descarga los datos al entrar, cada 5 minutos y al volver el internet. Para verlos: clic en «En línea» / «Sin internet» arriba a la derecha, o vaya a `/equipo` («Datos sin internet»). Ahí está el botón **Actualizar ahora**.
4. Solo descarga una persona con sesión activa en esa tienda desde un equipo autorizado; el servidor lo valida con el token del equipo.

## Vender sin internet (Fases 3 y 4)

Requisitos: el equipo tiene **serie** (Fase 2), los datos se descargaron al menos una vez y la vendedora tiene su caja abierta (con o sin internet, ver Fase 5).

1. Si se va el internet, el punto de venta muestra «Vendiendo sin internet · serie F1». Se busca, se escanea y se cobra igual que siempre, con los precios y existencias de la última descarga.
2. Cada venta recibe el siguiente número de la serie del equipo (F1-000001, F1-000002…). Con 3 computadoras (F1, F2, F3) nunca se repite un número. El ticket se imprime en el momento.
3. La venta queda guardada en la computadora (tabla `operaciones_pendientes`). Arriba se ve «Sin internet · N por enviar».
4. Al volver el internet se envían solas, en orden (también cada minuto y con **Enviar ahora** en `/equipo`). La nube guarda la venta tal como ocurrió: vendedora, hora, precio cobrado y caja abierta. Enviar dos veces la misma venta no la duplica.
5. Lo que no cuadre **no se pierde**: queda registrado y marcado «Revisar» con el motivo, por ejemplo precio distinto al actual, existencia que quedó negativa, crédito por encima del límite, cliente o producto desactivado, o factura renumerada. Si un dato es inválido, la venta queda «Rechazada» con el error y guardada en la nube (tabla `offline_ops`) para el administrador.
6. Las existencias pueden quedar negativas **solo** por ventas sin internet; se corrigen con un ajuste de inventario.

En `/equipo` («Datos sin internet») está la lista de ventas hechas sin internet con su estado (Por enviar, Enviada, Revisar, Rechazada) y el ticket de cada una.

## Caja y abonos sin internet (Fase 5)

- **Abrir caja**: igual que siempre. No deja abrir una caja que otra persona tiene abierta (según la última descarga y lo hecho en esta computadora).
- **Efectivo esperado**: se calcula en la computadora con la última cifra vista con internet más lo hecho aquí (ventas, abonos, ingresos, egresos). Si la caja nunca se vio con internet en esta computadora, se avisa que la cifra es parcial y la diferencia la calcula la nube.
- **Ingresos y egresos**: desde **Caja**, como siempre. No deja sacar más efectivo del que hay.
- **Abonos**: desde **Créditos y abonos** o la ficha del cliente. Se aplican a las facturas que vencen antes (sin internet no se eligen facturas). El recibo lleva el número de la serie del equipo: **F1-R000001**, y se imprime en el momento. En la nube queda con su número normal (R-000123) y el del equipo entre paréntesis.
- **Cerrar caja**: se cuenta el efectivo y se ve la diferencia calculada. Al volver el internet, la nube calcula el esperado definitivo; si no coincide con el de la computadora, el cierre queda marcado «Revisar».
- Todo se envía **en orden** (la apertura antes que sus ventas, el cierre al final). Lo que no cuadre queda para revisión con su motivo, por ejemplo:
  - la persona ya tenía otra caja abierta: se usa esa;
  - la caja estaba abierta por otra persona: no se abre dos veces;
  - el cliente ya debía menos (abonó en otra caja): se abona lo que debía y el **excedente en efectivo** entra a la caja como ingreso, para que cuadre y el administrador lo devuelva o lo aplique;
  - un egreso mayor que el efectivo;
  - un cierre de una caja ya cerrada.
- Un abono en efectivo sin ninguna caja abierta en la nube no se puede registrar: queda **Rechazado** y guardado (tabla `offline_ops`) para registrarlo a mano.

## Entrar sin internet (Fase 6)

- Cuando alguien entra **con internet** con su código en un equipo, la computadora guarda un **verificador** del código (PBKDF2-SHA256 con sal aleatoria, 310 000 vueltas). El código nunca se guarda.
- Si se va el internet, el panel de usuarios muestra el aviso «Sin internet» y solo a quienes ya entraron antes en **esa** computadora. Cada uno entra con su mismo código; arriba a la derecha se lee «Entró sin internet».
- **Cambiar usuario** funciona igual que siempre, con o sin internet. El cierre por inactividad también.
- Límites:
  - vence a los **30 días** sin entrar con internet en esa computadora;
  - **5 errores** seguidos bloquean 5 minutos; **10** borran el verificador (esa persona deberá entrar con internet);
  - si en la nube el usuario se desactiva, se bloquea o se queda sin código, se borra su verificador la próxima vez que el panel carga con internet;
  - si un administrador cambia el código, el anterior sigue sirviendo **sin internet** en esa computadora hasta que la persona entre con internet con el nuevo (o se desactive el usuario).
- **Al volver el internet**, la sesión pasa sola a una sesión normal con el mismo código (que solo estuvo en memoria) y se envía lo pendiente. Si el programa se reinició mientras tanto, o el código ya no es válido / el usuario fue desactivado, se cierra la sesión y la persona vuelve a entrar con su código.
- La sesión sin internet **no tiene acceso a la nube**. Lo que se hizo lleva el usuario que lo hizo, y la nube vuelve a revisar permisos, caja y saldos al recibirlo (lo que no cuadre queda «Revisar» o «Rechazado»).
- Importante: un código de 4 números protege contra el uso casual, no contra alguien con acceso al disco de la computadora y conocimientos técnicos (podría probar las 10 000 combinaciones contra el verificador). Use cuentas de Windows con contraseña y no deje el equipo sin vigilancia. Para quitar el acceso sin internet de una computadora: retire el equipo en **Usuarios → Equipos autorizados**; la próxima vez que esa computadora muestre el panel con internet, borra todos los verificadores.

## Revisión de lo hecho sin internet (Fase 7)

- Menú **Administración → Revisión sin internet**, con un contador amarillo de lo que falta revisar.
- Cada operación muestra: qué fue (venta, abono, apertura/cierre, ingreso/egreso), el número del equipo, cuándo, quién, en qué equipo y caja, el cliente y el monto; el **motivo** en lenguaje sencillo; si fue **Rechazada**, «Qué hacer»; y enlaces a la venta, el recibo, la caja o el cliente.
- **Marcar como revisada** pide una nota (3 a 500 caracteres) y queda en la bitácora con quién y cuándo. **No cambia la operación**: si hay que corregir algo (anular, ajustar existencia, registrar el abono a mano), se hace antes en su pantalla, que deja su propio rastro. Marcar dos veces no cambia la primera nota.
- Pestañas: **Por revisar**, **Revisadas** y **Todo lo recibido** (también lo que se aplicó sin problemas); filtro por tipo.
- Permisos: ver la lista con «Revisar lo hecho sin internet» (`offline.review`) o «Bitácora»; marcar solo con `offline.review`. Lo tienen el Administrador y la plantilla Supervisor; se puede dar a otros en **Usuarios** (Ventas e historial).
- Necesita internet.

## Impresora de tickets (impresión directa)

En **Este equipo → Impresora de tickets** se elige la impresora térmica instalada en
Windows, el papel (58 mm / 80 mm) y si se imprime el logo, los acentos y si se abre la
gaveta. La configuración es de cada computadora. Con impresora elegida, el ticket se
envía directo (ESC/POS, sin el cuadro de Windows); si falla, se avisa y el ticket se
abre para imprimir con el cuadro de Windows como antes.

- Logo: el de Configuración → Datos del negocio (con «Imprimir el logo» activado). Se
  convierte a blanco y negro y se guarda en la computadora para imprimirlo sin internet.
- Gaveta: pulso al cobrar con efectivo (solo si está conectada a la impresora).
- «Imprimir prueba» muestra el ancho exacto, los acentos y el logo. Si salen símbolos
  raros en lugar de á/ñ, desactive «Acentos y ñ».
- Código: `src/desktop/escpos.ts` (comandos), `ticketEscpos.ts` (ticket), `directPrint.ts`
  y `src-tauri/src/printer.rs` (envío RAW con la cola de impresión de Windows).

## App de Android (APK)

Es el mismo programa compilado para Android 7 o más nuevo (`.github/workflows/android.yml`).
Hace lo mismo que el de Windows, con y sin internet (vender, caja, abonos, consultar), con
estas diferencias:

- No hay cuadro de impresión: tickets, recibos y cierres se **muestran** dentro de la app
  (botón «Ver …» y «Volver»). La impresión por Bluetooth es una fase aparte.
- No usa la impresora de tickets de Windows ni la impresión automática.
- Se descarga en Configuración → App para Android (se instala directo, sin Play Store).

**Firma (obligatoria para publicar):** secretos del repositorio en GitHub →
Settings → Secrets and variables → Actions:

| Secreto | Contenido |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | La llave `sistemapos-release.jks` en base64 |
| `ANDROID_KEYSTORE_PASSWORD` | La contraseña de la llave (alias `sistemapos`) |

Sin ellos el APK se compila pero no se publica. Huella SHA-256 del certificado de firma:
`5D:D9:F4:BA:57:44:09:A6:14:25:BA:A2:9A:EA:D4:47:E5:FB:D4:C8:37:B4:12:22:1E:04:64:99:45:6E:48:8C`. Guarde la llave y su contraseña fuera
de GitHub: si se pierde, los teléfonos no aceptan la actualización y hay que desinstalar
(se pierde lo guardado en el teléfono que no se haya enviado).

## Actualizaciones automáticas

Cada compilación tiene su propio número de versión (`1.0.N`, N = número de la compilación).

- **Windows:** al abrir (y cada 6 horas) el programa revisa `descargas/latest.json`. Si hay una
  versión nueva aparece un aviso amarillo «Actualizar ahora»: baja el instalador **firmado**, lo
  instala y reinicia el programa. Lo guardado en la computadora no se pierde.
  Necesita los secretos `TAURI_SIGNING_PRIVATE_KEY` (contenido de `sistemapos-updater.key`) y
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Sin ellos el instalador se publica igual, pero sin
  actualización automática. La llave pública está en `tauri.conf.json` (plugins → updater).
- **Android:** la app compara su versión con `descargas/android.json` y muestra «Descargar»;
  Android pide confirmar «Instalar» (se instala encima, sin perder datos).
- La primera vez hay que instalar a mano la versión que ya trae el aviso.

## Seguridad

- El programa solo incluye la URL del proyecto y la clave **publicable**, igual que la web. Nunca la `service_role`.
- Permisos mínimos del programa (`src-tauri/capabilities/default.json`): base local, ventanas de impresión y guardar el archivo **que el usuario elige** en «Guardar como». No puede leer otros archivos de la computadora.
- La política de contenido (CSP) es la misma de la web, más el canal interno del programa (`ipc:`).
- Si configuró `ALLOWED_ORIGINS` en las Edge Functions, agregue el origen del programa: `http://tauri.localhost` (Windows). Si no lo configuró, no hace falta nada.

## Desarrollo

```bash
npm run desktop:dev     # abre el programa con recarga en vivo
npm run desktop:build   # compila el instalador del sistema operativo actual
```
En Linux se necesitan: `libwebkit2gtk-4.1-dev librsvg2-dev libayatana-appindicator3-dev libxdo-dev libssl-dev`.
