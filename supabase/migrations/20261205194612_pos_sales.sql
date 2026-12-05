-- =====================================================================
-- 0800 · Fase 3 · Punto de venta, ventas y caja básica
--   * create_sale: venta transaccional e idempotente (client_op_id).
--     Precios y costos se toman SIEMPRE de la base de datos.
--   * void_sale: anulación con reversión de inventario, caja y crédito.
--   * open_cash_session / close_cash_session / get_my_cash_session.
--   * Costos de ventas no legibles por la API (solo mediante RPC con
--     products.view_cost / reportes).
-- =====================================================================

-- Costos fuera del alcance de lectura directa --------------------------
revoke select on public.sales from authenticated;
grant select (id, store_id, sale_number, invoice_code, client_op_id, customer_id, cash_session_id, sale_type,
              status, subtotal, discount_total, total, paid_amount, credit_amount, cash_received, change_amount,
              customer_prev_balance, customer_new_balance, due_date, notes, discount_authorized_by,
              credit_override_by, created_by, created_at, voided_by, voided_at, void_reason)
  on public.sales to authenticated;
revoke select on public.sale_items from authenticated;
grant select (id, store_id, sale_id, line_no, product_id, product_unit_id, product_name, product_sku, unit_name,
              quantity, unit_factor, base_quantity, unit_price, discount_amount, line_total)
  on public.sale_items to authenticated;

-- Utilidad: ¿tiene alguno de los permisos? ------------------------------
create or replace function private.has_any_permission(p_store uuid, p_perms text[])
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from unnest(p_perms) x where private.has_permission(p_store, x))
$$;

-- Fecha local de la tienda ------------------------------------------------
create or replace function private.store_today(p_store uuid)
returns date
language sql stable security definer set search_path = ''
as $$
  select (now() at time zone coalesce((select s.timezone from public.stores s where s.id = p_store), 'America/Managua'))::date
$$;

-- =====================================================================
-- Caja
-- =====================================================================
create or replace function public.open_cash_session(
  p_store_id uuid, p_register_id uuid, p_opening_amount numeric, p_notes text default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if (select auth.uid()) is null then raise exception 'Sesión no válida' using errcode = '42501'; end if;
  if not private.has_any_permission(p_store_id, array['cash.operate','cash.manage']) then
    raise exception 'No tiene permiso para operar caja' using errcode = '42501';
  end if;
  if not exists (select 1 from public.cash_registers r where r.id = p_register_id and r.store_id = p_store_id and r.active) then
    raise exception 'Caja no válida o inactiva' using errcode = '23514';
  end if;
  if p_opening_amount is null or p_opening_amount < 0 or p_opening_amount <> round(p_opening_amount, 2) then
    raise exception 'Monto de apertura no válido' using errcode = '23514';
  end if;
  if exists (select 1 from public.cash_sessions s where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open') then
    raise exception 'Usted ya tiene una caja abierta' using errcode = 'P0001', hint = 'CASH_ALREADY_OPEN';
  end if;
  if exists (select 1 from public.cash_sessions s where s.register_id = p_register_id and s.status = 'open') then
    raise exception 'Esta caja ya está abierta por otro usuario' using errcode = 'P0001', hint = 'REGISTER_BUSY';
  end if;
  insert into public.cash_sessions (store_id, register_id, opened_by, opening_amount, notes)
  values (p_store_id, p_register_id, (select auth.uid()), p_opening_amount, nullif(btrim(coalesce(p_notes, '')), ''))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'cash.open', 'cash_sessions', v_id::text, jsonb_build_object('opening_amount', p_opening_amount));
  return v_id;
end;
$$;

create or replace function private.cash_session_summary(p_session uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'session_id', s.id,
    'register_id', s.register_id,
    'register_name', r.name,
    'opened_by', s.opened_by,
    'opened_at', s.opened_at,
    'status', s.status,
    'opening_amount', s.opening_amount,
    'cash_sales', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id and m.movement_type = 'sale'), 0),
    'cash_payments', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id and m.movement_type = 'customer_payment'), 0),
    'income', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id and m.movement_type = 'income'), 0),
    'expense', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id and m.movement_type = 'expense'), 0),
    'refunds', coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id and m.movement_type in ('sale_void','payment_void')), 0),
    'expected_amount', s.opening_amount + coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = s.id), 0),
    'sales_count', (select count(*) from public.sales x where x.cash_session_id = s.id and x.status = 'completed'),
    'card_total', coalesce((select sum(p.amount) from public.sale_payments p join public.sales x on x.id = p.sale_id
                            where x.cash_session_id = s.id and x.status = 'completed' and p.method = 'card'), 0),
    'transfer_total', coalesce((select sum(p.amount) from public.sale_payments p join public.sales x on x.id = p.sale_id
                                where x.cash_session_id = s.id and x.status = 'completed' and p.method = 'transfer'), 0),
    'credit_total', coalesce((select sum(x.credit_amount) from public.sales x where x.cash_session_id = s.id and x.status = 'completed'), 0)
  )
  from public.cash_sessions s join public.cash_registers r on r.id = s.register_id
  where s.id = p_session
