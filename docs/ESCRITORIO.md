# Programa de escritorio (Windows)

Es la misma aplicación que la versión web, instalada como programa en la computadora.
Usa la misma nube (Supabase): los datos, usuarios y permisos son los mismos.

## Fases

| Fase | Qué agrega | Estado |
|---|---|---|
| 1 | Programa instalable, base de datos local (SQLite), aviso «Sin internet», «Guardar como» para reportes, tickets en su propia ventana | Lista |
| 2 | Caja y serie de factura por equipo; descarga de productos, precios, existencias, clientes, saldos, usuarios y configuración | Lista |
| 3 | Vender sin internet (serie de factura por caja) | Pendiente |
| 4 | Envío automático de lo pendiente al volver el internet | Pendiente |
| 5 | Caja y abonos sin internet | Pendiente |
| 6 | Entrar con código sin internet | Pendiente |
| 7 | Revisión de diferencias (existencias, crédito) | Pendiente |

> Mientras no estén las fases 3 a 6, el programa **necesita internet para trabajar**, igual que la versión web. Sin conexión muestra el aviso «Sin internet».

## Obtener el instalador

1. GitHub → **Actions** → «Programa de escritorio (Windows)» → **Run workflow**.
2. Al terminar (unos 15 minutos), abra la ejecución y descargue **SistemaPOS-Windows** (archivo .zip).
3. Dentro están:
   - `Sistema POS_X.Y.Z_x64-setup.exe` — instalador recomendado (no pide permisos de administrador).
   - `Sistema POS_X.Y.Z_x64_es-ES.msi` — para instalar en varias computadoras con herramientas de TI.

Para publicar una versión: cree la etiqueta `vX.Y.Z` (igual a la versión de `package.json`). Se genera un borrador en **Releases** con los dos instaladores.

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
