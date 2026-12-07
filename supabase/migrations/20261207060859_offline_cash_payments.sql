-- =====================================================================
-- Programa de escritorio sin internet — Fase 5
--  * Abrir y cerrar caja, ingresos/egresos de efectivo y abonos de
--    clientes hechos sin internet. Al volver el internet, el equipo los
--    envía EN ORDEN con sync_offline_op (las ventas siguen por
--    sync_offline_sale; sync_offline_op también las acepta).
--  * Como las ventas: se registran como ocurrieron y lo que no cuadre queda
--    marcado para revisión. Nunca se pierde una operación.
-- =====================================================================

alter table public.offline_ops drop constraint offline_ops_kind_check;
alter table public.offline_ops add constraint offline_ops_kind_check
  check (kind in ('sale', 'cash_open', 'cash_close', 'payment', 'cash_movement'));
-- Caja o abono creado en la nube (las ventas usan sale_id).
alter table public.offline_ops add column result_id uuid;
create index offline_ops_cash_open_idx on public.offline_ops (store_id, (payload->>'session_id')) where kind = 'cash_open';

-- Recibo que el cliente se llevó (F1-R000001) y equipo que lo emitió.
alter table public.customer_payments add column offline_code text check (offline_code is null or length(offline_code) <= 30);
alter table public.customer_payments add column offline_device_id uuid references public.pos_devices(id);

