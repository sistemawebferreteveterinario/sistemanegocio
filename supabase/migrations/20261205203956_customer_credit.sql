-- =====================================================================
-- Fase 4 · Clientes, créditos, abonos y estados de cuenta
--   * v_customer_list: clientes con saldo, facturas pendientes y mora.
--   * register_customer_payment: abono transaccional e idempotente,
--     aplicado a las facturas más antiguas (o a las indicadas).
--   * void_customer_payment: anulación con reversión de facturas, saldo
--     y efectivo.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Listado de clientes con saldo y mora (respeta RLS del usuario)
-- ---------------------------------------------------------------------
create or replace view public.v_customer_list
with (security_invoker = true)
as
select
  c.id, c.store_id, c.full_name, c.phone, c.address, c.id_number, c.credit_limit, c.credit_days,
  c.credit_blocked, c.active, c.notes, c.created_at,
  coalesce(a.balance, 0)::numeric(14,2) as balance,
  greatest(c.credit_limit - coalesce(a.balance, 0), 0)::numeric(14,2) as available_credit,
  coalesce(r.open_count, 0)::integer as open_invoices,
  coalesce(r.overdue_amount, 0)::numeric(14,2) as overdue_amount,
  r.oldest_due_date,
  r.oldest_due_date is not null
    and r.oldest_due_date < (now() at time zone coalesce(s.timezone, 'America/Managua'))::date as is_overdue
from public.customers c
join public.stores s on s.id = c.store_id
left join public.customer_accounts a on a.customer_id = c.id
left join lateral (
  select count(*) as open_count,
         sum(x.balance) filter (where x.due_date < (now() at time zone coalesce(s.timezone, 'America/Managua'))::date) as overdue_amount,
         min(x.due_date) as oldest_due_date
    from public.receivables x
   where x.customer_id = c.id and x.status = 'open'
) r on true;

grant select on public.v_customer_list to authenticated;
revoke all on public.v_customer_list from anon;

-- ---------------------------------------------------------------------
-- Registrar abono
-- p_allocations (opcional): [{ receivable_id, amount }]. Si se omite, el
-- abono se aplica a las facturas abiertas más antiguas (por vencimiento).
-- ---------------------------------------------------------------------
create or replace function public.register_customer_payment(
  p_store_id uuid,
  p_client_op_id uuid,
  p_customer_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null,
  p_notes text default null,
  p_allocations jsonb default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_pay public.customer_payments;
  v_cust public.customers;
  v_balance numeric;
  v_open numeric;
  v_session uuid;
  v_num bigint;
  v_id uuid;
  v_rest numeric;
  v_apply numeric;
  v_rec record;
  v_alloc jsonb;
  v_rid uuid;
  v_amt numeric;
  v_sum numeric := 0;
  v_after numeric;
begin
  perform private.require_permission(p_store_id, 'payments.create');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  -- Idempotencia
  select * into v_pay from public.customer_payments p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
  if found then
    return jsonb_build_object('payment_id', v_pay.id, 'payment_number', v_pay.payment_number,
                              'balance_after', v_pay.balance_after, 'existing', true);
  end if;

  if p_method is null or p_method not in ('cash','card','transfer') then
    raise exception 'Forma de pago no válida' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Monto del abono no válido' using errcode = '23514';
  end if;
  if length(coalesce(p_reference, '')) > 100 or length(coalesce(p_notes, '')) > 500 then
    raise exception 'Referencia o notas demasiado largas' using errcode = '23514';
  end if;

  select * into v_cust from public.customers c where c.id = p_customer_id and c.store_id = p_store_id;
  if not found then raise exception 'Cliente no encontrado' using errcode = 'P0002'; end if;

  -- Bloquea la cuenta del cliente para serializar abonos/ventas simultáneos.
  select a.balance into v_balance from public.customer_accounts a where a.customer_id = p_customer_id for update;
  v_balance := coalesce(v_balance, 0);
  select coalesce(sum(r.balance), 0) into v_open from public.receivables r
   where r.customer_id = p_customer_id and r.status = 'open';
  if v_open <= 0 or v_balance <= 0 then
    raise exception 'El cliente no tiene saldo pendiente' using errcode = 'P0001', hint = 'NO_BALANCE';
  end if;
  if p_amount > least(v_open, v_balance) then
    raise exception 'El abono (%) supera el saldo pendiente (%)', p_amount, least(v_open, v_balance)
      using errcode = 'P0001', hint = 'AMOUNT_EXCEEDS_BALANCE';
  end if;

  if p_method = 'cash' then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = v_uid and s.status = 'open';
    if v_session is null then
      raise exception 'Abra su caja para recibir abonos en efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  else
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = v_uid and s.status = 'open';
  end if;

  v_num := private.next_number(p_store_id, 'payment');
  v_after := v_balance - p_amount;
  insert into public.customer_payments (store_id, payment_number, client_op_id, customer_id, amount, method, reference,
                                        notes, cash_session_id, balance_before, balance_after, created_by)
  values (p_store_id, v_num, p_client_op_id, p_customer_id, p_amount, p_method,
          nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''),
          v_session, v_balance, v_after, v_uid)
  returning id into v_id;

  -- Aplicación a facturas ----------------------------------------------
  perform set_config('app.allow_receivable_update', 'on', true);
  if p_allocations is not null and jsonb_typeof(p_allocations) = 'array' and jsonb_array_length(p_allocations) > 0 then
    for v_alloc in select value from jsonb_array_elements(p_allocations) loop
      v_rid := nullif(v_alloc->>'receivable_id', '')::uuid;
      v_amt := (v_alloc->>'amount')::numeric;
      if v_amt is null or v_amt <= 0 or v_amt <> round(v_amt, 2) then
        raise exception 'Monto aplicado no válido' using errcode = '23514';
      end if;
      select r.id, r.balance into v_rec from public.receivables r
       where r.id = v_rid and r.customer_id = p_customer_id and r.store_id = p_store_id and r.status = 'open'
       for update;
      if not found then raise exception 'Factura pendiente no válida para este cliente' using errcode = '23514'; end if;
      if v_amt > v_rec.balance then
        raise exception 'El monto aplicado supera el saldo de la factura' using errcode = '23514';
      end if;
      insert into public.payment_allocations (store_id, payment_id, receivable_id, amount) values (p_store_id, v_id, v_rid, v_amt);
      update public.receivables
         set paid_amount = paid_amount + v_amt,
             status = case when paid_amount + v_amt = original_amount then 'paid' else 'open' end
       where id = v_rid;
      v_sum := v_sum + v_amt;
    end loop;
    if v_sum <> p_amount then
      raise exception 'La suma aplicada (%) no coincide con el abono (%)', v_sum, p_amount using errcode = '23514';
    end if;
  else
    v_rest := p_amount;
    for v_rec in
      select r.id, r.balance from public.receivables r
       where r.customer_id = p_customer_id and r.status = 'open'
       order by r.due_date nulls last, r.created_at, r.id
       for update
    loop
      exit when v_rest <= 0;
      v_apply := least(v_rest, v_rec.balance);
      insert into public.payment_allocations (store_id, payment_id, receivable_id, amount) values (p_store_id, v_id, v_rec.id, v_apply);
      update public.receivables
         set paid_amount = paid_amount + v_apply,
             status = case when paid_amount + v_apply = original_amount then 'paid' else 'open' end
       where id = v_rec.id;
      v_rest := v_rest - v_apply;
    end loop;
  end if;
  perform set_config('app.allow_receivable_update', 'off', true);

  insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id, description)
  values (p_store_id, p_customer_id, 'payment', -p_amount, v_id, 'Abono R-' || lpad(v_num::text, 6, '0'));

  if p_method = 'cash' then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'customer_payment', p_amount,
            'Abono R-' || lpad(v_num::text, 6, '0') || ' · ' || v_cust.full_name, 'customer_payment', v_id);
  end if;

  perform private.log_audit(p_store_id, 'payment.create', 'customer_payments', v_id::text,
    jsonb_build_object('number', v_num, 'customer_id', p_customer_id, 'amount', p_amount, 'method', p_method));

  return jsonb_build_object('payment_id', v_id, 'payment_number', v_num, 'balance_after', v_after, 'existing', false);
