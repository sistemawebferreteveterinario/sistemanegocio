#!/usr/bin/env bash
# Ejecuta migraciones + pruebas SQL en un clúster PostgreSQL efímero.
# Uso: bash supabase/tests/run-local.sh
set -eo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PGBIN="${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}"
WORK="$(mktemp -d)"
PORT="${PGPORT_TEST:-54329}"
cleanup() { "$PGBIN/pg_ctl" -D "$WORK/data" -m immediate stop >/dev/null 2>&1 || true; rm -rf "$WORK"; }
trap cleanup EXIT

RUNAS=""
if [ "$(id -u)" = "0" ]; then
  id pgtest >/dev/null 2>&1 || useradd -M pgtest
  chown -R pgtest "$WORK"
  RUNAS="runuser -u pgtest --"
fi
$RUNAS "$PGBIN/initdb" -D "$WORK/data" -U postgres -A trust >/dev/null
$RUNAS "$PGBIN/pg_ctl" -D "$WORK/data" -o "-p $PORT -k $WORK -c listen_addresses=''" -l "$WORK/log" start >/dev/null
PSQL=(psql -h "$WORK" -p "$PORT" -U postgres -d postgres -v ON_ERROR_STOP=1 -q -X)

"${PSQL[@]}" -f "$ROOT/supabase/tests/local_supabase_shim.sql"
for f in "$ROOT"/supabase/migrations/*.sql; do
  echo "→ migración $(basename "$f")"
  "${PSQL[@]}" -f "$f"
done
if [ "${GEN_TYPES:-}" = "1" ]; then
  mkdir -p "$ROOT/src/types"
  python3 "$ROOT/scripts/gen_db_types.py" -h "$WORK" -p "$PORT" -U postgres -d postgres > "$ROOT/src/types/database.ts"
  echo "✔ Tipos generados en src/types/database.ts"
  exit 0
fi
"${PSQL[@]}" -f "$ROOT/supabase/tests/00_helpers.sql"
status=0
for t in "$ROOT"/supabase/tests/[0-9][0-9]_*.test.sql; do
  echo "→ prueba $(basename "$t")"
  if ! "${PSQL[@]}" -o /dev/null -f "$t" 2>&1 | sed -e 's/^psql:[^ ]* NOTICE:  /  /' -e 's/^psql:[^ ]* WARNING:  /  /'; then status=1; fi
done
summary=$("${PSQL[@]}" -At -c "select count(*) filter (where passed) || ' aprobadas, ' || count(*) filter (where not passed) || ' fallidas' from tests.results")
failed=$("${PSQL[@]}" -At -c "select count(*) from tests.results where not passed")
echo "Resumen: $summary"
if [ "$status" -ne 0 ] || [ "$failed" != "0" ]; then echo "✘ Hay pruebas SQL fallidas"; exit 1; fi
echo "✔ Todas las pruebas SQL pasaron"