-- Caja que el equipo abrió sin internet → la caja real en la nube.
-- Normalmente es la misma (se crea con el id del equipo); si la persona ya tenía
-- otra abierta, la apertura sin internet quedó apuntando a esa.
create or replace function private.offline_session(p_store uuid, p_ref uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select coalesce(
    (select s.id from public.cash_sessions s where s.id = p_ref and s.store_id = p_store),
    (select o.result_id from public.offline_ops o
      where o.store_id = p_store and o.kind = 'cash_open' and lower(o.payload->>'session_id') = p_ref::text and o.result_id is not null
      limit 1))
$$;

-- Caja donde entra el efectivo: la indicada por el equipo si sigue abierta y es de la persona; si no, la que tenga abierta.
create or replace function private.offline_cash_target(p_store uuid, p_ref uuid, p_seller uuid)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select s.id from public.cash_sessions s
   where s.store_id = p_store and s.status = 'open'
     and (s.id = private.offline_session(p_store, p_ref) or s.opened_by = p_seller)
   order by (s.id = private.offline_session(p_store, p_ref)) desc nulls last, s.opened_at desc
   limit 1
$$;

-- ---------------------------------------------------------------- Abrir caja
create or replace function private.offline_cash_open(p_store uuid, p_device uuid, p_seller uuid, p_at timestamptz, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_sid uuid := (p_op->>'session_id')::uuid;
  v_reg uuid := (p_op->>'register_id')::uuid;
  v_amt numeric := (p_op->>'opening_amount')::numeric;
  v_issues jsonb := '[]'::jsonb;
  v_other uuid;
begin
  if v_sid is null or v_reg is null then raise exception 'Apertura incompleta' using errcode = '22023'; end if;
  if v_amt is null or v_amt < 0 or v_amt <> round(v_amt, 2) or v_amt > 999999999 then
    raise exception 'Monto de apertura no válido' using errcode = '23514';
  end if;
  if not exists (select 1 from public.cash_registers r where r.id = v_reg and r.store_id = p_store and r.active) then
    raise exception 'Caja no válida o inactiva' using errcode = '23514';
  end if;
  if not (private.actor_can(p_store, p_seller, 'cash.operate') or private.actor_can(p_store, p_seller, 'cash.manage')) then
    v_issues := v_issues || jsonb_build_object('code', 'NOT_ALLOWED', 'permission', 'cash.operate');
  end if;

  -- La persona ya tenía una caja abierta en la nube: se sigue usando esa.
  select s.id into v_other from public.cash_sessions s where s.store_id = p_store and s.opened_by = p_seller and s.status = 'open';
  if v_other is not null then
    return jsonb_build_object('result_id', v_other, 'issues', v_issues || jsonb_build_object('code', 'CASH_ALREADY_OPEN', 'session_id', v_other));
  end if;
  -- Otra persona tiene abierta esa caja: no se puede abrir dos veces.
  select s.id into v_other from public.cash_sessions s where s.register_id = v_reg and s.status = 'open';
  if v_other is not null then
    return jsonb_build_object('result_id', null, 'issues', v_issues || jsonb_build_object('code', 'REGISTER_BUSY', 'session_id', v_other));
  end if;

  insert into public.cash_sessions (id, store_id, register_id, opened_by, opened_at, opening_amount, notes)
  values (v_sid, p_store, v_reg, p_seller, p_at, v_amt, nullif(btrim(coalesce(p_op->>'notes', '')), ''));
  perform private.log_audit(p_store, 'cash.open', 'cash_sessions', v_sid::text,
    jsonb_build_object('opening_amount', v_amt, 'offline', true, 'seller_id', p_seller, 'device_id', p_device));
  return jsonb_build_object('result_id', v_sid, 'issues', v_issues);
end;
$$;

-- ---------------------------------------------------------------- Cerrar caja
create or replace function private.offline_cash_close(p_store uuid, p_device uuid, p_seller uuid, p_at timestamptz, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_ref uuid := (p_op->>'session_id')::uuid;
  v_counted numeric := (p_op->>'counted_amount')::numeric;
  v_est numeric := nullif(p_op->>'expected_estimate', '')::numeric;
  v_issues jsonb := '[]'::jsonb;
  v_sid uuid;
  v_s public.cash_sessions;
  v_expected numeric;
begin
  if v_ref is null then raise exception 'Cierre incompleto' using errcode = '22023'; end if;
  if v_counted is null or v_counted < 0 or v_counted <> round(v_counted, 2) or v_counted > 999999999 then
    raise exception 'Monto contado no válido' using errcode = '23514';
  end if;
  v_sid := private.offline_session(p_store, v_ref);
  if v_sid is null then
    return jsonb_build_object('result_id', null, 'issues', jsonb_build_array(jsonb_build_object('code', 'NO_CASH_SESSION', 'counted', v_counted)));
  end if;
  select * into v_s from public.cash_sessions s where s.id = v_sid for update;
  if v_s.status <> 'open' then
    return jsonb_build_object('result_id', v_sid, 'issues', jsonb_build_array(jsonb_build_object('code', 'ALREADY_CLOSED', 'counted', v_counted)));
  end if;
  if not (private.actor_can(p_store, p_seller, 'cash.manage')
          or (v_s.opened_by = p_seller and private.actor_can(p_store, p_seller, 'cash.operate'))) then
    v_issues := v_issues || jsonb_build_object('code', 'NOT_ALLOWED', 'permission', 'cash.operate');
  end if;

  v_expected := v_s.opening_amount + coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = v_s.id), 0);
  -- Lo que el equipo calculó no coincide con la nube (p. ej. un abono o anulación hecho en otra computadora).
  if v_est is not null and v_est <> v_expected then
    v_issues := v_issues || jsonb_build_object('code', 'CASH_EXPECTED_CHANGED', 'device_expected', v_est, 'expected', v_expected);
  end if;

  perform set_config('app.allow_cash_close', 'on', true);
  update public.cash_sessions
     set status = 'closed', closed_by = p_seller, closed_at = greatest(p_at, v_s.opened_at),
         expected_amount = v_expected, counted_amount = v_counted, difference = v_counted - v_expected,
         close_notes = nullif(btrim(coalesce(p_op->>'notes', '')), '')
   where id = v_s.id;
  perform set_config('app.allow_cash_close', 'off', true);

  perform private.log_audit(p_store, 'cash.close', 'cash_sessions', v_s.id::text,
    jsonb_build_object('expected', v_expected, 'counted', v_counted, 'difference', v_counted - v_expected,
                       'offline', true, 'seller_id', p_seller, 'device_id', p_device));
  return jsonb_build_object('result_id', v_s.id, 'issues', v_issues,
                            'extra', jsonb_build_object('expected', v_expected, 'counted', v_counted, 'difference', v_counted - v_expected));
end;
$$;

-- ---------------------------------------------------------------- Ingreso / egreso de efectivo
create or replace function private.offline_cash_movement(p_store uuid, p_device uuid, p_seller uuid, p_at timestamptz, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_type text := p_op->>'type';
  v_amt numeric := (p_op->>'amount')::numeric;
  v_desc text := btrim(coalesce(p_op->>'description', ''));
  v_issues jsonb := '[]'::jsonb;
  v_sid uuid;
begin
  if v_type is null or v_type not in ('income', 'expense') then raise exception 'Tipo de movimiento no válido' using errcode = '23514'; end if;
  if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, 2) or v_amt > 999999999 then raise exception 'Monto no válido' using errcode = '23514'; end if;
  if length(v_desc) < 3 or length(v_desc) > 300 then
    raise exception 'Describa el motivo del movimiento (3 a 300 caracteres)' using errcode = '23514';
  end if;
  if not (private.actor_can(p_store, p_seller, 'cash.operate') or private.actor_can(p_store, p_seller, 'cash.manage')) then
    v_issues := v_issues || jsonb_build_object('code', 'NOT_ALLOWED', 'permission', 'cash.operate');
  end if;
  v_sid := private.offline_cash_target(p_store, nullif(p_op->>'session_id', '')::uuid, p_seller);
  if v_sid is null then
    raise exception 'No hay caja abierta para registrar el movimiento' using errcode = 'P0001', hint = 'NO_CASH_SESSION';
  end if;
  perform 1 from public.cash_sessions where id = v_sid for update;
  if v_type = 'expense' and v_amt > private.cash_expected(v_sid) then
    v_issues := v_issues || jsonb_build_object('code', 'INSUFFICIENT_CASH', 'available', private.cash_expected(v_sid), 'amount', v_amt);
  end if;
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, client_op_id, created_by)
  values (p_store, v_sid, v_type, case when v_type = 'expense' then -v_amt else v_amt end, v_desc || ' (sin internet)',
          (p_op->>'op_id')::uuid, p_seller);
  perform private.log_audit(p_store, 'cash.' || v_type, 'cash_sessions', v_sid::text,
    jsonb_build_object('amount', v_amt, 'offline', true, 'seller_id', p_seller, 'device_id', p_device), v_desc);
  return jsonb_build_object('result_id', v_sid, 'issues', v_issues);
