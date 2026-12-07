-- Fase 2: copia local de los datos de la tienda para trabajar sin internet.
-- Una fila por tipo de dato (productos, clientes, usuarios…), en JSON.
-- No contiene costos, contraseñas ni códigos cifrados.
CREATE TABLE IF NOT EXISTS datos_descargados (
  entidad     TEXT PRIMARY KEY,
  datos       TEXT NOT NULL,
  descargado  TEXT NOT NULL
);
