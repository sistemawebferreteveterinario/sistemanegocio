// Sin ventana de consola en Windows (versión de producción).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    sistema_pos_lib::run()
}