end;
$$;

-- ---------------------------------------------------------------- Abono de cliente
-- Se aplica a las facturas más antiguas (como en línea sin elegir facturas).
-- Si el saldo ya era menor (abonó en otra caja), se abona lo que debía y el
-- excedente queda marcado; si fue en efectivo, entra a la caja como ingreso
-- para que la caja cuadre y el administrador lo devuelva o lo aplique.
create or replace function private.offline_payment(p_store uuid, p_device uuid, p_seller uuid, p_at timestamptz, p_op jsonb, p_code text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_cust_id uuid := (p_op->>'customer_id')::uuid;
  v_amt numeric := (p_op->>'amount')::numeric;
  v_method text := p_op->>'method';
  v_ref text := nullif(btrim(coalesce(p_op->>'reference', '')), '');
  v_notes text := nullif(btrim(coalesce(p_op->>'notes', '')), '');
  v_bank uuid := nullif(p_op->>'bank_account_id', '')::uuid;
  v_issues jsonb := '[]'::jsonb;
  v_cust public.customers;
  v_balance numeric;
  v_open numeric;
  v_apply numeric;
  v_excess numeric;
  v_sid uuid;
  v_num bigint;
  v_id uuid;
  v_rest numeric;
  v_take numeric;
  v_rec record;
begin
  if v_cust_id is null then raise exception 'Abono incompleto' using errcode = '22023'; end if;
  if v_method is null or v_method not in ('cash', 'card', 'transfer') then raise exception 'Forma de pago no válida' using errcode = '23514'; end if;
  if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, 2) or v_amt > 999999999 then raise exception 'Monto del abono no válido' using errcode = '23514'; end if;
  if length(coalesce(v_ref, '')) > 100 or length(coalesce(v_notes, '')) > 500 then
    raise exception 'Referencia o notas demasiado largas' using errcode = '23514';
  end if;
  if v_method = 'cash' then v_bank := null; end if;
  if v_bank is not null and not exists (select 1 from public.bank_accounts a where a.id = v_bank and a.store_id = p_store) then
    raise exception 'Cuenta bancaria no válida' using errcode = '23514';
  end if;
  select * into v_cust from public.customers c where c.id = v_cust_id and c.store_id = p_store;
  if not found then raise exception 'Cliente no encontrado' using errcode = 'P0002'; end if;
  if not private.actor_can(p_store, p_seller, 'payments.create') then
    v_issues := v_issues || jsonb_build_object('code', 'NOT_ALLOWED', 'permission', 'payments.create');
  end if;

  v_sid := private.offline_cash_target(p_store, nullif(p_op->>'cash_session_id', '')::uuid, p_seller);
  if v_method = 'cash' and v_sid is null then
    raise exception 'No hay caja abierta para el abono en efectivo' using errcode = 'P0001', hint = 'NO_CASH_SESSION';
  end if;

  select a.balance into v_balance from public.customer_accounts a where a.customer_id = v_cust_id for update;
  v_balance := coalesce(v_balance, 0);
  select coalesce(sum(r.balance), 0) into v_open from public.receivables r where r.customer_id = v_cust_id and r.status = 'open';
  v_apply := greatest(least(v_amt, v_open, v_balance), 0);
  v_excess := v_amt - v_apply;

  if v_apply > 0 then
    v_num := private.next_number(p_store, 'payment');
    insert into public.customer_payments (store_id, payment_number, client_op_id, customer_id, amount, method, reference, notes,
                                          cash_session_id, balance_before, balance_after, created_by, created_at, bank_account_id,
                                          offline_code, offline_device_id)
    values (p_store, v_num, (p_op->>'op_id')::uuid, v_cust_id, v_apply, v_method, v_ref, v_notes,
            v_sid, v_balance, v_balance - v_apply, p_seller, p_at, v_bank, p_code, p_device)
    returning id into v_id;

    perform set_config('app.allow_receivable_update', 'on', true);
    v_rest := v_apply;
    for v_rec in
      select r.id, r.balance from public.receivables r
       where r.customer_id = v_cust_id and r.status = 'open'
       order by r.due_date nulls last, r.created_at, r.id
       for update
    loop
      exit when v_rest <= 0;
      v_take := least(v_rest, v_rec.balance);
      insert into public.payment_allocations (store_id, payment_id, receivable_id, amount) values (p_store, v_id, v_rec.id, v_take);
      update public.receivables
         set paid_amount = paid_amount + v_take,
             status = case when paid_amount + v_take = original_amount then 'paid' else 'open' end
       where id = v_rec.id;
      v_rest := v_rest - v_take;
    end loop;
    perform set_config('app.allow_receivable_update', 'off', true);

    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id, description)
    values (p_store, v_cust_id, 'payment', -v_apply, v_id, 'Abono R-' || lpad(v_num::text, 6, '0') || ' (' || p_code || ')');
    if v_method = 'cash' then
      insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
      values (p_store, v_sid, 'customer_payment', v_apply,
              left('Abono R-' || lpad(v_num::text, 6, '0') || ' (' || p_code || ') · ' || v_cust.full_name, 300), 'customer_payment', v_id);
    end if;
    perform private.log_audit(p_store, 'payment.offline', 'customer_payments', v_id::text,
      jsonb_build_object('number', v_num, 'receipt', p_code, 'customer_id', v_cust_id, 'amount', v_apply, 'method', v_method,
                         'seller_id', p_seller, 'device_id', p_device));
  end if;

  if v_excess > 0 then
    v_issues := v_issues || jsonb_build_object('code', case when v_apply > 0 then 'OVERPAYMENT' else 'NO_BALANCE' end,
                                               'amount', v_amt, 'applied', v_apply, 'excess', v_excess, 'method', v_method);
    if v_method = 'cash' then
      insert into public.cash_movements (store_id, session_id, movement_type, amount, description, created_by)
      values (p_store, v_sid, 'income', v_excess,
              left('Excedente de abono sin internet ' || p_code || ' · ' || v_cust.full_name || ' (revisar)', 300), p_seller);
    end if;
  end if;

  return jsonb_build_object('result_id', v_id, 'issues', v_issues,
                            'extra', jsonb_build_object('payment_number', v_num, 'applied', v_apply, 'balance_after', v_balance - v_apply));
