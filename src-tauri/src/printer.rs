//! Impresión directa a la impresora de tickets (ESC/POS), sin el cuadro de Windows.
//!
//! La interfaz arma los bytes del ticket (texto, cortes, logo y apertura de la
//! gaveta) y aquí solo se envían, tal cual («RAW»), a una impresora instalada en
//! Windows. No se lee ni se escribe ningún archivo, y solo se acepta una
//! impresora que exista en la lista de Windows.
use serde::Serialize;

/// Tope de un trabajo de impresión: un ticket largo con logo ocupa unos pocos KB.
const MAX_BYTES: usize = 512 * 1024;

#[derive(Serialize)]
pub struct PrinterInfo {
    pub name: String,
    pub is_default: bool,
}

/// Impresoras instaladas en esta computadora (locales y compartidas en red).
#[tauri::command]
pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
    imp::list_printers()
}

/// Envía los bytes ESC/POS a la impresora indicada.
#[tauri::command]
pub fn print_raw(printer: String, data: Vec<u8>, job: String) -> Result<(), String> {
    if data.is_empty() {
        return Err("No hay nada que imprimir.".into());
    }
    if data.len() > MAX_BYTES {
        return Err("El documento es demasiado grande para la impresora de tickets.".into());
    }
    let printer = printer.trim().to_string();
    if !imp::list_printers()?.iter().any(|p| p.name == printer) {
        return Err(format!("No se encontró la impresora «{printer}» en esta computadora."));
    }
    // Nombre del trabajo que se ve en la cola de Windows: corto y sin caracteres de control.
    let job: String = job.chars().filter(|c| !c.is_control()).take(60).collect();
    let job = if job.trim().is_empty() { "Ticket".to_string() } else { job };
    imp::print_raw(&printer, &data, &job)
}

#[cfg(windows)]
mod imp {
    use super::PrinterInfo;
    use std::ptr::{null, null_mut};
    use windows_sys::Win32::Foundation::GetLastError;
    use windows_sys::Win32::Graphics::Printing::{
        ClosePrinter, EndDocPrinter, EndPagePrinter, EnumPrintersW, GetDefaultPrinterW, OpenPrinterW,
        StartDocPrinterW, StartPagePrinter, WritePrinter, DOC_INFO_1W, PRINTER_ENUM_CONNECTIONS,
        PRINTER_ENUM_LOCAL, PRINTER_HANDLE, PRINTER_INFO_4W,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    unsafe fn from_wide(p: *const u16) -> String {
        if p.is_null() {
            return String::new();
        }
        let mut len = 0;
        while *p.add(len) != 0 {
            len += 1;
        }
        String::from_utf16_lossy(std::slice::from_raw_parts(p, len))
    }

    fn default_printer() -> Option<String> {
        unsafe {
            let mut needed: u32 = 0;
            GetDefaultPrinterW(null_mut(), &mut needed);
            if needed == 0 {
                return None;
            }
            let mut buf = vec![0u16; needed as usize];
            if GetDefaultPrinterW(buf.as_mut_ptr(), &mut needed) == 0 {
                return None;
            }
            Some(from_wide(buf.as_ptr()))
        }
    }

    pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
        let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
        unsafe {
            let mut needed: u32 = 0;
            let mut count: u32 = 0;
            EnumPrintersW(flags, null(), 4, null_mut(), 0, &mut needed, &mut count);
            if needed == 0 {
                return Ok(Vec::new());
            }
            // Búfer alineado para las estructuras PRINTER_INFO_4W.
            let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
            if EnumPrintersW(flags, null(), 4, buf.as_mut_ptr() as *mut u8, needed, &mut needed, &mut count) == 0 {
                return Err(format!("Windows no entregó la lista de impresoras (código {}).", GetLastError()));
            }
            let def = default_printer();
            let items = std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_4W, count as usize);
            let mut out: Vec<PrinterInfo> = items
                .iter()
                .map(|i| from_wide(i.pPrinterName))
                .filter(|n| !n.is_empty())
                .map(|name| PrinterInfo { is_default: def.as_deref() == Some(name.as_str()), name })
                .collect();
            out.sort_by(|a, b| b.is_default.cmp(&a.is_default).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
            Ok(out)
        }
    }

    struct Handle(PRINTER_HANDLE);
    impl Drop for Handle {
        fn drop(&mut self) {
            unsafe {
                ClosePrinter(self.0);
            }
        }
    }

    pub fn print_raw(printer: &str, data: &[u8], job: &str) -> Result<(), String> {
        let name = wide(printer);
        let mut doc_name = wide(job);
        let mut datatype = wide("RAW");
        unsafe {
            let mut h = PRINTER_HANDLE::default();
            if OpenPrinterW(name.as_ptr(), &mut h, null()) == 0 {
                return Err(format!("No se pudo abrir la impresora (código {}).", GetLastError()));
            }
            let h = Handle(h);
            let info = DOC_INFO_1W { pDocName: doc_name.as_mut_ptr(), pOutputFile: null_mut(), pDatatype: datatype.as_mut_ptr() };
            if StartDocPrinterW(h.0, 1, &info) == 0 {
                return Err(format!("La impresora no aceptó el trabajo (código {}).", GetLastError()));
            }
            let mut result = Ok(());
            if StartPagePrinter(h.0) == 0 {
                result = Err(format!("La impresora no aceptó la página (código {}).", GetLastError()));
            } else {
                let mut written: u32 = 0;
                let ok = WritePrinter(h.0, data.as_ptr() as *const _, data.len() as u32, &mut written);
                if ok == 0 || written as usize != data.len() {
                    result = Err(format!("No se pudo enviar el ticket a la impresora (código {}).", GetLastError()));
                }
                EndPagePrinter(h.0);
            }
            EndDocPrinter(h.0);
            result
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::PrinterInfo;

    pub fn list_printers() -> Result<Vec<PrinterInfo>, String> {
        Err("La impresión directa solo está disponible en Windows.".into())
    }

    pub fn print_raw(_printer: &str, _data: &[u8], _job: &str) -> Result<(), String> {
        Err("La impresión directa solo está disponible en Windows.".into())
    }
}
