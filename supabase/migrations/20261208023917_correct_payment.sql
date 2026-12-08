-- =====================================================================
-- Corregir un abono
--
-- Un abono registrado nunca se modifica (es un documento). «Corregir» hace,
-- en una sola transacción y con el mismo criterio que «Editar venta»:
--   1. anula el abono original: su monto vuelve a la deuda del cliente
--      (y el efectivo sale de la caja abierta / el banco se revierte)
--   2. registra el abono corregido con número nuevo, enlazado al original
--      (replaces_payment_id) y con la fecha del original, para que el
--      reporte de su día muestre el monto correcto
--   3. lo aplica primero a las mismas facturas del original; si es mayor,
--      el resto va a las facturas pendientes más antiguas
-- Candados: permisos de anular y registrar abonos, motivo obligatorio,
-- solo abonos de los últimos 30 días, no supera la deuda, reintentos con
-- el mismo identificador no duplican nada, bitácora con antes y después.
-- =====================================================================

alter table public.customer_payments add column replaces_payment_id uuid;
alter table public.customer_payments
  add constraint customer_payments_replaces_fk foreign key (replaces_payment_id) references public.customer_payments(id),
  add constraint customer_payments_replaces_unique unique (replaces_payment_id);

-- Al insertar el abono corregido, la función fija el enlace y la fecha del
-- original mediante variables de la transacción (nadie más las usa).
create or replace function private.tg_payment_correction()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_rep text := current_setting('app.correct_replaces', true);
  v_at text := current_setting('app.correct_created_at', true);
begin
  if coalesce(v_rep, '') <> '' then
    new.replaces_payment_id := v_rep::uuid;
    if coalesce(v_at, '') <> '' then new.created_at := v_at::timestamptz; end if;
  else
    new.replaces_payment_id := null;
  end if;
  return new;
end;
$$;
revoke all on function private.tg_payment_correction() from public, anon, authenticated;
create trigger customer_payments_correction before insert on public.customer_payments
  for each row execute function private.tg_payment_correction();