$$;

create or replace function public.get_my_cash_session(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not private.is_member(p_store_id) then raise exception 'No pertenece a este establecimiento' using errcode = '42501'; end if;
  select s.id into v_id from public.cash_sessions s
  where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open';
  if v_id is null then return null; end if;
  return private.cash_session_summary(v_id);
end;
$$;

create or replace function public.close_cash_session(p_session_id uuid, p_counted_amount numeric, p_notes text default null)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_s public.cash_sessions;
  v_expected numeric(14,2);
begin
  select * into v_s from public.cash_sessions s where s.id = p_session_id for update;
  if not found then raise exception 'Sesión de caja no encontrada' using errcode = 'P0002'; end if;
  if not (private.has_permission(v_s.store_id, 'cash.manage')
          or (v_s.opened_by = (select auth.uid()) and private.has_permission(v_s.store_id, 'cash.operate'))) then
    raise exception 'No tiene permiso para cerrar esta caja' using errcode = '42501';
  end if;
  if v_s.status <> 'open' then raise exception 'La caja ya está cerrada' using errcode = 'P0001'; end if;
  if p_counted_amount is null or p_counted_amount < 0 or p_counted_amount <> round(p_counted_amount, 2) then
    raise exception 'Monto contado no válido' using errcode = '23514';
  end if;
  v_expected := v_s.opening_amount + coalesce((select sum(m.amount) from public.cash_movements m where m.session_id = v_s.id), 0);

  perform set_config('app.allow_cash_close', 'on', true);
  update public.cash_sessions
     set status = 'closed', closed_by = (select auth.uid()), closed_at = now(),
         expected_amount = v_expected, counted_amount = p_counted_amount,
         difference = p_counted_amount - v_expected,
         close_notes = nullif(btrim(coalesce(p_notes, '')), '')
   where id = v_s.id;
  perform set_config('app.allow_cash_close', 'off', true);

  perform private.log_audit(v_s.store_id, 'cash.close', 'cash_sessions', v_s.id::text,
    jsonb_build_object('expected', v_expected, 'counted', p_counted_amount, 'difference', p_counted_amount - v_expected));
  return private.cash_session_summary(v_s.id) || jsonb_build_object('counted_amount', p_counted_amount, 'difference', p_counted_amount - v_expected);
end;
$$;

-- =====================================================================
-- Venta
-- p_items:    [{ product_unit_id, quantity, discount_amount? }]
-- p_payments: [{ method: cash|card|transfer, amount, reference? }]
--             El resto (total − pagos) queda al crédito del cliente.
-- p_global_discount: descuento sobre el total, prorrateado entre líneas.
-- p_cash_received: efectivo entregado por el cliente (para el vuelto).
-- p_credit_override: superar el límite de crédito (requiere credit.override_limit).
-- =====================================================================
create or replace function public.create_sale(
  p_store_id uuid,
  p_client_op_id uuid,
  p_items jsonb,
  p_payments jsonb default '[]'::jsonb,
  p_customer_id uuid default null,
  p_global_discount numeric default 0,
  p_cash_received numeric default null,
  p_due_date date default null,
  p_notes text default null,
  p_credit_override boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_set public.business_settings;
  v_sale public.sales;
  v_cust public.customers;
  v_item jsonb;
  v_pay jsonb;
  v_row record;
  v_lines jsonb := '[]'::jsonb;
  v_line jsonb;
  v_idx integer := 0;
  v_qty numeric;
  v_disc numeric;
  v_gross numeric;
  v_base numeric;
  v_avg numeric;
  v_subtotal numeric := 0;
  v_line_disc numeric := 0;
  v_gd numeric := coalesce(p_global_discount, 0);
  v_net_total numeric;
  v_alloc numeric;
  v_alloc_sum numeric := 0;
  v_max_idx integer;
  v_discount numeric;
  v_total numeric;
  v_cost_total numeric := 0;
  v_paid numeric := 0;
  v_cash numeric := 0;
  v_credit numeric;
  v_received numeric := 0;
  v_change numeric := 0;
  v_type text;
  v_session uuid;
  v_prev numeric;
  v_new numeric;
  v_due date;
  v_num bigint;
  v_code text;
  v_sale_id uuid;
  v_disc_by uuid;
  v_override_by uuid;
begin
  perform private.require_permission(p_store_id, 'sales.create');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;

  -- Idempotencia: un reintento devuelve la venta ya registrada.
  select * into v_sale from public.sales s where s.store_id = p_store_id and s.client_op_id = p_client_op_id;
  if found then
    return jsonb_build_object('sale_id', v_sale.id, 'invoice_code', v_sale.invoice_code, 'total', v_sale.total,
                              'change_amount', v_sale.change_amount, 'existing', true);
  end if;

  select * into v_set from public.business_settings b where b.store_id = p_store_id;

  if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'La venta no tiene productos' using errcode = '23514';
  end if;
  if jsonb_array_length(p_items) > 200 then
    raise exception 'Demasiadas líneas en una sola venta (máx. 200)' using errcode = '23514';
  end if;

  -- 1) Validar líneas con precios y costos de la base de datos ----------
  for v_item in select value from jsonb_array_elements(p_items) loop
    v_idx := v_idx + 1;
    v_qty := (v_item->>'quantity')::numeric;
    v_disc := coalesce(nullif(v_item->>'discount_amount', '')::numeric, 0);
    if v_qty is null or v_qty <= 0 or v_qty <> round(v_qty, 4) then
      raise exception 'Línea %: cantidad no válida', v_idx using errcode = '23514';
    end if;
    if v_disc < 0 or v_disc <> round(v_disc, 2) then
      raise exception 'Línea %: descuento no válido', v_idx using errcode = '23514';
    end if;

    select pu.id, pu.product_id, pu.name as unit_name, pu.factor, pu.price, pu.allows_fraction, pu.active as pu_active,
           p.name as product_name, p.sku, p.active as p_active, p.track_inventory,
           coalesce(c.avg_cost, 0) as avg_cost
      into v_row
      from public.product_units pu
      join public.products p on p.id = pu.product_id
      left join public.product_costs c on c.product_id = p.id
     where pu.id = nullif(v_item->>'product_unit_id', '')::uuid and pu.store_id = p_store_id;
    if not found then
      raise exception 'Línea %: producto no disponible', v_idx using errcode = '23514';
    end if;
    if not (v_row.pu_active and v_row.p_active) then
      raise exception '«%» (%) no está disponible para la venta', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;
    if not v_row.allows_fraction and v_qty <> trunc(v_qty) then
      raise exception '«%» por % no admite cantidades fraccionadas', v_row.product_name, v_row.unit_name using errcode = '23514';
    end if;

    v_gross := round(v_qty * v_row.price, 2);
    if v_disc > v_gross then
      raise exception 'Línea %: el descuento supera el importe', v_idx using errcode = '23514';
    end if;
    v_base := round(v_qty * v_row.factor, 4);
    if v_base <= 0 then
      raise exception 'Línea %: cantidad demasiado pequeña', v_idx using errcode = '23514';
    end if;

    v_lines := v_lines || jsonb_build_object(
      'line_no', v_idx, 'product_id', v_row.product_id, 'product_unit_id', v_row.id,
      'product_name', v_row.product_name, 'sku', v_row.sku, 'unit_name', v_row.unit_name,
      'quantity', v_qty, 'factor', v_row.factor, 'base_qty', v_base, 'unit_price', v_row.price,
      'gross', v_gross, 'disc', v_disc, 'track', v_row.track_inventory, 'avg_cost', v_row.avg_cost);
    v_subtotal := v_subtotal + v_gross;
    v_line_disc := v_line_disc + v_disc;
  end loop;

  -- 2) Descuentos -------------------------------------------------------
  if v_gd < 0 or v_gd <> round(v_gd, 2) then
    raise exception 'Descuento general no válido' using errcode = '23514';
  end if;
  v_net_total := v_subtotal - v_line_disc;
  if v_gd > v_net_total then
    raise exception 'El descuento general supera el total' using errcode = '23514';
  end if;
  v_discount := v_line_disc + v_gd;
  if v_discount > 0 then
    if not private.has_permission(p_store_id, 'sales.discount') then
      raise exception 'No tiene permiso para aplicar descuentos' using errcode = '42501';
    end if;
    if v_subtotal > 0 and v_discount * 100 / v_subtotal > coalesce(v_set.max_discount_percent, 0) then
      if not private.has_permission(p_store_id, 'sales.discount_override') then
        raise exception 'El descuento (% %%) supera el máximo permitido (% %%)',
          round(v_discount * 100 / v_subtotal, 2), v_set.max_discount_percent
          using errcode = '42501', hint = 'DISCOUNT_LIMIT';
      end if;
      v_disc_by := v_uid;
    end if;
  end if;

  -- Prorrateo del descuento general (el redondeo se ajusta en la línea de mayor importe).
  if v_gd > 0 then
    select (l->>'line_no')::int into v_max_idx from jsonb_array_elements(v_lines) l
     order by (l->>'gross')::numeric - (l->>'disc')::numeric desc limit 1;
    for v_idx in 0 .. jsonb_array_length(v_lines) - 1 loop
      v_line := v_lines->v_idx;
      if (v_line->>'line_no')::int <> v_max_idx then
        v_alloc := round(v_gd * ((v_line->>'gross')::numeric - (v_line->>'disc')::numeric) / v_net_total, 2);
        v_alloc_sum := v_alloc_sum + v_alloc;
        v_lines := jsonb_set(v_lines, array[v_idx::text, 'disc'], to_jsonb((v_line->>'disc')::numeric + v_alloc));
      end if;
    end loop;
    for v_idx in 0 .. jsonb_array_length(v_lines) - 1 loop
      v_line := v_lines->v_idx;
      if (v_line->>'line_no')::int = v_max_idx then
        v_lines := jsonb_set(v_lines, array[v_idx::text, 'disc'], to_jsonb((v_line->>'disc')::numeric + (v_gd - v_alloc_sum)));
        if (v_lines->v_idx->>'disc')::numeric > (v_line->>'gross')::numeric then
          raise exception 'No fue posible distribuir el descuento general' using errcode = '23514';
        end if;
      end if;
    end loop;
  end if;
  v_total := v_subtotal - v_discount;

  for v_line in select value from jsonb_array_elements(v_lines) loop
    v_cost_total := v_cost_total + round((v_line->>'base_qty')::numeric * (v_line->>'avg_cost')::numeric, 2);
  end loop;

  -- 3) Pagos ------------------------------------------------------------
  if p_payments is not null and jsonb_typeof(p_payments) <> 'array' then
    raise exception 'Pagos no válidos' using errcode = '22023';
  end if;
  for v_pay in select value from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    if (v_pay->>'method') not in ('cash','card','transfer') then
      raise exception 'Forma de pago no válida' using errcode = '23514';
    end if;
    if (v_pay->>'amount')::numeric is null or (v_pay->>'amount')::numeric <= 0
       or (v_pay->>'amount')::numeric <> round((v_pay->>'amount')::numeric, 2) then
      raise exception 'Monto de pago no válido' using errcode = '23514';
    end if;
    v_paid := v_paid + (v_pay->>'amount')::numeric;
    if v_pay->>'method' = 'cash' then v_cash := v_cash + (v_pay->>'amount')::numeric; end if;
  end loop;
  if v_paid > v_total then
    raise exception 'Los pagos (%) superan el total (%). El excedente en efectivo se registra como vuelto.', v_paid, v_total
      using errcode = '23514';
  end if;
  v_credit := v_total - v_paid;
  if v_cash > 0 then
    v_received := coalesce(p_cash_received, v_cash);
    if v_received < v_cash or v_received <> round(v_received, 2) then
      raise exception 'El efectivo recibido es menor que el monto en efectivo' using errcode = '23514';
    end if;
    v_change := v_received - v_cash;
  end if;
  v_type := case when v_credit = 0 then 'cash' when v_paid = 0 then 'credit' else 'mixed' end;

  -- 4) Cliente y crédito -------------------------------------------------
  if p_customer_id is not null then
    select * into v_cust from public.customers c where c.id = p_customer_id and c.store_id = p_store_id;
    if not found or not v_cust.active then
      raise exception 'Cliente no válido o inactivo' using errcode = '23514';
    end if;
    select a.balance into v_prev from public.customer_accounts a where a.customer_id = p_customer_id for update;
    v_prev := coalesce(v_prev, 0);
    v_new := v_prev;
  end if;
  if v_credit > 0 then
    if p_customer_id is null then
      raise exception 'Para vender al crédito seleccione un cliente' using errcode = '23514', hint = 'CUSTOMER_REQUIRED';
    end if;
    perform private.require_permission(p_store_id, 'credit.sell');
    if v_cust.credit_blocked then
      raise exception 'El crédito de % está bloqueado', v_cust.full_name using errcode = 'P0001', hint = 'CREDIT_BLOCKED';
    end if;
    if v_prev + v_credit > v_cust.credit_limit then
      if not (coalesce(p_credit_override, false) and private.has_permission(p_store_id, 'credit.override_limit')) then
        raise exception 'La venta supera el límite de crédito de % (límite %, saldo %, disponible %)',
          v_cust.full_name, v_cust.credit_limit, v_prev, greatest(v_cust.credit_limit - v_prev, 0)
          using errcode = 'P0001', hint = 'CREDIT_LIMIT';
      end if;
      v_override_by := v_uid;
    end if;
    v_new := v_prev + v_credit;
    v_due := coalesce(p_due_date,
      private.store_today(p_store_id) + coalesce(v_cust.credit_days, v_set.default_credit_days));
    if v_due is not null and v_due < private.store_today(p_store_id) then
      raise exception 'La fecha de vencimiento no puede ser anterior a hoy' using errcode = '23514';
    end if;
  end if;

  -- 5) Caja ---------------------------------------------------------------
  select s.id into v_session from public.cash_sessions s
   where s.store_id = p_store_id and s.opened_by = v_uid and s.status = 'open';
  if v_session is null and (v_cash > 0 or coalesce(v_set.require_open_cash_for_sales, true)) then
    raise exception 'Abra su caja antes de vender' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;

  -- 6) Registrar ------------------------------------------------------------
  v_num := private.next_number(p_store_id, 'sale');
  v_code := coalesce(nullif(v_set.invoice_prefix, ''), '') || case when coalesce(v_set.invoice_prefix, '') <> '' then '-' else '' end
            || lpad(v_num::text, 6, '0');

  insert into public.sales (store_id, sale_number, invoice_code, client_op_id, customer_id, cash_session_id, sale_type,
                            subtotal, discount_total, total, cost_total, paid_amount, credit_amount, cash_received,
                            change_amount, customer_prev_balance, customer_new_balance, due_date, notes,
                            discount_authorized_by, credit_override_by, created_by)
  values (p_store_id, v_num, v_code, p_client_op_id, p_customer_id, v_session, v_type,
          v_subtotal, v_discount, v_total, v_cost_total, v_paid, v_credit, v_received,
          v_change, v_prev, v_new, case when v_credit > 0 then v_due end,
          nullif(btrim(coalesce(p_notes, '')), ''), v_disc_by, v_override_by, v_uid)
  returning id into v_sale_id;

  for v_line in select value from jsonb_array_elements(v_lines) loop
    insert into public.sale_items (store_id, sale_id, line_no, product_id, product_unit_id, product_name, product_sku,
                                   unit_name, quantity, unit_factor, base_quantity, unit_price, discount_amount,
                                   line_total, unit_cost, cost_total)
    values (p_store_id, v_sale_id, (v_line->>'line_no')::int, (v_line->>'product_id')::uuid, (v_line->>'product_unit_id')::uuid,
            v_line->>'product_name', v_line->>'sku', v_line->>'unit_name', (v_line->>'quantity')::numeric,
            (v_line->>'factor')::numeric, (v_line->>'base_qty')::numeric, (v_line->>'unit_price')::numeric,
            (v_line->>'disc')::numeric, (v_line->>'gross')::numeric - (v_line->>'disc')::numeric,
            (v_line->>'avg_cost')::numeric, round((v_line->>'base_qty')::numeric * (v_line->>'avg_cost')::numeric, 2));
  end loop;

  -- Inventario: en orden de producto para evitar bloqueos cruzados entre ventas simultáneas.
  for v_line in select value from jsonb_array_elements(v_lines) l
                 where (l->>'track')::boolean order by l->>'product_id', (l->>'line_no')::int loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, allow_negative)
    values (p_store_id, (v_line->>'product_id')::uuid, 'sale', -(v_line->>'base_qty')::numeric,
            (v_line->>'product_unit_id')::uuid, (v_line->>'quantity')::numeric, (v_line->>'factor')::numeric,
            'sale', v_sale_id, coalesce(v_set.allow_negative_stock, false));
  end loop;

  for v_pay in select value from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    insert into public.sale_payments (store_id, sale_id, method, amount, reference)
    values (p_store_id, v_sale_id, v_pay->>'method', (v_pay->>'amount')::numeric,
            nullif(btrim(coalesce(v_pay->>'reference', '')), ''));
  end loop;

  if v_cash > 0 then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'sale', v_cash, 'Venta ' || v_code, 'sale', v_sale_id);
  end if;

  if v_credit > 0 then
    insert into public.receivables (store_id, customer_id, sale_id, original_amount, due_date)
    values (p_store_id, p_customer_id, v_sale_id, v_credit, v_due);
    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id, description)
    values (p_store_id, p_customer_id, 'charge', v_credit, v_sale_id, 'Venta al crédito ' || v_code);
  end if;

  perform private.log_audit(p_store_id, 'sale.create', 'sales', v_sale_id::text,
    jsonb_build_object('invoice', v_code, 'total', v_total, 'type', v_type, 'discount', v_discount,
                       'credit_override', v_override_by is not null, 'discount_override', v_disc_by is not null));

  return jsonb_build_object('sale_id', v_sale_id, 'invoice_code', v_code, 'total', v_total,
                            'change_amount', v_change, 'existing', false);
