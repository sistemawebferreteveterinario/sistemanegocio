-- =====================================================================
-- Fase 5 · Compras, proveedores y caja completa
--   * create_purchase: compra transaccional e idempotente; entra al
--     inventario por presentación y recalcula el costo promedio.
--     Opcionalmente se paga con el efectivo de la caja (egreso).
--   * void_purchase: anulación con reversión de inventario y de caja.
--   * register_cash_movement: ingresos y egresos de efectivo.
--   * get_cash_session: resumen de cualquier sesión (propia o con
--     cash.manage) para el historial de cierres.
-- =====================================================================

alter table public.purchases
  add column paid_from_cash  boolean not null default false,
  add column cash_session_id uuid,
  add constraint purchases_cash_session_fk foreign key (store_id, cash_session_id) references public.cash_sessions(store_id, id),
  add constraint purchases_cash_session_chk check (not paid_from_cash or cash_session_id is not null);

-- La referencia de los movimientos de caja admite compras.
alter table public.cash_movements drop constraint if exists cash_movements_reference_type_check;
alter table public.cash_movements add constraint cash_movements_reference_type_check
  check (reference_type is null or reference_type in ('sale','customer_payment','purchase'));

-- Efectivo esperado actual de una sesión.
create or replace function private.cash_expected(p_session uuid)
returns numeric
language sql stable security definer set search_path = ''
as $$
  select s.opening_amount + coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id), 0)
    from public.cash_sessions s where s.id = p_session
$$;
revoke all on function private.cash_expected(uuid) from public;

