-- =====================================================================
-- Programa de escritorio sin internet — Fase 3 y 4
--  * Ventas hechas sin internet con la serie del equipo (F1-000001…).
--  * Al volver el internet, el equipo las envía (sync_offline_sale).
--  * Se registran como ocurrieron (fecha, vendedor, precio cobrado). Lo que
--    no cuadre (existencia negativa, límite de crédito, precio distinto,
--    permisos) NO se rechaza: queda marcado para revisión del administrador.
-- =====================================================================

alter table public.sales add column offline_device_id uuid references public.pos_devices(id);
grant select (offline_device_id) on public.sales to authenticated;

create table public.offline_ops (
  id            uuid primary key,
  store_id      uuid not null references public.stores(id),
  device_id     uuid not null references public.pos_devices(id),
  kind          text not null check (kind in ('sale')),
  seller_id     uuid not null references auth.users(id),
  synced_by     uuid not null references auth.users(id),
  occurred_at   timestamptz not null,
  received_at   timestamptz not null default now(),
  status        text not null check (status in ('applied', 'review', 'rejected')),
  issues        jsonb not null default '[]'::jsonb,
  error         text,
  sale_id       uuid references public.sales(id),
  invoice_code  text,
  payload       jsonb not null,
  reviewed_by   uuid references auth.users(id),
  reviewed_at   timestamptz
);
create index offline_ops_store_idx on public.offline_ops (store_id, received_at desc);
create index offline_ops_pending_idx on public.offline_ops (store_id) where status <> 'applied' and reviewed_at is null;
alter table public.offline_ops enable row level security;
-- Solo quien revisa la auditoría o gestiona ventas ve lo que llegó de los equipos.
create policy offline_ops_select on public.offline_ops for select to authenticated
  using (private.has_permission(store_id, 'audit.view') or private.has_permission(store_id, 'sales.void'));
revoke all on public.offline_ops from anon;
grant select on public.offline_ops to authenticated;

-- ¿Este usuario (no necesariamente quien llama) tiene el permiso en la tienda?
create or replace function private.actor_can(p_store uuid, p_user uuid, p_perm text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.store_members m
    join public.stores s on s.id = m.store_id and s.active
    join public.role_permissions rp on rp.role_id = m.role_id and rp.permission_code = p_perm
    where m.store_id = p_store and m.user_id = p_user and m.active)
$$;

drop function private.sale_register(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean, uuid, uuid, timestamptz, uuid);

create or replace function private.sale_register(
  p_store_id uuid,
  p_client_op_id uuid,
  p_items jsonb,
  p_payments jsonb default '[]'::jsonb,
  p_customer_id uuid default null,
  p_global_discount numeric default 0,
  p_cash_received numeric default null,
  p_due_date date default null,
  p_notes text default null,
  p_credit_override boolean default false,
  p_source_sale_id uuid default null,
  p_new_sale_id uuid default null,
  p_created_at timestamptz default null,
  p_created_by uuid default null,
  p_offline jsonb default null)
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
  v_src record;
  v_used uuid[] := '{}';
  v_inherited numeric := 0;
  -- Venta hecha sin internet (llega al sincronizar): se registra tal como ocurrió y
  -- lo que no cuadre (precio, crédito, existencia, permisos) se anota para revisión.
  v_off boolean := p_offline is not null;
  v_actor uuid;
  v_issues jsonb := '[]'::jsonb;
  v_dev_price numeric;
  v_tmp jsonb;
  v_day date;