end;
$$;

-- =====================================================================
-- Anulación de venta
-- =====================================================================
create or replace function public.void_sale(p_store_id uuid, p_sale_id uuid, p_reason text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_sale public.sales;
  v_rec public.receivables;
  v_cash numeric;
  v_session uuid;
  v_item record;
begin
  perform private.require_permission(p_store_id, 'sales.void');
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo de la anulación' using errcode = '23514';
  end if;
  select * into v_sale from public.sales s where s.id = p_sale_id and s.store_id = p_store_id for update;
  if not found then raise exception 'Venta no encontrada' using errcode = 'P0002'; end if;
  if v_sale.status <> 'completed' then raise exception 'La venta ya está anulada' using errcode = 'P0001'; end if;

  -- Crédito: solo si no tiene abonos aplicados.
  if v_sale.credit_amount > 0 then
    select * into v_rec from public.receivables r where r.sale_id = v_sale.id for update;
    if v_rec.paid_amount > 0 then
      raise exception 'La venta tiene abonos aplicados (%); anúlelos antes de anular la venta', v_rec.paid_amount
        using errcode = 'P0001', hint = 'SALE_HAS_PAYMENTS';
    end if;
    perform set_config('app.allow_receivable_update', 'on', true);
    update public.receivables set status = 'voided' where id = v_rec.id;
    perform set_config('app.allow_receivable_update', 'off', true);
    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id, description)
    values (p_store_id, v_sale.customer_id, 'charge_void', -v_sale.credit_amount, v_sale.id, 'Anulación ' || v_sale.invoice_code);
  end if;

  -- Efectivo: se devuelve desde la caja abierta de quien anula.
  select coalesce(sum(p.amount), 0) into v_cash from public.sale_payments p where p.sale_id = v_sale.id and p.method = 'cash';
  if v_cash > 0 then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open';
    if v_session is null then
      raise exception 'Abra su caja para registrar la devolución del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'sale_void', -v_cash, 'Anulación ' || v_sale.invoice_code, 'sale', v_sale.id);
  end if;

  -- Inventario: se devuelve lo que la venta descontó, a su costo original.
  for v_item in
    select i.product_id, i.product_unit_id, i.quantity, i.unit_factor, i.base_quantity, i.unit_cost
      from public.sale_items i
      join public.products p on p.id = i.product_id
     where i.sale_id = v_sale.id and p.track_inventory
       and exists (select 1 from public.inventory_movements m
                    where m.reference_type = 'sale' and m.reference_id = v_sale.id and m.product_id = i.product_id)
     order by i.product_id, i.line_no
  loop
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost, product_unit_id,
                                            unit_quantity, unit_factor, reference_type, reference_id, reason)
    values (p_store_id, v_item.product_id, 'sale_void', v_item.base_quantity, v_item.unit_cost, v_item.product_unit_id,
            v_item.quantity, v_item.unit_factor, 'sale', v_sale.id, 'Anulación ' || v_sale.invoice_code);
  end loop;

  perform set_config('app.allow_document_void', 'on', true);
  update public.sales
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason)
   where id = v_sale.id;
  perform set_config('app.allow_document_void', 'off', true);

  perform private.log_audit(p_store_id, 'sale.void', 'sales', v_sale.id::text,
    jsonb_build_object('invoice', v_sale.invoice_code, 'total', v_sale.total), btrim(p_reason));