create or replace function public.correct_customer_payment(
  p_store_id uuid,
  p_payment_id uuid,
  p_client_op_id uuid,
  p_amount numeric,
  p_method text,
  p_reason text,
  p_bank_account_id uuid default null,
  p_reference text default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_window constant interval := interval '30 days';
  v_reason text := btrim(coalesce(p_reason, ''));
  v_orig public.customer_payments;
  v_dup public.customer_payments;
  v_next public.customer_payments;
  v_allocs jsonb := '[]'::jsonb;
  v_rest numeric;
  v_apply numeric;
  v_rec record;
  v_seen uuid[] := '{}';
  v_res jsonb;
begin
  perform private.require_permission(p_store_id, 'payments.void');
  perform private.require_permission(p_store_id, 'payments.create');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  if length(v_reason) < 3 then raise exception 'Indique el motivo de la corrección' using errcode = '23514'; end if;
  if length(v_reason) > 300 then raise exception 'El motivo es demasiado largo (máx. 300 caracteres)' using errcode = '23514'; end if;

  -- Reintento: devuelve la corrección ya registrada.
  select * into v_dup from public.customer_payments p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
  if found then
    if v_dup.replaces_payment_id is distinct from p_payment_id then
      raise exception 'Operación duplicada' using errcode = '23505';
    end if;
    return jsonb_build_object('payment_id', v_dup.id, 'payment_number', v_dup.payment_number, 'existing', true);
  end if;

  select * into v_orig from public.customer_payments p where p.id = p_payment_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Abono no encontrado' using errcode = 'P0002'; end if;
  if v_orig.status <> 'applied' then
    select * into v_next from public.customer_payments p where p.replaces_payment_id = v_orig.id;
    if found then
      raise exception 'Este abono ya fue corregido. Corrija el vigente (R-%)', lpad(v_next.payment_number::text, 6, '0')
        using errcode = 'P0001', hint = 'PAYMENT_ALREADY_CORRECTED';
    end if;
    raise exception 'El abono está anulado y no se puede corregir' using errcode = 'P0001', hint = 'PAYMENT_VOIDED';
  end if;
  if v_orig.created_at < now() - v_window then
    raise exception 'Solo se pueden corregir abonos de los últimos 30 días' using errcode = 'P0001', hint = 'PAYMENT_TOO_OLD';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Monto del abono no válido' using errcode = '23514';
  end if;
  if p_amount = v_orig.amount and p_method = v_orig.method
     and coalesce(p_bank_account_id, v_orig.bank_account_id) is not distinct from v_orig.bank_account_id
     and nullif(btrim(coalesce(p_reference, '')), '') is not distinct from v_orig.reference then
    raise exception 'No hay cambios que guardar' using errcode = 'P0001', hint = 'NO_CHANGES';
  end if;

  -- 1) Anular el original (devuelve el monto a la deuda; efectivo y banco se revierten).
  perform public.void_customer_payment(p_store_id, v_orig.id, 'Corregido: ' || v_reason);

  -- 2) Repartir el abono corregido: primero las facturas del original.
  v_rest := p_amount;
  for v_rec in
    select r.id, r.balance from public.payment_allocations pa
      join public.receivables r on r.id = pa.receivable_id
     where pa.payment_id = v_orig.id and r.status = 'open'
     order by r.due_date nulls last, r.created_at, r.id
  loop
    exit when v_rest <= 0;
    v_apply := least(v_rest, v_rec.balance);
    if v_apply > 0 then
      v_allocs := v_allocs || jsonb_build_array(jsonb_build_object('receivable_id', v_rec.id, 'amount', v_apply));
      v_rest := v_rest - v_apply;
    end if;
    v_seen := v_seen || v_rec.id;
  end loop;
  for v_rec in
    select r.id, r.balance from public.receivables r
     where r.customer_id = v_orig.customer_id and r.store_id = p_store_id and r.status = 'open' and r.id <> all(v_seen)
     order by r.due_date nulls last, r.created_at, r.id
  loop
    exit when v_rest <= 0;
    v_apply := least(v_rest, v_rec.balance);
    if v_apply > 0 then
      v_allocs := v_allocs || jsonb_build_array(jsonb_build_object('receivable_id', v_rec.id, 'amount', v_apply));
      v_rest := v_rest - v_apply;
    end if;
  end loop;
  if v_rest > 0 then
    raise exception 'El abono (%) supera lo que debe el cliente (%)', p_amount, p_amount - v_rest
      using errcode = 'P0001', hint = 'AMOUNT_EXCEEDS_BALANCE';
  end if;

  -- 3) Registrar el corregido, enlazado y con la fecha del original.
  perform set_config('app.correct_replaces', v_orig.id::text, true);
  perform set_config('app.correct_created_at', v_orig.created_at::text, true);
  v_res := public.register_customer_payment(p_store_id, p_client_op_id, v_orig.customer_id, p_amount, p_method,
                                            p_reference, v_orig.notes, v_allocs, p_bank_account_id);
  perform set_config('app.correct_replaces', '', true);
  perform set_config('app.correct_created_at', '', true);

  perform private.log_audit(p_store_id, 'payment.correct', 'customer_payments', v_res->>'payment_id',
    jsonb_build_object(
      'before', jsonb_build_object('number', v_orig.payment_number, 'amount', v_orig.amount, 'method', v_orig.method, 'date', v_orig.created_at),
      'after', jsonb_build_object('number', (v_res->>'payment_number')::bigint, 'amount', p_amount, 'method', p_method)),
    v_reason);

  return jsonb_build_object('payment_id', (v_res->>'payment_id')::uuid, 'payment_number', (v_res->>'payment_number')::bigint,
                            'previous_number', v_orig.payment_number, 'previous_amount', v_orig.amount, 'existing', false);
end;
$$;
revoke all on function public.correct_customer_payment(uuid, uuid, uuid, numeric, text, text, uuid, text) from public, anon;
grant execute on function public.correct_customer_payment(uuid, uuid, uuid, numeric, text, text, uuid, text) to authenticated;
