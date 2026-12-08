//! Programa de escritorio del Sistema POS (Windows) y app de Android.
//!
//! La interfaz es la misma aplicación web (React). Aquí solo se agrega lo que
//! necesita una computadora de caja:
//!  * Base de datos local SQLite (`pos-local.db`) para trabajar sin internet.
//!  * Una sola ventana abierta a la vez (evita dos cajas en el mismo equipo).
//!  * Recordar el tamaño y la posición de la ventana.
//!  * Guardar reportes con el cuadro «Guardar como» de Windows.
//!  * Tickets y recibos en su propia ventana para imprimir.
//!  * Impresión directa a la impresora de tickets (ESC/POS), sin el cuadro de Windows.
//!  * En Android: la cámara como lector de códigos QR y de barras.
//!
//! No contiene claves secretas: solo la URL pública del proyecto y la clave
//! publicable, igual que la versión web.
mod printer;

#[cfg(desktop)]
use tauri::Manager;
use tauri_plugin_sql::{Migration, MigrationKind};

fn migrations() -> Vec<Migration> {
    vec![Migration {
        version: 1,
        description: "estructura_inicial",
        kind: MigrationKind::Up,
        sql: include_str!("../migrations/0001_inicial.sql"),
    }, Migration {
        version: 2,
        description: "datos_descargados",
        kind: MigrationKind::Up,
        sql: include_str!("../migrations/0002_datos_descargados.sql"),
    }, Migration {
        version: 3,
        description: "ventas_sin_internet",
        kind: MigrationKind::Up,
        sql: include_str!("../migrations/0003_ventas_sin_internet.sql"),
    }]
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    // Solo en computadoras: una sola ventana del programa y recordar su tamaño.
    #[cfg(desktop)]
    let builder = builder
        // Si el programa ya está abierto, se trae al frente en lugar de abrir otro.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_window_state::Builder::default().build())
        // Actualización automática: baja e instala la versión nueva firmada y reinicia.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init());
    // Solo en teléfonos: la cámara como lector de códigos.
    #[cfg(mobile)]
    let builder = builder.plugin(tauri_plugin_barcode_scanner::init());
    builder
        // «Guardar como…» para exportar reportes (Excel, PDF, CSV).
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(
            tauri_plugin_sql::Builder::default()
                .add_migrations("sqlite:pos-local.db", migrations())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![printer::list_printers, printer::print_raw])
        .run(tauri::generate_context!())
        .expect("no se pudo iniciar el Sistema POS");
}