begin
  v_actor := case when v_off then nullif(p_offline->>'seller_id', '')::uuid else v_uid end;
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
    -- Edición: una línea que ya estaba en la venta conserva su precio, costo y nombre.
    if nullif(v_item->>'source_item_id', '') is not null then
      if p_source_sale_id is null then
        raise exception 'Línea %: referencia no válida', v_idx using errcode = '22023';
      end if;
      select i.id, i.unit_price, i.unit_cost, i.unit_factor, i.quantity, i.discount_amount, i.product_name, i.product_sku, i.unit_name
        into v_src from public.sale_items i
       where i.id = (v_item->>'source_item_id')::uuid and i.sale_id = p_source_sale_id and i.product_unit_id = v_row.id;
      if not found or v_src.id = any(v_used) then
        raise exception 'Línea %: no corresponde a la venta que se edita', v_idx using errcode = '23514';
      end if;
      v_used := v_used || v_src.id;
      v_row.price := v_src.unit_price;
      v_row.avg_cost := v_src.unit_cost;
      v_row.factor := v_src.unit_factor;
      v_row.product_name := v_src.product_name;
      v_row.sku := v_src.product_sku;
      v_row.unit_name := v_src.unit_name;
      -- El descuento que la línea ya tenía (proporcional a la cantidad) no pide permiso otra vez.
      v_inherited := v_inherited + least(v_disc, round(v_src.discount_amount * least(v_qty, v_src.quantity) / v_src.quantity, 2));
    elsif not (v_row.pu_active and v_row.p_active) then
      if not v_off then
        raise exception '«%» (%) no está disponible para la venta', v_row.product_name, v_row.unit_name using errcode = '23514';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'PRODUCT_INACTIVE', 'line', v_idx, 'product', v_row.product_name);
    end if;
    -- Sin internet se cobró el precio que tenía el equipo: ese es el que vale (el cliente ya pagó).
    if v_off and nullif(v_item->>'unit_price', '') is not null then
      v_dev_price := (v_item->>'unit_price')::numeric;
      if v_dev_price < 0 or v_dev_price <> round(v_dev_price, 2) then
        raise exception 'Línea %: precio no válido', v_idx using errcode = '23514';
      end if;
      if v_dev_price <> v_row.price then
        v_issues := v_issues || jsonb_build_object('code', 'PRICE_CHANGED', 'line', v_idx, 'product', v_row.product_name,
                                                   'device_price', v_dev_price, 'current_price', v_row.price);
        v_row.price := v_dev_price;
      end if;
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
  if v_discount > v_inherited then
    if not private.actor_can(p_store_id, v_actor, 'sales.discount') then
      if not v_off then
        raise exception 'No tiene permiso para aplicar descuentos' using errcode = '42501';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'DISCOUNT_NOT_ALLOWED', 'discount', v_discount);
    end if;
    if v_subtotal > 0 and v_discount * 100 / v_subtotal > coalesce(v_set.max_discount_percent, 0) then
      if not private.actor_can(p_store_id, v_actor, 'sales.discount_override') then
        if not v_off then
          raise exception 'El descuento (% %%) supera el máximo permitido (% %%)',
            round(v_discount * 100 / v_subtotal, 2), v_set.max_discount_percent
            using errcode = '42501', hint = 'DISCOUNT_LIMIT';
        end if;
        v_issues := v_issues || jsonb_build_object('code', 'DISCOUNT_LIMIT', 'percent', round(v_discount * 100 / v_subtotal, 2),
                                                   'max', v_set.max_discount_percent);
      end if;
      v_disc_by := v_actor;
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
    if not found or (not v_cust.active and not v_off) then
      raise exception 'Cliente no válido o inactivo' using errcode = '23514';
    end if;
    if not v_cust.active then
      v_issues := v_issues || jsonb_build_object('code', 'CUSTOMER_INACTIVE', 'customer', v_cust.full_name);
    end if;
    select a.balance into v_prev from public.customer_accounts a where a.customer_id = p_customer_id for update;
    v_prev := coalesce(v_prev, 0);
    v_new := v_prev;
  end if;
  if v_credit > 0 then
    if p_customer_id is null then
      raise exception 'Para vender al crédito seleccione un cliente' using errcode = '23514', hint = 'CUSTOMER_REQUIRED';
    end if;
    if not private.actor_can(p_store_id, v_actor, 'credit.sell') then
      if not v_off then
        raise exception 'No tiene permiso para realizar esta operación (credit.sell)' using errcode = '42501';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'CREDIT_NOT_ALLOWED');
    end if;
    if v_cust.credit_blocked then
      if not v_off then
        raise exception 'El crédito de % está bloqueado', v_cust.full_name using errcode = 'P0001', hint = 'CREDIT_BLOCKED';
      end if;
      v_issues := v_issues || jsonb_build_object('code', 'CREDIT_BLOCKED', 'customer', v_cust.full_name);
    end if;
    if v_prev + v_credit > v_cust.credit_limit then
      if v_off then
        v_issues := v_issues || jsonb_build_object('code', 'CREDIT_LIMIT', 'customer', v_cust.full_name,
                                                   'limit', v_cust.credit_limit, 'previous', v_prev, 'credit', v_credit);
      elsif not (coalesce(p_credit_override, false) and private.has_permission(p_store_id, 'credit.override_limit')) then
        raise exception 'La venta supera el límite de crédito de % (límite %, saldo %, disponible %)',
          v_cust.full_name, v_cust.credit_limit, v_prev, greatest(v_cust.credit_limit - v_prev, 0)
          using errcode = 'P0001', hint = 'CREDIT_LIMIT';
      else
        v_override_by := v_uid;
      end if;
    end if;
    v_new := v_prev + v_credit;
    -- Sin internet, el plazo cuenta desde el día en que se vendió.
    v_day := case when v_off then (coalesce(p_created_at, now()) at time zone
               coalesce((select s.timezone from public.stores s where s.id = p_store_id), 'America/Managua'))::date
             else private.store_today(p_store_id) end;
    v_due := coalesce(p_due_date, v_day + coalesce(v_cust.credit_days, v_set.default_credit_days));
    if not v_off and v_due is not null and v_due < private.store_today(p_store_id) then
      raise exception 'La fecha de vencimiento no puede ser anterior a hoy' using errcode = '23514';
    end if;
  end if;

  -- 5) Caja ---------------------------------------------------------------
  if v_off then
    -- La caja que el vendedor tenía abierta (la indicada por el equipo o la abierta ahora).
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = v_actor and s.status = 'open'
     order by (s.id = nullif(p_offline->>'cash_session_id', '')::uuid) desc, s.opened_at desc limit 1;
    if v_session is null and v_cash > 0 then
      v_issues := v_issues || jsonb_build_object('code', 'NO_CASH_SESSION', 'cash', v_cash);
    end if;
  else
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = v_uid and s.status = 'open';
    if v_session is null and (v_cash > 0 or coalesce(v_set.require_open_cash_for_sales, true)) then
      raise exception 'Abra su caja antes de %', case when p_source_sale_id is null then 'vender' else 'editar ventas' end using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
  end if;

  -- 6) Registrar ------------------------------------------------------------
  v_num := private.next_number(p_store_id, 'sale');
  if v_off then
    -- Número de la serie del equipo. Si ya existe (equipo reinstalado), el siguiente libre.
    v_code := p_offline->>'invoice_code';
    if exists (select 1 from public.sales s where s.store_id = p_store_id and s.invoice_code = v_code) then
      v_code := (p_offline->>'series') || '-' || lpad((private.series_last_number(p_store_id, p_offline->>'series') + 1)::text, 6, '0');
      v_issues := v_issues || jsonb_build_object('code', 'RENUMBERED', 'device_invoice', p_offline->>'invoice_code', 'invoice', v_code);
    end if;
  else
    v_code := coalesce(nullif(v_set.invoice_prefix, ''), '') || case when coalesce(v_set.invoice_prefix, '') <> '' then '-' else '' end
              || lpad(v_num::text, 6, '0');
  end if;

  insert into public.sales (id, store_id, sale_number, invoice_code, client_op_id, customer_id, cash_session_id, sale_type,
                            subtotal, discount_total, total, cost_total, paid_amount, credit_amount, cash_received,
                            change_amount, customer_prev_balance, customer_new_balance, due_date, notes,
                            discount_authorized_by, credit_override_by, created_by, created_at, replaces_sale_id, edited_by, offline_device_id)
  values (coalesce(p_new_sale_id, gen_random_uuid()), p_store_id, v_num, v_code, p_client_op_id, p_customer_id, v_session, v_type,
          v_subtotal, v_discount, v_total, v_cost_total, v_paid, v_credit, v_received,
          v_change, v_prev, v_new, case when v_credit > 0 then v_due end,
          nullif(btrim(coalesce(p_notes, '')), ''), v_disc_by, v_override_by, coalesce(p_created_by, v_uid),
          coalesce(p_created_at, now()), p_source_sale_id, case when p_source_sale_id is not null then v_uid end,
          case when v_off then nullif(p_offline->>'device_id', '')::uuid end)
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
            'sale', v_sale_id, coalesce(v_set.allow_negative_stock, false) or v_off);
  end loop;
  if v_off then
    select coalesce(jsonb_agg(jsonb_build_object('code', 'NEGATIVE_STOCK', 'product', p.name, 'stock', b.quantity)), '[]'::jsonb)
      into v_tmp
      from public.inventory_balances b join public.products p on p.id = b.product_id
     where b.quantity < 0 and b.product_id in (select (l->>'product_id')::uuid from jsonb_array_elements(v_lines) l where (l->>'track')::boolean);
    v_issues := v_issues || v_tmp;
  end if;

  for v_pay in select value from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) loop
    insert into public.sale_payments (store_id, sale_id, method, amount, reference, bank_account_id)
    values (p_store_id, v_sale_id, v_pay->>'method', (v_pay->>'amount')::numeric,
            nullif(btrim(coalesce(v_pay->>'reference', '')), ''), nullif(v_pay->>'bank_account_id', '')::uuid);
  end loop;

  if v_cash > 0 and v_session is not null then
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'sale', v_cash, case when p_source_sale_id is null then 'Venta ' else 'Venta editada ' end || v_code, 'sale', v_sale_id);
  end if;

  if v_credit > 0 then
    insert into public.receivables (store_id, customer_id, sale_id, original_amount, due_date)
    values (p_store_id, p_customer_id, v_sale_id, v_credit, v_due);
    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id, description)
    values (p_store_id, p_customer_id, 'charge', v_credit, v_sale_id, 'Venta al crédito ' || v_code);
  end if;

  if p_source_sale_id is null then
  perform private.log_audit(p_store_id, case when v_off then 'sale.offline' else 'sale.create' end, 'sales', v_sale_id::text,
    jsonb_build_object('invoice', v_code, 'total', v_total, 'type', v_type, 'discount', v_discount,
                       'credit_override', v_override_by is not null, 'discount_override', v_disc_by is not null)
    || case when v_off then jsonb_build_object('seller_id', v_actor, 'device_id', p_offline->>'device_id', 'issues', v_issues) else '{}'::jsonb end);
  end if;

  return jsonb_build_object('sale_id', v_sale_id, 'invoice_code', v_code, 'total', v_total,
                            'change_amount', v_change, 'existing', false, 'type', v_type, 'discount', v_discount)
         || case when v_off then jsonb_build_object('issues', v_issues) else '{}'::jsonb end;