end;
$$;

-- =====================================================================
-- Costo y utilidad de una venta (solo con products.view_cost)
-- =====================================================================
create or replace function public.get_sale_costs(p_sale_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_store uuid;
begin
  select s.store_id into v_store from public.sales s where s.id = p_sale_id;
  if v_store is null then raise exception 'Venta no encontrada' using errcode = 'P0002'; end if;
  perform private.require_permission(v_store, 'products.view_cost');
  return (select jsonb_build_object(
    'cost_total', s.cost_total,
    'profit', s.total - s.cost_total,
    'lines', coalesce((select jsonb_agg(jsonb_build_object('line_no', i.line_no, 'unit_cost', i.unit_cost, 'cost_total', i.cost_total) order by i.line_no)
                       from public.sale_items i where i.sale_id = s.id), '[]'::jsonb))
    from public.sales s where s.id = p_sale_id);
end;
$$;

-- Privilegios -------------------------------------------------------------
revoke all on function private.has_any_permission(uuid, text[]) from public;
revoke all on function private.store_today(uuid) from public;
revoke all on function private.cash_session_summary(uuid) from public;
revoke all on function public.open_cash_session(uuid, uuid, numeric, text) from public, anon;
revoke all on function public.close_cash_session(uuid, numeric, text) from public, anon;
revoke all on function public.get_my_cash_session(uuid) from public, anon;
revoke all on function public.create_sale(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean) from public, anon;
revoke all on function public.void_sale(uuid, uuid, text) from public, anon;
revoke all on function public.get_sale_costs(uuid) from public, anon;
grant execute on function public.open_cash_session(uuid, uuid, numeric, text) to authenticated;
grant execute on function public.close_cash_session(uuid, numeric, text) to authenticated;
grant execute on function public.get_my_cash_session(uuid) to authenticated;
grant execute on function public.create_sale(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean) to authenticated;
grant execute on function public.void_sale(uuid, uuid, text) to authenticated;
grant execute on function public.get_sale_costs(uuid) to authenticated;
