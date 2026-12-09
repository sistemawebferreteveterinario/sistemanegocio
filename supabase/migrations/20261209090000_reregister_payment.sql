-- =====================================================================
-- Volver a registrar un abono anulado
--
-- El abono anulado queda como historial (no se imprime). «Volver a
-- registrar» crea un abono nuevo, con recibo nuevo y fecha de hoy (el
-- dinero entra hoy), enlazado al anulado con replaces_payment_id: así
-- cada anulado se puede volver a registrar una sola vez (índice único).
-- Usa register_customer_payment, que valida permisos, monto, deuda, caja
-- y banco. Reintentos con el mismo identificador no duplican nada.
-- =====================================================================

create or replace function public.reregister_customer_payment(
  p_store_id uuid,
  p_payment_id uuid,
  p_client_op_id uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null,
  p_notes text default null,
  p_allocations jsonb default null,
  p_bank_account_id uuid default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_orig public.customer_payments;
  v_dup public.customer_payments;
  v_next public.customer_payments;
  v_res jsonb;
begin
  perform private.require_permission(p_store_id, 'payments.create');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  -- Reintento: devuelve el abono ya registrado.
  select * into v_dup from public.customer_payments p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
  if found then
    if v_dup.replaces_payment_id is distinct from p_payment_id then
      raise exception 'Operación duplicada' using errcode = '23505';
    end if;
    return jsonb_build_object('payment_id', v_dup.id, 'payment_number', v_dup.payment_number,
                              'balance_after', v_dup.balance_after, 'existing', true);
  end if;

  select * into v_orig from public.customer_payments p where p.id = p_payment_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Abono no encontrado' using errcode = 'P0002'; end if;
  if v_orig.status <> 'voided' then
    raise exception 'Solo se vuelve a registrar un abono anulado' using errcode = 'P0001', hint = 'PAYMENT_NOT_VOIDED';
  end if;
  select * into v_next from public.customer_payments p where p.replaces_payment_id = v_orig.id;
  if found then
    raise exception 'Este abono ya se volvió a registrar (R-%)', lpad(v_next.payment_number::text, 6, '0')
      using errcode = 'P0001', hint = 'PAYMENT_ALREADY_REREGISTERED';
  end if;

  perform set_config('app.correct_replaces', v_orig.id::text, true);
  perform set_config('app.correct_created_at', '', true);
  v_res := public.register_customer_payment(p_store_id, p_client_op_id, v_orig.customer_id, p_amount, p_method,
                                            p_reference, p_notes, p_allocations, p_bank_account_id);
  perform set_config('app.correct_replaces', '', true);

  perform private.log_audit(p_store_id, 'payment.reregister', 'customer_payments', v_res->>'payment_id',
    jsonb_build_object('voided_number', v_orig.payment_number, 'voided_amount', v_orig.amount,
                       'number', (v_res->>'payment_number')::bigint, 'amount', p_amount, 'method', p_method),
    null);
  return v_res;
end;
$$;
revoke all on function public.reregister_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.reregister_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb, uuid) to authenticated;
