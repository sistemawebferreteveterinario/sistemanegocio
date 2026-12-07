-- =====================================================================
-- Programa de escritorio sin internet — Fase 7: revisión
--  * Lo que llegó de los equipos marcado «Revisar» o «Rechazado» se lista
--    para el administrador con su motivo, quién, dónde y cuánto.
--  * Quien tiene «offline.review» lo marca como revisado con una nota
--    obligatoria (queda en la bitácora). No se borra ni se cambia la operación:
--    las correcciones se hacen con las pantallas normales (anular, ajustar,
--    registrar el abono), que dejan su propio rastro.
-- =====================================================================

insert into public.permissions (code, module, description, sort_order) values
  ('offline.review', 'Ventas', 'Revisar lo hecho sin internet en el programa de escritorio', 47)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

insert into public.role_permissions (store_id, role_id, permission_code)
select r.store_id, r.id, 'offline.review' from public.roles r where r.code = 'admin'
on conflict do nothing;

alter table public.offline_ops add column review_note text;
alter table public.offline_ops add constraint offline_ops_review_note_len
  check (review_note is null or char_length(review_note) between 3 and 500);

drop policy offline_ops_select on public.offline_ops;
create policy offline_ops_select on public.offline_ops for select to authenticated
  using (private.has_permission(store_id, 'offline.review')
         or private.has_permission(store_id, 'audit.view')
         or private.has_permission(store_id, 'sales.void'));

-- ¿Puede ver la revisión? (revisar o la bitácora)
create or replace function private.can_see_offline_review(p_store uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select private.has_permission(p_store, 'offline.review') or private.has_permission(p_store, 'audit.view')
$$;

-- uuid del texto, o null si no lo es (el payload viene de la computadora).
create or replace function private.try_uuid(p text)
returns uuid
language sql immutable set search_path = ''
as $$
  select case when p ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then p::uuid end
$$;

-- Número del texto, o null si no lo es.
create or replace function private.try_num(p text)
returns numeric
language sql immutable set search_path = ''
as $$
  select case when p ~ '^-?[0-9]{1,12}(\.[0-9]{1,6})?$' then p::numeric end
$$;

-- Cuánto dinero representa la operación (para mostrarlo).
create or replace function private.offline_op_amount(p_kind text, p_sale_id uuid, p jsonb)
returns numeric
language sql stable security definer set search_path = ''
as $$
  select case p_kind
    when 'sale' then coalesce(
      (select s.total from public.sales s where s.id = p_sale_id),
      (select round(coalesce(sum(coalesce(private.try_num(i->>'quantity'), 0) * coalesce(private.try_num(i->>'unit_price'), 0)
                                 - coalesce(private.try_num(i->>'discount_amount'), 0)), 0)
                    - coalesce(private.try_num(p->>'global_discount'), 0), 2)
         from jsonb_array_elements(case when jsonb_typeof(p->'items') = 'array' then p->'items' else '[]'::jsonb end) i))
    when 'payment' then private.try_num(p->>'amount')
    when 'cash_open' then private.try_num(p->>'opening_amount')
    when 'cash_close' then private.try_num(p->>'counted_amount')
    when 'cash_movement' then private.try_num(p->>'amount')
  end
$$;

/**
 * Lista de lo recibido de los equipos.
 *   p_state: 'pending' (Revisar/Rechazado sin revisar), 'reviewed' (ya revisado),
 *            'problems' (Revisar/Rechazado), 'all' (todo, también lo aplicado).
 */
create or replace function public.list_offline_ops(
  p_store_id uuid,
  p_state text default 'pending',
  p_kind text default null,
  p_limit integer default 50,
  p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  r jsonb;
begin
  if not private.can_see_offline_review(p_store_id) then
    raise exception 'No tiene permiso para esta acción' using errcode = '42501';
  end if;
  if coalesce(p_state, '') not in ('pending', 'reviewed', 'problems', 'all') then
    raise exception 'Filtro no válido' using errcode = '22023';
  end if;
  if p_kind is not null and p_kind not in ('sale', 'payment', 'cash_open', 'cash_close', 'cash_movement') then
    raise exception 'Tipo no válido' using errcode = '22023';
  end if;

  with f as (
    select o.* from public.offline_ops o
     where o.store_id = p_store_id
       and (p_kind is null or o.kind = p_kind)
       and case p_state
             when 'pending' then o.status <> 'applied' and o.reviewed_at is null
             when 'reviewed' then o.reviewed_at is not null
             when 'problems' then o.status <> 'applied'
             else true end)
  select jsonb_build_object(
    'total', (select count(*) from f),
    'pending', (select count(*) from public.offline_ops o where o.store_id = p_store_id and o.status <> 'applied' and o.reviewed_at is null),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'kind', x.kind, 'status', x.status, 'issues', x.issues, 'error', x.error,
               'occurred_at', x.occurred_at, 'received_at', x.received_at, 'invoice_code', x.invoice_code,
               'sale_id', x.sale_id, 'result_id', x.result_id,
               'device_name', (select d.name from public.pos_devices d where d.id = x.device_id),
               'seller_id', x.seller_id, 'seller_name', private.user_name(x.seller_id),
               'synced_by_name', private.user_name(x.synced_by),
               'reviewed_at', x.reviewed_at, 'reviewed_by_name', private.user_name(x.reviewed_by), 'review_note', x.review_note,
               'amount', private.offline_op_amount(x.kind, x.sale_id, x.payload),
               'method', x.payload->>'method',
               'movement_type', x.payload->>'type',
               'customer_id', c.id, 'customer_name', c.full_name,
               'register_name', (select g.name from public.cash_registers g
                                  where g.store_id = p_store_id
                                    and g.id = coalesce(private.try_uuid(x.payload->>'register_id'),
                                                        (select s.register_id from public.cash_sessions s where s.id = x.result_id and x.kind <> 'payment'))),
               'notes', nullif(coalesce(x.payload->>'notes', x.payload->>'description', ''), ''))
             order by x.received_at desc, x.id)
        from (select * from f order by received_at desc, id limit v_limit offset v_offset) x
        left join public.customers c on c.store_id = p_store_id and c.id = private.try_uuid(x.payload->>'customer_id')), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- Cuántas quedan por revisar (para el aviso del menú). Sin permiso: 0.