end;
$$;

create or replace function private.tg_inventory_movement_apply()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_balance numeric(16,4);
  v_avg     numeric(16,6);
  v_new     numeric(16,4);
  v_allow_negative boolean;
  v_track   boolean;
  v_base_qty numeric;
  v_new_avg numeric;
begin
  select p.track_inventory into v_track from public.products p where p.id = new.product_id;
  if not coalesce(v_track, false) then
    raise exception 'El producto no controla inventario' using errcode = '23514';
  end if;

  insert into public.inventory_balances (product_id, store_id, quantity)
  values (new.product_id, new.store_id, 0) on conflict (product_id) do nothing;
  insert into public.product_costs (product_id, store_id, avg_cost)
  values (new.product_id, new.store_id, 0) on conflict (product_id) do nothing;

  select b.quantity into v_balance from public.inventory_balances b where b.product_id = new.product_id for update;
  select c.avg_cost into v_avg from public.product_costs c where c.product_id = new.product_id for update;

  v_new := v_balance + new.quantity;

  if new.quantity < 0 and v_new < 0 then
    select s.allow_negative_stock into v_allow_negative from public.business_settings s where s.store_id = new.store_id;
    -- Ventas sin internet: la mercadería ya salió; se registra y queda marcada para revisión.
    if not (new.allow_negative and (coalesce(v_allow_negative, false) or current_setting('app.offline_sync', true) = 'on')) then
      raise exception 'Existencia insuficiente: disponible %, requerido %', v_balance, abs(new.quantity)
        using errcode = 'P0001', hint = 'INSUFFICIENT_STOCK';
    end if;
  end if;

  v_new_avg := v_avg;
  if new.quantity > 0 and new.unit_cost is not null then
    v_base_qty := greatest(v_balance, 0);
    if v_base_qty + new.quantity > 0 then
      v_new_avg := (v_base_qty * v_avg + new.quantity * new.unit_cost) / (v_base_qty + new.quantity);
    end if;
  elsif new.movement_type = 'purchase_void' and new.unit_cost is not null then
    if v_new > 0 and (v_balance * v_avg + new.quantity * new.unit_cost) >= 0 then
      v_new_avg := (v_balance * v_avg + new.quantity * new.unit_cost) / v_new;
    end if;
  end if;
  if new.unit_cost is null then
    new.unit_cost := v_avg;  -- salidas valoradas a costo promedio vigente
  end if;

  new.balance_before := v_balance;
  new.balance_after  := v_new;
  new.avg_cost_after := round(v_new_avg, 6);
  new.created_by     := coalesce((select auth.uid()), new.created_by);
  new.created_at     := now();

  update public.inventory_balances set quantity = v_new, updated_at = now() where product_id = new.product_id;
  update public.product_costs
     set avg_cost = round(v_new_avg, 6),
         last_cost = case when new.movement_type in ('purchase','initial') then new.unit_cost else last_cost end,
         updated_at = now()
   where product_id = new.product_id;
  return new;
