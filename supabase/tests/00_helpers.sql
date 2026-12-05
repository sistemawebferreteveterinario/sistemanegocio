-- Utilidades de prueba (se cargan antes de cada archivo *.test.sql)
create schema if not exists tests;
grant usage on schema tests to anon, authenticated, service_role;

create table if not exists tests.results (
  id serial primary key, file text, label text, passed boolean, detail text
);
grant all on tests.results to anon, authenticated, service_role;
grant usage, select on sequence tests.results_id_seq to anon, authenticated, service_role;

create or replace function tests.ok(p_cond boolean, p_label text, p_detail text default null)
returns void language plpgsql as $$
begin
  insert into tests.results (file, label, passed, detail)
  values (current_setting('tests.file', true), p_label, coalesce(p_cond, false), p_detail);
  if coalesce(p_cond, false) then raise notice '  ✔ %', p_label;
  else raise warning '  ✘ % %', p_label, coalesce('→ ' || p_detail, ''); end if;
end $$;

create or replace function tests.eq(p_got anyelement, p_expected anyelement, p_label text)
returns void language plpgsql as $$
begin
  perform tests.ok(p_got is not distinct from p_expected, p_label,
                   format('obtenido=%s esperado=%s', p_got, p_expected));
end $$;

-- Ejecuta SQL y verifica que falle con el SQLSTATE (o hint) esperado.
create or replace function tests.throws(p_sql text, p_errcode text, p_label text)
returns void language plpgsql as $$
declare v_state text; v_msg text; v_hint text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_hint = pg_exception_hint;
    perform tests.ok(p_errcode is null or v_state = p_errcode or v_hint = p_errcode, p_label,
                     format('sqlstate=%s hint=%s msg=%s', v_state, v_hint, v_msg));
    return;
  end;
  perform tests.ok(false, p_label, 'no lanzó error');
end $$;

create or replace function tests.lives(p_sql text, p_label text)
returns void language plpgsql as $$
declare v_msg text;
begin
  execute p_sql;
  perform tests.ok(true, p_label);
exception when others then
  get stacked diagnostics v_msg = message_text;
  perform tests.ok(false, p_label, v_msg);
end $$;

-- Cambia la identidad simulada (equivalente al JWT de Supabase).
create or replace function tests.login(p_user uuid)
returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims',
    case when p_user is null then '{"role":"anon"}' else json_build_object('sub', p_user, 'role', 'authenticated')::text end,
    false);
end $$;
grant execute on all functions in schema tests to anon, authenticated, service_role;
