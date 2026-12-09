-- =====================================================================
-- Al sacar dinero de caja se elige de dónde se descuenta:
--  * «De la ganancia» (como hasta ahora): se resta de la ganancia final.
--  * «De lo vendido»: sale del dinero de las ventas; la ganancia no cambia.
-- Lo ya registrado queda como «de la ganancia».
-- =====================================================================
alter table public.cash_movements add column from_profit boolean not null default true;

drop function if exists public.register_cash_movement(uuid, text, numeric, text, uuid);
create or replace function public.register_cash_movement(
  p_store_id uuid, p_type text, p_amount numeric, p_description text, p_client_op_id uuid default null,
  p_from_profit boolean default true)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_session uuid;
  v_id bigint;
begin
  if not private.has_any_permission(p_store_id, array['cash.operate','cash.manage']) then
    raise exception 'No tiene permiso para operar caja' using errcode = '42501';
  end if;
  -- Reintento / doble clic: devuelve el movimiento ya registrado.
  if p_client_op_id is not null then
    select m.id into v_id from public.cash_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
    if v_id is not null then return v_id; end if;
  end if;
  if p_type is null or p_type not in ('income','expense') then
    raise exception 'Tipo de movimiento no válido' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 999999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  if length(btrim(coalesce(p_description, ''))) < 3 or length(p_description) > 300 then
    raise exception 'Describa el motivo del movimiento (3 a 300 caracteres)' using errcode = '23514';
  end if;
  select s.id into v_session from public.cash_sessions s
   where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open'
   for update;
  if v_session is null then
    raise exception 'Abra su caja para registrar movimientos' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  -- Con la sesión bloqueada, una petición gemela concurrente ya pudo insertar.
  if p_client_op_id is not null then
    select m.id into v_id from public.cash_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
    if v_id is not null then return v_id; end if;
  end if;
  if p_type = 'expense' and p_amount > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, client_op_id, created_by, from_profit)
  values (p_store_id, v_session, p_type, case when p_type = 'expense' then -p_amount else p_amount end,
          btrim(p_description), p_client_op_id, (select auth.uid()), p_type <> 'expense' or coalesce(p_from_profit, true))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'cash.' || p_type, 'cash_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'session_id', v_session, 'from_profit', p_type <> 'expense' or coalesce(p_from_profit, true)), btrim(p_description));
  return v_id;
end;
$$;

revoke all on function public.register_cash_movement(uuid, text, numeric, text, uuid, boolean) from public, anon;
grant execute on function public.register_cash_movement(uuid, text, numeric, text, uuid, boolean) to authenticated;

create or replace function public.cash_withdrawals(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_tz text;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  select s.timezone into v_tz from public.stores s where s.id = p_store_id;
  with w as (
    select m.* from public.cash_movements m
     where m.store_id = p_store_id and m.movement_type = 'expense' and m.reference_type is null
       and m.created_at >= b.v_start and m.created_at < b.v_end
       and not exists (select 1 from public.bank_movements bm
                        where bm.store_id = m.store_id and bm.movement_type = 'cash_deposit'
                          and bm.client_op_id is not null and bm.client_op_id = m.client_op_id))
  select jsonb_build_object(
    'total', (select coalesce(sum(-amount), 0) from w),
    'count', (select count(*) from w),
    -- Lo que el usuario eligió restar de la ganancia y lo que salió de lo vendido.
    'profit_total', (select coalesce(sum(-amount), 0) from w where from_profit),
    'sales_total', (select coalesce(sum(-amount), 0) from w where not from_profit),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'total', x.total) order by x.day)
        from (select (w.created_at at time zone v_tz)::date as day, sum(-w.amount) as total from w group by 1) x), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'at', w.created_at, 'amount', -w.amount, 'from_profit', w.from_profit,
               'description', w.description, 'cashier', private.user_name(w.created_by)) order by w.created_at desc)
        from (select * from w order by created_at desc limit 500) w), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;
revoke all on function public.cash_withdrawals(uuid, date, date) from public, anon;
grant execute on function public.cash_withdrawals(uuid, date, date) to authenticated;