end;
$$;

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
                                 'last_number', private.series_last_number(p_store_id, d.invoice_series)),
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
                    'opened_at', cs.opened_at))
                  from public.cash_sessions cs where cs.store_id = p_store_id and cs.status = 'open'), '[]'::jsonb),
    'registers', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
                  from public.cash_registers r where r.store_id = p_store_id and r.active), '[]'::jsonb),
    'bank_accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'bank_name', a.bank_name,
                    'accepts_card', a.accepts_card, 'accepts_transfer', a.accepts_transfer) order by a.name)
                  from public.bank_accounts a where a.store_id = p_store_id and a.active), '[]'::jsonb)
  );
end;
$$;

-- Recibe UNA venta hecha sin internet. Idempotente por op_id: reenviarla devuelve lo ya registrado.
create or replace function public.sync_offline_sale(p_store_id uuid, p_device_token text, p_op jsonb)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  d public.pos_devices;
  v_op public.offline_ops;
  v_id uuid;
  v_seller uuid;
  v_at timestamptz;
  v_code text;
  v_res jsonb;
  v_issues jsonb := '[]'::jsonb;
  v_status text;
  v_error text;
begin
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_uid and m.active) then
    raise exception 'Sin acceso a este establecimiento' using errcode = '42501';
  end if;
  d := private.device_by_token(p_store_id, p_device_token);
  -- Un equipo envía de a una: evita números repetidos si se envía desde dos ventanas.
  perform 1 from public.pos_devices where id = d.id for update;
  if d.invoice_series is null then
    raise exception 'Este equipo no tiene serie de factura' using errcode = 'P0001', hint = 'NO_SERIES';
  end if;
  if jsonb_typeof(p_op) is distinct from 'object' then raise exception 'Operación no válida' using errcode = '22023'; end if;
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
    if v_op.store_id <> p_store_id or v_op.device_id <> d.id then raise exception 'Operación no válida' using errcode = '42501'; end if;
    return jsonb_build_object('status', v_op.status, 'sale_id', v_op.sale_id, 'invoice_code', v_op.invoice_code,
                              'issues', v_op.issues, 'error', v_op.error, 'existing', true);
  end if;

  v_code := p_op->>'invoice_code';
  if v_code is null or v_code !~ ('^' || d.invoice_series || '-[0-9]{6,9}$') then
    raise exception 'Número de factura no válido para este equipo' using errcode = '22023';
  end if;
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_seller) then
    raise exception 'El vendedor no pertenece a este establecimiento' using errcode = '42501';
  end if;
  if not private.actor_can(p_store_id, v_seller, 'sales.create') then
    v_issues := v_issues || jsonb_build_object('code', 'SELLER_NOT_ALLOWED');
  end if;
  -- Reloj del equipo adelantado: se usa la hora del servidor.
  if v_at > now() + interval '5 minutes' then
    v_issues := v_issues || jsonb_build_object('code', 'CLOCK_AHEAD', 'device_time', v_at);
    v_at := now();
  elsif v_at < now() - interval '60 days' then
    v_issues := v_issues || jsonb_build_object('code', 'OLD_OPERATION', 'device_time', v_at);
  end if;

  perform set_config('app.offline_sync', 'on', true);
  begin
    v_res := private.sale_register(
      p_store_id, v_id, p_op->'items', coalesce(p_op->'payments', '[]'::jsonb), nullif(p_op->>'customer_id', '')::uuid,
      coalesce(nullif(p_op->>'global_discount', '')::numeric, 0), nullif(p_op->>'cash_received', '')::numeric,
      nullif(p_op->>'due_date', '')::date, p_op->>'notes', false, null, null, v_at, v_seller,
      jsonb_build_object('seller_id', v_seller, 'device_id', d.id, 'invoice_code', v_code, 'series', d.invoice_series,
                         'cash_session_id', p_op->>'cash_session_id'));
    if coalesce((v_res->>'existing')::boolean, false) then
      -- La venta ya había llegado en línea (se cortó el internet al cobrar): no se duplica.
      v_issues := v_issues || jsonb_build_object('code', 'ALREADY_ONLINE', 'invoice', v_res->>'invoice_code', 'device_invoice', v_code);
    end if;
    v_issues := v_issues || coalesce(v_res->'issues', '[]'::jsonb);
    v_status := case when jsonb_array_length(v_issues) > 0 then 'review' else 'applied' end;
  exception when sqlstate '23514' or sqlstate 'P0001' or sqlstate '22023' or sqlstate '22P02' or sqlstate '42501'
                 or sqlstate '23503' or sqlstate 'P0002' then
    -- Error de datos (no de conexión): se guarda para revisión y el equipo deja de reintentar.
    v_status := 'rejected';
    v_error := sqlerrm;
    v_res := null;
  end;
  perform set_config('app.offline_sync', 'off', true);

  insert into public.offline_ops (id, store_id, device_id, kind, seller_id, synced_by, occurred_at, status, issues, error,
                                  sale_id, invoice_code, payload)
  values (v_id, p_store_id, d.id, 'sale', v_seller, v_uid, v_at, v_status, v_issues, v_error,
          (v_res->>'sale_id')::uuid, coalesce(v_res->>'invoice_code', v_code), p_op);
  update public.pos_devices set last_used_at = now() where id = d.id;
  if v_status = 'rejected' then
    perform private.log_audit(p_store_id, 'sale.offline_rejected', 'offline_ops', v_id::text,
      jsonb_build_object('invoice', v_code, 'seller_id', v_seller, 'device_id', d.id, 'error', v_error));
  end if;

  return jsonb_build_object('status', v_status, 'sale_id', v_res->>'sale_id', 'invoice_code', coalesce(v_res->>'invoice_code', v_code),
                            'issues', v_issues, 'error', v_error, 'existing', false);
end;
$$;

revoke all on function private.actor_can(uuid, uuid, text) from public, anon, authenticated;
revoke all on function private.sale_register(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean, uuid, uuid, timestamptz, uuid, jsonb) from public, anon, authenticated;
revoke all on function public.sync_offline_sale(uuid, text, jsonb) from public, anon;
grant execute on function public.sync_offline_sale(uuid, text, jsonb) to authenticated;