-- =====================================================================
-- Registrar compra
-- p_items: [{ product_unit_id, quantity, unit_cost }]  (costo por presentación)
-- =====================================================================
create or replace function public.create_purchase(
  p_store_id uuid,
  p_client_op_id uuid,
  p_items jsonb,
  p_supplier_id uuid default null,
  p_document_number text default null,
  p_purchase_date date default null,
  p_notes text default null,
  p_paid_from_cash boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_p public.purchases;
  v_item jsonb;
  v_row record;
  v_idx integer := 0;
  v_qty numeric;
  v_cost numeric;
  v_line numeric;
  v_total numeric := 0;
  v_lines jsonb := '[]'::jsonb;
  v_l jsonb;
  v_date date;
  v_today date := private.store_today(p_store_id);
  v_supplier text;
  v_session uuid;
  v_num bigint;
  v_code text;
  v_id uuid;
begin
  perform private.require_permission(p_store_id, 'purchases.manage');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  select * into v_p from public.purchases p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
  if found then
    return jsonb_build_object('purchase_id', v_p.id, 'purchase_number', v_p.purchase_number, 'total', v_p.total, 'existing', true);
  end if;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La compra no tiene productos' using errcode = '23514';
  end if;
  if jsonb_array_length(p_items) > 300 then
    raise exception 'Demasiadas líneas en una sola compra (máx. 300)' using errcode = '23514';
  end if;

  v_date := coalesce(p_purchase_date, v_today);
  if v_date > v_today then raise exception 'La fecha de compra no puede ser futura' using errcode = '23514'; end if;
  if v_date < v_today - 366 then raise exception 'La fecha de compra es demasiado antigua' using errcode = '23514'; end if;
  if length(coalesce(p_document_number, '')) > 60 or length(coalesce(p_notes, '')) > 1000 then
    raise exception 'Número de documento o notas demasiado largos' using errcode = '23514';
  end if;

  if p_supplier_id is not null then
    select s.name into v_supplier from public.suppliers s where s.id = p_supplier_id and s.store_id = p_store_id and s.active;
    if not found then raise exception 'Proveedor no válido o inactivo' using errcode = '23514'; end if;
  end if;

  for v_item in select value from jsonb_array_elements(p_items) loop
    v_idx := v_idx + 1;
    v_qty := (v_item->>'quantity')::numeric;
    v_cost := (v_item->>'unit_cost')::numeric;
    if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 4) then
      raise exception 'Línea %: cantidad no válida', v_idx using errcode = '23514';
    end if;
    if v_cost is null or v_cost < 0 or v_cost <> round(v_cost, 4) then
      raise exception 'Línea %: costo no válido', v_idx using errcode = '23514';
    end if;
    select pu.id, pu.product_id, pu.name as unit_name, pu.factor, pu.allows_fraction, pu.active as pu_active,
           p.name as product_name, p.active as p_active, p.track_inventory
      into v_row
      from public.product_units pu join public.products p on p.id = pu.product_id
     where pu.id = nullif(v_item->>'product_unit_id', '')::uuid and pu.store_id = p_store_id;
    if not found then raise exception 'Línea %: producto no disponible', v_idx using errcode = '23514'; end if;
    if not (v_row.pu_active and v_row.p_active) then
      raise exception '«%» (%) está inactivo', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;
    if not v_row.track_inventory then
      raise exception '«%» no controla inventario; no se registra en compras', v_row.product_name using errcode = '23514';
    end if;
    if not v_row.allows_fraction and v_qty <> trunc(v_qty) then
      raise exception '«%» por % no admite cantidades fraccionadas', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;
    v_line := round(v_qty * v_cost, 2);
    v_total := v_total + v_line;
    v_lines := v_lines || jsonb_build_object('line_no', v_idx, 'product_id', v_row.product_id, 'product_unit_id', v_row.id,
      'product_name', v_row.product_name, 'unit_name', v_row.unit_name, 'quantity', v_qty, 'factor', v_row.factor,
      'base_qty', round(v_qty * v_row.factor, 4), 'unit_cost', v_cost, 'line_total', v_line);
  end loop;

  if coalesce(p_paid_from_cash, false) then
    if not private.has_any_permission(p_store_id, array['cash.operate','cash.manage']) then
      raise exception 'No tiene permiso para pagar con el efectivo de caja' using errcode = '42501';
    end if;
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = v_uid and s.status = 'open';
    if v_session is null then
      raise exception 'Abra su caja para pagar la compra en efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
    if v_total > private.cash_expected(v_session) then
      raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
        using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
    end if;
  end if;

  v_num := private.next_number(p_store_id, 'purchase');
  v_code := 'C-' || lpad(v_num::text, 6, '0');
  insert into public.purchases (store_id, purchase_number, client_op_id, supplier_id, document_number, purchase_date,
                                total, notes, created_by, paid_from_cash, cash_session_id)
  values (p_store_id, v_num, p_client_op_id, p_supplier_id, nullif(btrim(coalesce(p_document_number, '')), ''), v_date,
          v_total, nullif(btrim(coalesce(p_notes, '')), ''), v_uid, coalesce(p_paid_from_cash, false), v_session)
  returning id into v_id;

  for v_l in select value from jsonb_array_elements(v_lines) loop
    insert into public.purchase_items (store_id, purchase_id, line_no, product_id, product_unit_id, product_name, unit_name,
                                       quantity, unit_factor, base_quantity, unit_cost, line_total)
    values (p_store_id, v_id, (v_l->>'line_no')::int, (v_l->>'product_id')::uuid, (v_l->>'product_unit_id')::uuid,
            v_l->>'product_name', v_l->>'unit_name', (v_l->>'quantity')::numeric, (v_l->>'factor')::numeric,
            (v_l->>'base_qty')::numeric, (v_l->>'unit_cost')::numeric, (v_l->>'line_total')::numeric);
  end loop;

  -- Entradas al kardex (costo por unidad base), en orden de producto.
  for v_l in select value from jsonb_array_elements(v_lines) l order by l->>'product_id', (l->>'line_no')::int loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason)
    values (p_store_id, (v_l->>'product_id')::uuid, 'purchase', (v_l->>'base_qty')::numeric,
            round((v_l->>'unit_cost')::numeric / (v_l->>'factor')::numeric, 6), (v_l->>'product_unit_id')::uuid,
            (v_l->>'quantity')::numeric, (v_l->>'factor')::numeric, 'purchase', v_id, 'Compra ' || v_code);
  end loop;

  if coalesce(p_paid_from_cash, false) and v_total > 0 then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'expense', -v_total,
            left('Compra ' || v_code || coalesce(' · ' || v_supplier, ''), 300), 'purchase', v_id);
  end if;

  perform private.log_audit(p_store_id, 'purchase.create', 'purchases', v_id::text,
    jsonb_build_object('number', v_num, 'total', v_total, 'supplier_id', p_supplier_id, 'paid_from_cash', coalesce(p_paid_from_cash, false)));

  return jsonb_build_object('purchase_id', v_id, 'purchase_number', v_num, 'total', v_total, 'existing', false);
end;
$$;