end;
$$;

-- ---------------------------------------------------------------- Envío
-- Recibe UNA operación de caja o abono hecha sin internet (las ventas se delegan
-- a sync_offline_sale). Idempotente por op_id.
create or replace function public.sync_offline_op(p_store_id uuid, p_device_token text, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  d public.pos_devices;
  v_op public.offline_ops;
  v_kind text;
  v_id uuid;
  v_seller uuid;
  v_at timestamptz;
  v_code text;
  v_res jsonb;
  v_issues jsonb := '[]'::jsonb;
  v_status text;
  v_error text;
begin
  if jsonb_typeof(p_op) is distinct from 'object' then raise exception 'Operación no válida' using errcode = '22023'; end if;
  v_kind := p_op->>'kind';
  if v_kind = 'sale' then return public.sync_offline_sale(p_store_id, p_device_token, p_op); end if;
  if v_kind is null or v_kind not in ('cash_open', 'cash_close', 'payment', 'cash_movement') then
    raise exception 'Tipo de operación no válido' using errcode = '22023';
  end if;
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_uid and m.active) then
    raise exception 'Sin acceso a este establecimiento' using errcode = '42501';
  end if;
  d := private.device_by_token(p_store_id, p_device_token);
  perform 1 from public.pos_devices where id = d.id for update;
  if d.invoice_series is null then
    raise exception 'Este equipo no tiene serie de factura' using errcode = 'P0001', hint = 'NO_SERIES';
  end if;
  begin
    v_id := (p_op->>'op_id')::uuid;
    v_seller := (p_op->>'seller_id')::uuid;
    v_at := (p_op->>'occurred_at')::timestamptz;
  exception when others then
    raise exception 'Operación no válida' using errcode = '22023';
  end;
  if v_id is null or v_seller is null or v_at is null then raise exception 'Operación incompleta' using errcode = '22023'; end if;

  select * into v_op from public.offline_ops o where o.id = v_id;
  if found then
    if v_op.store_id <> p_store_id or v_op.device_id <> d.id or v_op.kind <> v_kind then
      raise exception 'Operación no válida' using errcode = '42501';
    end if;
    return jsonb_build_object('status', v_op.status, 'result_id', v_op.result_id, 'invoice_code', v_op.invoice_code,
                              'issues', v_op.issues, 'error', v_op.error, 'existing', true);
  end if;

  if v_kind = 'payment' then
    v_code := p_op->>'receipt_code';
    if v_code is null or v_code !~ ('^' || d.invoice_series || '-R[0-9]{6,9}$') then
      raise exception 'Número de recibo no válido para este equipo' using errcode = '22023';
    end if;
  end if;
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_seller) then
    raise exception 'La persona no pertenece a este establecimiento' using errcode = '42501';
  end if;
  if v_at > now() + interval '5 minutes' then
    v_issues := v_issues || jsonb_build_object('code', 'CLOCK_AHEAD', 'device_time', v_at);
    v_at := now();
  elsif v_at < now() - interval '60 days' then
    v_issues := v_issues || jsonb_build_object('code', 'OLD_OPERATION', 'device_time', v_at);
  end if;

  begin
    v_res := case v_kind
      when 'cash_open' then private.offline_cash_open(p_store_id, d.id, v_seller, v_at, p_op)
      when 'cash_close' then private.offline_cash_close(p_store_id, d.id, v_seller, v_at, p_op)
      when 'cash_movement' then private.offline_cash_movement(p_store_id, d.id, v_seller, v_at, p_op)
      else private.offline_payment(p_store_id, d.id, v_seller, v_at, p_op, v_code)
    end;
    v_issues := v_issues || coalesce(v_res->'issues', '[]'::jsonb);
    v_status := case when jsonb_array_length(v_issues) > 0 then 'review' else 'applied' end;
  exception when sqlstate '23514' or sqlstate 'P0001' or sqlstate '22023' or sqlstate '22P02' or sqlstate '42501'
                 or sqlstate '23503' or sqlstate 'P0002' or sqlstate '23505' then
    v_status := 'rejected';
    v_error := sqlerrm;
    v_res := null;
  end;

  insert into public.offline_ops (id, store_id, device_id, kind, seller_id, synced_by, occurred_at, status, issues, error,
                                  result_id, invoice_code, payload)
  values (v_id, p_store_id, d.id, v_kind, v_seller, v_uid, v_at, v_status, v_issues, v_error,
          nullif(v_res->>'result_id', '')::uuid, v_code, p_op);
  update public.pos_devices set last_used_at = now() where id = d.id;
  if v_status = 'rejected' then
    perform private.log_audit(p_store_id, 'offline.rejected', 'offline_ops', v_id::text,
      jsonb_build_object('kind', v_kind, 'seller_id', v_seller, 'device_id', d.id, 'error', v_error));
  end if;

  return jsonb_build_object('status', v_status, 'result_id', v_res->>'result_id', 'invoice_code', v_code,
                            'issues', v_issues, 'error', v_error, 'extra', coalesce(v_res->'extra', '{}'::jsonb), 'existing', false);