end;
$$;

-- ---------------------------------------------------------------------
-- Anular abono
-- ---------------------------------------------------------------------
create or replace function public.void_customer_payment(p_store_id uuid, p_payment_id uuid, p_reason text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_pay public.customer_payments;
  v_alloc record;
  v_session uuid;
begin
  perform private.require_permission(p_store_id, 'payments.void');
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo de la anulación' using errcode = '23514';
  end if;
  select * into v_pay from public.customer_payments p where p.id = p_payment_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Abono no encontrado' using errcode = 'P0002'; end if;
  if v_pay.status <> 'applied' then raise exception 'El abono ya está anulado' using errcode = 'P0001'; end if;

  perform 1 from public.customer_accounts a where a.customer_id = v_pay.customer_id for update;

  if v_pay.method = 'cash' then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open';
    if v_session is null then
      raise exception 'Abra su caja para registrar la devolución del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  end if;

  -- Revertir lo aplicado a cada factura (las facturas de ventas anuladas no se reabren).
  perform set_config('app.allow_receivable_update', 'on', true);
  for v_alloc in
    select pa.receivable_id, pa.amount from public.payment_allocations pa
     where pa.payment_id = v_pay.id order by pa.receivable_id
  loop
    update public.receivables
       set paid_amount = paid_amount - v_alloc.amount,
           status = case when status = 'voided' then 'voided' else 'open' end
     where id = v_alloc.receivable_id;
  end loop;
  perform set_config('app.allow_receivable_update', 'off', true);

  insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, payment_id, description)
  values (p_store_id, v_pay.customer_id, 'payment_void', v_pay.amount, v_pay.id,
          'Anulación abono R-' || lpad(v_pay.payment_number::text, 6, '0'));

  if v_pay.method = 'cash' then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'payment_void', -v_pay.amount,
            'Anulación abono R-' || lpad(v_pay.payment_number::text, 6, '0'), 'customer_payment', v_pay.id);
  end if;

  perform set_config('app.allow_document_void', 'on', true);
  update public.customer_payments
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason)
   where id = v_pay.id;
  perform set_config('app.allow_document_void', 'off', true);

  perform private.log_audit(p_store_id, 'payment.void', 'customer_payments', v_pay.id::text,
    jsonb_build_object('number', v_pay.payment_number, 'amount', v_pay.amount), btrim(p_reason));
end;
$$;

revoke all on function public.register_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb) from public, anon;
revoke all on function public.void_customer_payment(uuid, uuid, text) from public, anon;
grant execute on function public.register_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb) to authenticated;
grant execute on function public.void_customer_payment(uuid, uuid, text) to authenticated;
