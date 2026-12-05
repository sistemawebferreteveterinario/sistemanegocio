#!/usr/bin/env python3
"""Genera src/types/database.ts desde un PostgreSQL con las migraciones aplicadas.

Produce el mismo formato que `supabase gen types typescript`. Cuando el proyecto
remoto tenga las migraciones aplicadas, puede reemplazarse por:
  npx supabase gen types typescript --project-id <ref> > src/types/database.ts
Uso: python3 scripts/gen_db_types.py <psql args...> > src/types/database.ts
"""
import json, subprocess, sys

PSQL = ["psql", *sys.argv[1:], "-At", "-X", "-v", "ON_ERROR_STOP=1"]

def q(sql: str):
    out = subprocess.check_output(PSQL + ["-c", f"select coalesce(json_agg(t), '[]') from ({sql}) t"], text=True)
    return json.loads(out)

SCALAR = {
    "uuid": "string", "text": "string", "varchar": "string", "bpchar": "string", "citext": "string",
    "date": "string", "timestamptz": "string", "timestamp": "string", "time": "string", "interval": "string",
    "numeric": "number", "int2": "number", "int4": "number", "int8": "number", "float4": "number", "float8": "number",
    "bool": "boolean", "json": "Json", "jsonb": "Json", "void": "undefined", "record": "Json",
}

def ts(udt: str) -> str:
    if udt.startswith("_"):
        return f"{SCALAR.get(udt[1:], 'unknown')}[]"
    return SCALAR.get(udt, "unknown")

cols = q("""
  select c.table_name, c.column_name, c.udt_name, c.is_nullable = 'YES' as nullable,
         c.column_default is not null as has_default, c.is_identity = 'YES' as identity,
         c.is_generated = 'ALWAYS' as generated, t.table_type
  from information_schema.columns c
  join information_schema.tables t on t.table_schema = c.table_schema and t.table_name = c.table_name
  where c.table_schema = 'public'
  order by c.table_name, c.ordinal_position""")

fks = q("""
  select con.conname, cl.relname as table_name, rcl.relname as ref_table,
         (select array_agg(a.attname order by k.n) from unnest(con.conkey) with ordinality k(attnum, n)
            join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum) as cols,
         (select array_agg(a.attname order by k.n) from unnest(con.confkey) with ordinality k(attnum, n)
            join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum) as ref_cols,
         exists (select 1 from pg_index i where i.indrelid = con.conrelid and i.indisunique
                 and (select array_agg(x order by x) from unnest(i.indkey::int2[]) x)
                     = (select array_agg(x order by x) from unnest(con.conkey) x)) as one_to_one
  from pg_constraint con
  join pg_class cl on cl.oid = con.conrelid
  join pg_namespace n on n.oid = cl.relnamespace
  join pg_class rcl on rcl.oid = con.confrelid
  join pg_namespace rn on rn.oid = rcl.relnamespace
  where con.contype = 'f' and n.nspname = 'public' and rn.nspname = 'public'
  order by cl.relname, con.conname""")

funcs = q("""
  select p.proname, p.proretset as setof, rt.typname as ret,
         coalesce(p.proargnames, '{}') as argnames,
         (select array_agg(t.typname order by k.n) from unnest(p.proargtypes::oid[]) with ordinality k(oid, n)
            join pg_type t on t.oid = k.oid) as argtypes,
         p.pronargdefaults as ndefaults
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  join pg_type rt on rt.oid = p.prorettype
  where n.nspname = 'public' and p.prokind = 'f' and rt.typname <> 'trigger'
    and (has_function_privilege('authenticated', p.oid, 'execute') or has_function_privilege('service_role', p.oid, 'execute'))
  order by p.proname""")

tables: dict = {}
for c in cols:
    tables.setdefault((c["table_name"], c["table_type"]), []).append(c)

def rels(table):
    out = []
    for f in fks:
        if f["table_name"] != table:
            continue
        out.append(
            "          {\n"
            f'            foreignKeyName: "{f["conname"]}"\n'
            f'            columns: {json.dumps(f["cols"])}\n'
            f'            isOneToOne: {"true" if f["one_to_one"] else "false"}\n'
            f'            referencedRelation: "{f["ref_table"]}"\n'
            f'            referencedColumns: {json.dumps(f["ref_cols"])}\n'
            "          },")
    return "[\n" + "\n".join(out) + "\n        ]" if out else "[]"

lines = ["// ARCHIVO GENERADO — no editar a mano. Ver scripts/gen_db_types.py",
         "export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[]",
         "", "export type Database = {", "  public: {", "    Tables: {"]
for (name, ttype), cs in sorted(tables.items()):
    if ttype != "BASE TABLE":
        continue
    lines.append(f"      {name}: {{")
    lines.append("        Row: {")
    for c in cs:
        lines.append(f'          {c["column_name"]}: {ts(c["udt_name"])}{" | null" if c["nullable"] else ""}')
    lines.append("        }")
    for kind in ("Insert", "Update"):
        lines.append(f"        {kind}: {{")
        for c in cs:
            t = ts(c["udt_name"]) + (" | null" if c["nullable"] else "")
            if c["generated"] or (c["identity"] and kind == "Insert" and not c["has_default"]):
                lines.append(f'          {c["column_name"]}?: never')
                continue
            opt = kind == "Update" or c["nullable"] or c["has_default"] or c["identity"]
            lines.append(f'          {c["column_name"]}{"?" if opt else ""}: {t}')
        lines.append("        }")
    lines.append(f"        Relationships: {rels(name)}")
    lines.append("      }")
lines += ["    }", "    Views: {"]
for (name, ttype), cs in sorted(tables.items()):
    if ttype != "VIEW":
        continue
    lines.append(f"      {name}: {{")
    lines.append("        Row: {")
    for c in cs:
        lines.append(f'          {c["column_name"]}: {ts(c["udt_name"])} | null')
    lines.append("        }")
    lines.append("        Relationships: []")
    lines.append("      }")
lines += ["    }", "    Functions: {"]
for f in funcs:
    names = f["argnames"] or []
    types = f["argtypes"] or []
    first_default = len(types) - (f["ndefaults"] or 0)
    args = []
    for i, t in enumerate(types):
        n = names[i] if i < len(names) and names[i] else f"arg{i}"
        args.append(f'{n}{"?" if i >= first_default else ""}: {ts(t)}')
    ret = ts(f["ret"]) + ("[]" if f["setof"] else "")
    argstr = "{ " + "; ".join(args) + " }" if args else "Record<PropertyKey, never>"
    lines.append(f'      {f["proname"]}: {{ Args: {argstr}; Returns: {ret} }}')
lines += ["    }", "    Enums: {", "      [_ in never]: never", "    }",
          "    CompositeTypes: {", "      [_ in never]: never", "    }", "  }", "}", "",
          "type PublicSchema = Database['public']",
          "export type Tables<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Row']",
          "export type TablesInsert<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Insert']",
          "export type TablesUpdate<T extends keyof PublicSchema['Tables']> = PublicSchema['Tables'][T]['Update']",
          "export type Views<T extends keyof PublicSchema['Views']> = PublicSchema['Views'][T]['Row']", ""]
print("\n".join(lines))