-- =====================================================================
-- Anular compra
-- =====================================================================
create or replace function public.void_purchase(p_store_id uuid, p_purchase_id uuid, p_reason text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_p public.purchases;
  v_it record;
  v_session uuid;
  v_code text;
begin
  perform private.require_permission(p_store_id, 'purchases.manage');
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo de la anulación' using errcode = '23514';
  end if;
  select * into v_p from public.purchases p where p.id = p_purchase_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Compra no encontrada' using errcode = 'P0002'; end if;
  if v_p.status <> 'confirmed' then raise exception 'La compra ya está anulada' using errcode = 'P0001'; end if;
  v_code := 'C-' || lpad(v_p.purchase_number::text, 6, '0');

  if v_p.paid_from_cash and v_p.total > 0 then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open';
    if v_session is null then
      raise exception 'Abra su caja para registrar el reintegro del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  end if;

  -- Salida del inventario recibido (falla si ya se vendió y no hay existencia).
  for v_it in
    select i.product_id, i.product_unit_id, i.quantity, i.unit_factor, i.base_quantity, i.unit_cost
      from public.purchase_items i where i.purchase_id = v_p.id order by i.product_id, i.line_no
  loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason)
    values (p_store_id, v_it.product_id, 'purchase_void', -v_it.base_quantity, round(v_it.unit_cost / v_it.unit_factor, 6),
            v_it.product_unit_id, v_it.quantity, v_it.unit_factor, 'purchase', v_p.id, 'Anulación ' || v_code);
  end loop;

  if v_session is not null then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'income', v_p.total, 'Reintegro por anulación de ' || v_code, 'purchase', v_p.id);
  end if;

  perform set_config('app.allow_document_void', 'on', true);
  update public.purchases
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason)
   where id = v_p.id;
  perform set_config('app.allow_document_void', 'off', true);

  perform private.log_audit(p_store_id, 'purchase.void', 'purchases', v_p.id::text,
    jsonb_build_object('number', v_p.purchase_number, 'total', v_p.total), btrim(p_reason));
end;
$$;

-- =====================================================================
-- Ingresos y egresos de efectivo
-- =====================================================================
create or replace function public.register_cash_movement(p_store_id uuid, p_type text, p_amount numeric, p_description text)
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
  if p_type is null or p_type not in ('income','expense') then
    raise exception 'Tipo de movimiento no válido' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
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
  if p_type = 'expense' and p_amount > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description)
  values (p_store_id, v_session, p_type, case when p_type = 'expense' then -p_amount else p_amount end, btrim(p_description))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'cash.' || p_type, 'cash_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'session_id', v_session), btrim(p_description));
  return v_id;
end;
$$;

-- =====================================================================
-- Detalle de una sesión de caja (propia, o cualquiera con cash.manage)
-- =====================================================================
create or replace function public.get_cash_session(p_session_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_s public.cash_sessions;
begin
  select * into v_s from public.cash_sessions s where s.id = p_session_id;
  if not found then raise exception 'Sesión de caja no encontrada' using errcode = 'P0002'; end if;
  if not (private.has_permission(v_s.store_id, 'cash.manage')
          or (v_s.opened_by = (select auth.uid()) and private.is_member(v_s.store_id))) then
    raise exception 'No tiene permiso para ver esta caja' using errcode = '42501';
  end if;
  return private.cash_session_summary(v_s.id) || jsonb_build_object(
    'store_id', v_s.store_id,
    'opened_by_name', (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = v_s.opened_by),
    'closed_by_name', (select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = v_s.closed_by),
    'closed_at', v_s.closed_at,
    'counted_amount', v_s.counted_amount,
    'difference', v_s.difference,
    'closing_expected', v_s.expected_amount,
    'notes', v_s.notes,
    'close_notes', v_s.close_notes,
    'income_total', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = v_s.id and m.amount > 0), 0),
    'outflow_total', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = v_s.id and m.amount < 0), 0));
end;
$$;

revoke all on function public.create_purchase(uuid, uuid, jsonb, uuid, text, date, text, boolean) from public, anon;
revoke all on function public.void_purchase(uuid, uuid, text) from public, anon;
revoke all on function public.register_cash_movement(uuid, text, numeric, text) from public, anon;
revoke all on function public.get_cash_session(uuid) from public, anon;
grant execute on function public.create_purchase(uuid, uuid, jsonb, uuid, text, date, text, boolean) to authenticated;
grant execute on function public.void_purchase(uuid, uuid, text) to authenticated;
grant execute on function public.register_cash_movement(uuid, text, numeric, text) to authenticated;
grant execute on function public.get_cash_session(uuid) to authenticated;