end;
$$;

-- Último recibo emitido sin internet con la serie (para que el equipo no repita números tras reinstalarse).
create or replace function private.series_last_receipt(p_store uuid, p_series text)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(max(substring(o.invoice_code from '-R([0-9]+)$')::bigint), 0)
    from public.offline_ops o
   where o.store_id = p_store and o.kind = 'payment' and p_series is not null and o.invoice_code like p_series || '-R%'
$$;

-- La descarga trae también el último recibo sin internet y el fondo de las cajas abiertas.
create or replace function public.device_snapshot(p_store_id uuid, p_device_token text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  d public.pos_devices;
  v_uid uuid := (select auth.uid());
begin
  -- Quien descarga debe ser miembro activo de la tienda, desde un equipo autorizado.
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_uid and m.active) then
    raise exception 'Sin acceso a este establecimiento' using errcode = '42501';
  end if;
  d := private.device_by_token(p_store_id, p_device_token);
  update public.pos_devices set last_used_at = now()
   where id = d.id and (last_used_at is null or last_used_at < now() - interval '5 minutes');

  return jsonb_build_object(
    'generated_at', now(),
    'device', jsonb_build_object('id', d.id, 'name', d.name, 'invoice_series', d.invoice_series, 'register_id', d.register_id,
                                 'last_number', private.series_last_number(p_store_id, d.invoice_series),
                                 'last_receipt', private.series_last_receipt(p_store_id, d.invoice_series)),
    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'legal_name', s.legal_name, 'tax_id', s.tax_id, 'address', s.address,
                                        'phone', s.phone, 'currency_symbol', s.currency_symbol, 'currency_code', s.currency_code, 'timezone', s.timezone)
                from public.stores s where s.id = p_store_id),
    'settings', (select jsonb_build_object('allow_negative_stock', b.allow_negative_stock, 'max_discount_percent', b.max_discount_percent,
                                           'require_open_cash_for_sales', b.require_open_cash_for_sales, 'default_credit_days', b.default_credit_days,
                                           'ticket_paper_width', b.ticket_paper_width, 'ticket_header', b.ticket_header, 'ticket_footer', b.ticket_footer,
                                           'invoice_prefix', b.invoice_prefix, 'session_idle_minutes', b.session_idle_minutes,
                                           'default_card_account_id', b.default_card_account_id, 'default_transfer_account_id', b.default_transfer_account_id)
                   from public.business_settings b where b.store_id = p_store_id),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', p.id, 'name', p.name, 'sku', p.sku, 'barcode', p.barcode, 'track_inventory', p.track_inventory,
                    'min_stock', p.min_stock, 'base_unit_symbol', u.symbol, 'category_name', c.name, 'image_path', p.image_path,
                    'quantity', coalesce(ib.quantity, 0)) order by p.name)
                  from public.products p
                  join public.units u on u.id = p.base_unit_id
                  left join public.categories c on c.id = p.category_id
                  left join public.inventory_balances ib on ib.product_id = p.id
                 where p.store_id = p_store_id and p.active), '[]'::jsonb),
    'presentations', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', pu.id, 'product_id', pu.product_id, 'name', pu.name, 'factor', pu.factor, 'price', pu.price,
                    'allows_fraction', pu.allows_fraction, 'is_base', pu.is_base, 'barcode', pu.barcode, 'sort_order', pu.sort_order)
                    order by pu.product_id, pu.is_base desc, pu.sort_order)
                  from public.product_units pu join public.products p on p.id = pu.product_id
                 where pu.store_id = p_store_id and pu.active and p.active), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'id_number', c.id_number, 'credit_limit', c.credit_limit,
                    'credit_days', c.credit_days, 'credit_blocked', c.credit_blocked, 'balance', coalesce(a.balance, 0)) order by c.full_name)
                  from public.customers c left join public.customer_accounts a on a.customer_id = c.id
                 where c.store_id = p_store_id and c.active), '[]'::jsonb),
    'receivables', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', r.id, 'customer_id', r.customer_id, 'sale_id', r.sale_id, 'invoice_code', s.invoice_code,
                    'original_amount', r.original_amount, 'balance', r.balance, 'due_date', r.due_date, 'created_at', r.created_at)
                    order by r.customer_id, r.created_at)
                  from public.receivables r join public.sales s on s.id = r.sale_id
                 where r.store_id = p_store_id and r.status = 'open' and r.balance > 0), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
                    'member_id', m.id, 'user_id', m.user_id, 'full_name', coalesce(nullif(pr.full_name, ''), 'Sin nombre'),
                    'is_admin', (r.code = 'admin' and r.is_system), 'is_owner', m.is_owner,
                    'permissions', coalesce((select jsonb_agg(rp.permission_code order by rp.permission_code)
                                             from public.role_permissions rp where rp.role_id = m.role_id), '[]'::jsonb))
                    order by m.is_owner desc, pr.full_name)
                  from public.store_members m join public.profiles pr on pr.id = m.user_id join public.roles r on r.id = m.role_id
                 where m.store_id = p_store_id and m.active), '[]'::jsonb),
    -- Cajas abiertas ahora (para seguir vendiendo en la misma caja si se va el internet).
    'open_sessions', coalesce((select jsonb_agg(jsonb_build_object('id', cs.id, 'register_id', cs.register_id, 'opened_by', cs.opened_by,
                    'opened_at', cs.opened_at, 'opening_amount', cs.opening_amount))
                  from public.cash_sessions cs where cs.store_id = p_store_id and cs.status = 'open'), '[]'::jsonb),
    'registers', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
                  from public.cash_registers r where r.store_id = p_store_id and r.active), '[]'::jsonb),
    'bank_accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'bank_name', a.bank_name,
                    'accepts_card', a.accepts_card, 'accepts_transfer', a.accepts_transfer) order by a.name)
                  from public.bank_accounts a where a.store_id = p_store_id and a.active), '[]'::jsonb)
  );
end;
$$;

revoke all on function private.offline_session(uuid, uuid) from public, anon, authenticated;
revoke all on function private.offline_cash_target(uuid, uuid, uuid) from public, anon, authenticated;
revoke all on function private.offline_cash_open(uuid, uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function private.offline_cash_close(uuid, uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function private.offline_cash_movement(uuid, uuid, uuid, timestamptz, jsonb) from public, anon, authenticated;
revoke all on function private.offline_payment(uuid, uuid, uuid, timestamptz, jsonb, text) from public, anon, authenticated;
revoke all on function private.series_last_receipt(uuid, text) from public, anon, authenticated;
revoke all on function public.sync_offline_op(uuid, text, jsonb) from public, anon;
grant execute on function public.sync_offline_op(uuid, text, jsonb) to authenticated;
