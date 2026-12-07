-- Fases 3 y 4: ventas hechas sin internet, en cola hasta enviarlas a la nube.
-- estado: pendiente → aplicada | revision | rechazada (las tres ya llegaron al servidor).
CREATE TABLE IF NOT EXISTS operaciones_pendientes (
  id            TEXT PRIMARY KEY,          -- identificador único de la operación (no se repite al reenviar)
  tienda        TEXT NOT NULL,
  tipo          TEXT NOT NULL,             -- 'venta'
  factura       TEXT,                      -- número del equipo (F1-000001)
  datos         TEXT NOT NULL,             -- lo que se envía al servidor (JSON)
  recibo        TEXT NOT NULL,             -- lo necesario para reimprimir el ticket (JSON)
  creado        TEXT NOT NULL,
  estado        TEXT NOT NULL DEFAULT 'pendiente',
  intentos      INTEGER NOT NULL DEFAULT 0,
  ultimo_error  TEXT,
  resultado     TEXT,                      -- respuesta del servidor (JSON)
  enviado       TEXT
);
CREATE INDEX IF NOT EXISTS operaciones_estado_idx ON operaciones_pendientes (tienda, estado, creado);

-- Último número usado por serie en este equipo.
CREATE TABLE IF NOT EXISTS numeracion (
  serie   TEXT PRIMARY KEY,
  ultimo  INTEGER NOT NULL
);
