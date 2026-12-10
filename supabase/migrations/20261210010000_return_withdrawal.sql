-- =====================================================================
-- Devolver a la caja un retiro hecho por error (solo el administrador).
-- El retiro queda en el historial; entra a la caja abierta un ingreso
-- enlazado (reverses_id) por el mismo monto. Si el retiro era un adelanto
-- de un empleado, se le quita el cargo. Cada retiro se devuelve una vez.
-- El retiro devuelto ya no cuenta en «Dinero sacado» de los reportes.
-- =====================================================================
alter table public.cash_movements add column reverses_id bigint references public.cash_movements (id);
create unique index cash_movements_reverses_uq on public.cash_movements (reverses_id) where reverses_id is not null;

create or replace function public.return_cash_withdrawal(p_store_id uuid, p_movement_id bigint, p_reason text)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  m public.cash_movements;
  c public.employee_charges;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_session uuid;
  v_id bigint;
begin
  perform private.require_permission(p_store_id, 'cash.manage');
  if char_length(v_reason) < 3 or char_length(v_reason) > 300 then
    raise exception 'Escriba el motivo (3 a 300 caracteres)' using errcode = '23514';
  end if;
  select * into m from public.cash_movements where id = p_movement_id and store_id = p_store_id for update;
  if not found then raise exception 'Movimiento no encontrado' using errcode = 'P0002'; end if;
  if m.movement_type <> 'expense' or coalesce(m.reference_type, 'employee_charge') <> 'employee_charge' then
    raise exception 'Solo se devuelve dinero sacado de la caja' using errcode = 'P0001', hint = 'NOT_A_WITHDRAWAL';
  end if;
  if m.client_op_id is not null and exists (select 1 from public.bank_movements b where b.store_id = p_store_id
       and b.movement_type = 'cash_deposit' and b.client_op_id = m.client_op_id) then
    raise exception 'Es un depósito al banco: anúlelo desde Bancos' using errcode = 'P0001', hint = 'BANK_DEPOSIT';
  end if;
  if exists (select 1 from public.cash_movements r where r.reverses_id = m.id) then
    raise exception 'Ese retiro ya se devolvió a la caja' using errcode = 'P0001', hint = 'ALREADY_RETURNED';
  end if;
  if m.reference_type = 'employee_charge' then
    select * into c from public.employee_charges where id = m.reference_id and store_id = p_store_id for update;
    if found and c.payment_id is not null then
      raise exception 'Ese adelanto ya se descontó en el pago del empleado' using errcode = 'P0001', hint = 'CHARGE_PAID';
    end if;
    if found and c.voided_at is not null then
      raise exception 'Ese adelanto ya se devolvió a la caja' using errcode = 'P0001', hint = 'ALREADY_RETURNED';
    end if;
  end if;
  -- Entra a la misma caja si sigue abierta; si no, a la caja en la que trabaja el administrador.
  select s.id into v_session from public.cash_sessions s where s.id = m.session_id and s.status = 'open';
  if v_session is null then v_session := private.session_for(p_store_id, (select auth.uid())); end if;
  if v_session is null then
    raise exception 'Abra la caja para devolver el dinero' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by, reverses_id)
  values (p_store_id, v_session, 'income', -m.amount, left('Devuelto a caja: ' || coalesce(m.description, 'retiro') || ' · ' || v_reason, 300),
          m.reference_type, m.reference_id, (select auth.uid()), m.id)
  returning id into v_id;
  if c.id is not null then update public.employee_charges set voided_at = now() where id = c.id; end if;
  perform private.log_audit(p_store_id, 'cash.return', 'cash_movements', m.id::text,
    jsonb_build_object('amount', -m.amount, 'income_id', v_id, 'employee_charge', c.id), v_reason);
  return v_id;
end;
$$;
revoke all on function public.return_cash_withdrawal(uuid, bigint, text) from public, anon;
grant execute on function public.return_cash_withdrawal(uuid, bigint, text) to authenticated;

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
                          and bm.client_op_id is not null and bm.client_op_id = m.client_op_id)
       -- Lo devuelto a la caja por error ya no cuenta como sacado.
       and not exists (select 1 from public.cash_movements r where r.reverses_id = m.id)),
  pay as (
    select x.*, e.full_name from public.employee_payments x join public.employees e on e.id = x.employee_id
     where x.store_id = p_store_id and x.created_at >= b.v_start and x.created_at < b.v_end)
  select jsonb_build_object(
    'total', (select coalesce(sum(-amount), 0) from w),
    'count', (select count(*) from w),
    'profit_total', (select coalesce(sum(-amount), 0) from w where from_profit),
    'sales_total', (select coalesce(sum(-amount), 0) from w where not from_profit),
    -- Salarios pagados (completos: lo entregado + productos + adelantos): se restan de la ganancia.
    'payroll_total', (select coalesce(sum(gross), 0) from pay),
    'payroll', coalesce((select jsonb_agg(jsonb_build_object('id', pay.id, 'at', pay.created_at, 'employee', pay.full_name, 'days', pay.days,
               'gross', pay.gross, 'products', pay.products_total, 'cash', pay.cash_total, 'net', pay.net) order by pay.created_at desc) from pay), '[]'::jsonb),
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

-- El adelanto devuelto desde Empleados también queda enlazado a su retiro.
create or replace function public.employee_void_cash(p_store_id uuid, p_charge_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare c public.employee_charges; e public.employees; v_session uuid;
begin
  perform private.require_permission(p_store_id, 'employees.manage');
  select * into c from public.employee_charges where id = p_charge_id and store_id = p_store_id for update;
  if not found then raise exception 'No encontrado' using errcode = 'P0002'; end if;
  if c.kind <> 'cash' then raise exception 'Solo se devuelve el dinero; un producto se corrige anulando su venta' using errcode = 'P0001'; end if;
  if c.payment_id is not null then raise exception 'Ya está pagado' using errcode = 'P0001'; end if;
  if c.voided_at is not null then return; end if;
  select * into e from public.employees where id = c.employee_id;
  v_session := private.my_open_session(p_store_id);
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id, created_by, reverses_id)
  values (p_store_id, v_session, 'income', c.amount, left('Devolución de adelanto de ' || e.full_name, 300), 'employee_charge', c.id, (select auth.uid()),
          (select x.id from public.cash_movements x where x.id = c.cash_movement_id and not exists (select 1 from public.cash_movements r where r.reverses_id = x.id)));
  update public.employee_charges set voided_at = now() where id = c.id;
  perform private.log_audit(p_store_id, 'employee.cash_void', 'employee_charges', c.id::text, jsonb_build_object('employee', e.full_name, 'amount', c.amount));
end;
$$;
