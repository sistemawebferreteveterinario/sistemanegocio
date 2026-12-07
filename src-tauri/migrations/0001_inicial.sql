-- Base de datos local del programa de escritorio (SQLite).
-- Fase 1: datos del equipo y bitácora de conexión. Las fases siguientes
-- agregan el catálogo descargado y la cola de ventas pendientes de envío.

-- Valores sueltos del equipo (versión, última sincronización, etc.).
CREATE TABLE IF NOT EXISTS ajustes_locales (
  clave       TEXT PRIMARY KEY,
  valor       TEXT NOT NULL,
  actualizado TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

-- Cuándo se perdió y volvió el internet (para revisar cortes).
CREATE TABLE IF NOT EXISTS bitacora_conexion (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  estado  TEXT NOT NULL CHECK (estado IN ('en_linea', 'sin_internet')),
  momento TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS bitacora_conexion_momento ON bitacora_conexion (momento);