create or replace function public.offline_review_count(p_store_id uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select case when private.can_see_offline_review(p_store_id) then
    (select count(*)::integer from public.offline_ops o where o.store_id = p_store_id and o.status <> 'applied' and o.reviewed_at is null)
  else 0 end
$$;

-- Marca una operación como revisada, con nota obligatoria. Repetirla no cambia nada.
create or replace function public.review_offline_op(p_store_id uuid, p_op_id uuid, p_note text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_note text := btrim(coalesce(p_note, ''));
  o public.offline_ops;
begin
  perform private.require_permission(p_store_id, 'offline.review');
  if char_length(v_note) < 3 then raise exception 'Escriba qué se hizo o por qué está bien (mínimo 3 caracteres)' using errcode = '23514'; end if;
  if char_length(v_note) > 500 then raise exception 'La nota es demasiado larga (máx. 500 caracteres)' using errcode = '23514'; end if;

  select * into o from public.offline_ops x where x.id = p_op_id and x.store_id = p_store_id for update;
  if not found then raise exception 'Operación no encontrada' using errcode = 'P0002'; end if;
  if o.status = 'applied' then raise exception 'Esta operación no necesita revisión' using errcode = '22023'; end if;
  if o.reviewed_at is not null then
    return jsonb_build_object('reviewed_at', o.reviewed_at, 'already', true);
  end if;

  update public.offline_ops set reviewed_by = v_uid, reviewed_at = now(), review_note = v_note where id = o.id
  returning * into o;
  perform private.log_audit(p_store_id, 'offline.reviewed', 'offline_ops', o.id::text,
    jsonb_build_object('kind', o.kind, 'status', o.status, 'invoice', o.invoice_code, 'seller_id', o.seller_id), v_note);
  return jsonb_build_object('reviewed_at', o.reviewed_at, 'already', false);
end;
$$;

revoke all on function private.can_see_offline_review(uuid) from public, anon, authenticated;
revoke all on function private.try_uuid(text) from public, anon, authenticated;
revoke all on function private.offline_op_amount(text, uuid, jsonb) from public, anon, authenticated;
revoke all on function private.try_num(text) from public, anon, authenticated;
revoke all on function public.list_offline_ops(uuid, text, text, integer, integer) from public, anon;
revoke all on function public.offline_review_count(uuid) from public, anon;
revoke all on function public.review_offline_op(uuid, uuid, text) from public, anon;
grant execute on function public.list_offline_ops(uuid, text, text, integer, integer) to authenticated;
grant execute on function public.offline_review_count(uuid) to authenticated;
grant execute on function public.review_offline_op(uuid, uuid, text) to authenticated;
