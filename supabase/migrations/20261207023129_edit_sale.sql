-- =====================================================================
-- Edición de ventas
--
-- Una venta registrada nunca se modifica (es un documento). «Editar» hace,
-- en una sola transacción:
--   1. anula la venta original (devuelve inventario, efectivo, banco y crédito)
--   2. registra la venta corregida con un número nuevo, enlazada a la original
-- Así el historial queda completo y todos los saldos cuadran solos.
--
-- Candados:
--   * permiso «sales.edit»; cambiar la fecha pide además «sales.edit_date»
--   * solo ventas de los últimos 30 días; la fecha nueva no puede ser futura
--     ni de hace más de 30 días
--   * motivo obligatorio y bitácora con el antes y el después
--   * una venta se edita una sola vez: luego se edita su versión nueva
--   * ventas al crédito con abonos: no se editan (primero anular los abonos)
--   * reintentos con el mismo identificador de operación no duplican nada
--   * las líneas que ya estaban conservan su precio y costo originales
-- =====================================================================

insert into public.permissions (code, module, description, sort_order) values
  ('sales.edit',      'Ventas', 'Editar ventas (agregar o quitar productos, cliente y pagos)', 45),
  ('sales.edit_date', 'Ventas', 'Cambiar la fecha de una venta al editarla', 46)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

insert into public.role_permissions (store_id, role_id, permission_code)
select r.store_id, r.id, p.code from public.roles r cross join (values ('sales.edit'), ('sales.edit_date')) p(code)
 where r.code = 'admin'
on conflict do nothing;

-- Enlaces entre la venta original y la corregida ---------------------------
alter table public.sales
  add column replaces_sale_id uuid,
  add column replaced_by_sale_id uuid,
  add column edited_by uuid;
alter table public.sales
  add constraint sales_replaces_fk foreign key (replaces_sale_id) references public.sales(id),
  add constraint sales_replaced_by_fk foreign key (replaced_by_sale_id) references public.sales(id) deferrable initially deferred,
  add constraint sales_replaces_unique unique (replaces_sale_id),
  add constraint sales_replaced_by_unique unique (replaced_by_sale_id),
  add constraint sales_replaced_by_voided_chk check (replaced_by_sale_id is null or status = 'voided'),
  add constraint sales_edited_by_chk check ((replaces_sale_id is null) = (edited_by is null));

grant select (replaces_sale_id, replaced_by_sale_id, edited_by) on public.sales to authenticated;

-- El enlace «reemplazada por» se fija en la misma anulación (documento inmutable).
create or replace function private.tg_document_void_only()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_old jsonb := to_jsonb(old) - array['status','voided_by','voided_at','void_reason','replaced_by_sale_id'];
  v_new jsonb := to_jsonb(new) - array['status','voided_by','voided_at','void_reason','replaced_by_sale_id'];
begin
  if current_setting('app.allow_document_void', true) is distinct from 'on' then
    raise exception 'Los documentos de % solo pueden anularse mediante la función autorizada', tg_table_name using errcode = '42501';
  end if;
  if v_old <> v_new then
    raise exception 'Solo se puede cambiar el estado de anulación de %', tg_table_name using errcode = '42501';
  end if;
  if old.status = 'voided' then
    raise exception 'El documento ya está anulado' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- =====================================================================
-- Anulación (núcleo compartido por «Anular» y «Editar»)
-- =====================================================================
create or replace function private.sale_void_apply(p_store_id uuid, p_sale_id uuid, p_reason text, p_label text, p_replaced_by uuid)
returns public.sales
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_sale public.sales;
  v_rec public.receivables;
  v_cash numeric;
  v_session uuid;
  v_item record;
begin
  select * into v_sale from public.sales s where s.id = p_sale_id and s.store_id = p_store_id for update;
  if not found then raise exception 'Venta no encontrada' using errcode = 'P0002'; end if;
  if v_sale.status <> 'completed' then raise exception 'La venta ya está anulada' using errcode = 'P0001'; end if;

  -- Crédito: solo si no tiene abonos aplicados.
  if v_sale.credit_amount > 0 then
    select * into v_rec from public.receivables r where r.sale_id = v_sale.id for update;
    if v_rec.paid_amount > 0 then
      raise exception 'La venta tiene abonos aplicados (%); anúlelos antes de % la venta', v_rec.paid_amount,
        case when p_replaced_by is null then 'anular' else 'editar' end
        using errcode = 'P0001', hint = 'SALE_HAS_PAYMENTS';
    end if;
    perform set_config('app.allow_receivable_update', 'on', true);
    update public.receivables set status = 'voided' where id = v_rec.id;
    perform set_config('app.allow_receivable_update', 'off', true);
    insert into public.customer_account_movements (store_id, customer_id, movement_type, amount, sale_id, description)
    values (p_store_id, v_sale.customer_id, 'charge_void', -v_sale.credit_amount, v_sale.id, p_label || ' ' || v_sale.invoice_code);
  end if;

  -- Efectivo: se devuelve desde la caja abierta de quien anula o edita.
  select coalesce(sum(p.amount), 0) into v_cash from public.sale_payments p where p.sale_id = v_sale.id and p.method = 'cash';
  if v_cash > 0 then
    select s.id into v_session from public.cash_sessions s
     where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open';
    if v_session is null then
      raise exception 'Abra su caja para registrar la devolución del efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
    end if;
    insert into public.cash_movements (store_id, session_id, movement_type, amount, description, reference_type, reference_id)
    values (p_store_id, v_session, 'sale_void', -v_cash, p_label || ' ' || v_sale.invoice_code, 'sale', v_sale.id);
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
            v_item.quantity, v_item.unit_factor, 'sale', v_sale.id, p_label || ' ' || v_sale.invoice_code);
  end loop;

  perform set_config('app.allow_document_void', 'on', true);
  update public.sales
     set status = 'voided', voided_by = (select auth.uid()), voided_at = now(), void_reason = btrim(p_reason),
         replaced_by_sale_id = p_replaced_by
   where id = v_sale.id
  returning * into v_sale;
  perform set_config('app.allow_document_void', 'off', true);
  return v_sale;
end;
$$;

create or replace function public.void_sale(p_store_id uuid, p_sale_id uuid, p_reason text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_sale public.sales;
begin
  perform private.require_permission(p_store_id, 'sales.void');
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo de la anulación' using errcode = '23514';
  end if;
  v_sale := private.sale_void_apply(p_store_id, p_sale_id, p_reason, 'Anulación', null);
  perform private.log_audit(p_store_id, 'sale.void', 'sales', v_sale.id::text,
    jsonb_build_object('invoice', v_sale.invoice_code, 'total', v_sale.total), btrim(p_reason));
end;
$$;

-- =====================================================================
-- Registro de venta (núcleo compartido por «Vender» y «Editar»)
-- =====================================================================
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
  p_created_by uuid default null)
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
begin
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
  if v_discount > v_inherited then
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
    raise exception 'Abra su caja antes de %', case when p_source_sale_id is null then 'vender' else 'editar ventas' end using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;

  -- 6) Registrar ------------------------------------------------------------
  v_num := private.next_number(p_store_id, 'sale');
  v_code := coalesce(nullif(v_set.invoice_prefix, ''), '') || case when coalesce(v_set.invoice_prefix, '') <> '' then '-' else '' end
            || lpad(v_num::text, 6, '0');

  insert into public.sales (id, store_id, sale_number, invoice_code, client_op_id, customer_id, cash_session_id, sale_type,
                            subtotal, discount_total, total, cost_total, paid_amount, credit_amount, cash_received,
                            change_amount, customer_prev_balance, customer_new_balance, due_date, notes,
                            discount_authorized_by, credit_override_by, created_by, created_at, replaces_sale_id, edited_by)
  values (coalesce(p_new_sale_id, gen_random_uuid()), p_store_id, v_num, v_code, p_client_op_id, p_customer_id, v_session, v_type,
          v_subtotal, v_discount, v_total, v_cost_total, v_paid, v_credit, v_received,
          v_change, v_prev, v_new, case when v_credit > 0 then v_due end,
          nullif(btrim(coalesce(p_notes, '')), ''), v_disc_by, v_override_by, coalesce(p_created_by, v_uid),
          coalesce(p_created_at, now()), p_source_sale_id, case when p_source_sale_id is not null then v_uid end)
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
    insert into public.sale_payments (store_id, sale_id, method, amount, reference, bank_account_id)
    values (p_store_id, v_sale_id, v_pay->>'method', (v_pay->>'amount')::numeric,
            nullif(btrim(coalesce(v_pay->>'reference', '')), ''), nullif(v_pay->>'bank_account_id', '')::uuid);
  end loop;

  if v_cash > 0 then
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
  perform private.log_audit(p_store_id, 'sale.create', 'sales', v_sale_id::text,
    jsonb_build_object('invoice', v_code, 'total', v_total, 'type', v_type, 'discount', v_discount,
                       'credit_override', v_override_by is not null, 'discount_override', v_disc_by is not null));
  end if;

  return jsonb_build_object('sale_id', v_sale_id, 'invoice_code', v_code, 'total', v_total,
                            'change_amount', v_change, 'existing', false, 'type', v_type, 'discount', v_discount);
end;
$$;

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
  v_res jsonb;
begin
  perform private.require_permission(p_store_id, 'sales.create');
  -- Las líneas de una venta nueva no pueden reclamar precios de otra venta.
  if jsonb_typeof(p_items) = 'array' and exists (
       select 1 from jsonb_array_elements(p_items) e where nullif(e.value->>'source_item_id', '') is not null) then
    raise exception 'Línea no válida' using errcode = '22023';
  end if;
  v_res := private.sale_register(p_store_id, p_client_op_id, p_items, p_payments, p_customer_id, p_global_discount,
                                 p_cash_received, p_due_date, p_notes, p_credit_override);
  return v_res - 'type' - 'discount';
end;
$$;

-- =====================================================================
-- Editar venta
-- =====================================================================
create or replace function public.edit_sale(
  p_store_id uuid,
  p_sale_id uuid,
  p_client_op_id uuid,
  p_reason text,
  p_items jsonb,
  p_payments jsonb default '[]'::jsonb,
  p_customer_id uuid default null,
  p_sale_date timestamptz default null,
  p_due_date date default null,
  p_notes text default null,
  p_credit_override boolean default false)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_window constant interval := interval '30 days';
  v_orig public.sales;
  v_dup public.sales;
  v_date timestamptz;
  v_date_changed boolean;
  v_new_id uuid := gen_random_uuid();
  v_res jsonb;
  v_reason text := btrim(coalesce(p_reason, ''));
  v_cash numeric := 0;
  v_old_items jsonb;
  v_new_items jsonb;
begin
  perform private.require_permission(p_store_id, 'sales.edit');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  if length(v_reason) < 3 then
    raise exception 'Indique el motivo del cambio' using errcode = '23514';
  end if;
  if length(v_reason) > 300 then
    raise exception 'El motivo es demasiado largo (máx. 300 caracteres)' using errcode = '23514';
  end if;

  -- Anti duplicado: un reintento devuelve la edición ya registrada.
  select * into v_dup from public.sales s where s.store_id = p_store_id and s.client_op_id = p_client_op_id;
  if found then
    if v_dup.replaces_sale_id is distinct from p_sale_id then
      raise exception 'Operación duplicada' using errcode = '23505';
    end if;
    return jsonb_build_object('sale_id', v_dup.id, 'invoice_code', v_dup.invoice_code, 'total', v_dup.total, 'existing', true);
  end if;

  -- Candado: la venta original queda bloqueada hasta terminar (dos ediciones a la vez no se cruzan).
  select * into v_orig from public.sales s where s.id = p_sale_id and s.store_id = p_store_id for update;
  if not found then raise exception 'Venta no encontrada' using errcode = 'P0002'; end if;
  if v_orig.status <> 'completed' then
    if v_orig.replaced_by_sale_id is not null then
      raise exception 'Esta venta ya fue editada. Edite la versión vigente (%)',
        (select s.invoice_code from public.sales s where s.id = v_orig.replaced_by_sale_id)
        using errcode = 'P0001', hint = 'SALE_ALREADY_EDITED';
    end if;
    raise exception 'La venta está anulada y no se puede editar' using errcode = 'P0001', hint = 'SALE_VOIDED';
  end if;
  if v_orig.created_at < now() - v_window then
    raise exception 'Solo se pueden editar ventas de los últimos 30 días' using errcode = 'P0001', hint = 'SALE_TOO_OLD';
  end if;

  -- Fecha: se conserva salvo que se indique otra (con permiso).
  v_date_changed := p_sale_date is not null and abs(extract(epoch from (p_sale_date - v_orig.created_at))) >= 60;
  v_date := case when v_date_changed then p_sale_date else v_orig.created_at end;
  if v_date_changed then
    perform private.require_permission(p_store_id, 'sales.edit_date');
    if v_date > now() + interval '1 minute' then
      raise exception 'La fecha de la venta no puede ser futura' using errcode = '23514';
    end if;
    if v_date < now() - v_window then
      raise exception 'La fecha no puede ser de hace más de 30 días' using errcode = '23514';
    end if;
  end if;

  if (v_orig.credit_amount > 0) and exists (
       select 1 from public.receivables r where r.sale_id = v_orig.id and r.paid_amount > 0) then
    raise exception 'Esta venta al crédito ya tiene abonos. Para editarla, primero anule los abonos.'
      using errcode = 'P0001', hint = 'SALE_HAS_PAYMENTS';
  end if;

  -- Antes y después, para la bitácora.
  select coalesce(jsonb_agg(jsonb_build_object('p', i.product_name, 'u', i.unit_name, 'q', i.quantity, 't', i.line_total) order by i.line_no), '[]')
    into v_old_items from public.sale_items i where i.sale_id = v_orig.id;

  -- 1) Anular la original (enlazada a la nueva).
  perform private.sale_void_apply(p_store_id, v_orig.id, 'Venta editada: ' || v_reason, 'Edición', v_new_id);

  -- 2) Registrar la corregida, con el vendedor y la fecha de la original.
  select coalesce(sum((e.value->>'amount')::numeric), 0) into v_cash
    from jsonb_array_elements(coalesce(p_payments, '[]'::jsonb)) e where e.value->>'method' = 'cash';
  v_res := private.sale_register(p_store_id, p_client_op_id, p_items, p_payments, p_customer_id, 0,
                                 nullif(v_cash, 0), p_due_date, coalesce(p_notes, v_orig.notes), p_credit_override,
                                 v_orig.id, v_new_id, v_date, v_orig.created_by);

  select coalesce(jsonb_agg(jsonb_build_object('p', i.product_name, 'u', i.unit_name, 'q', i.quantity, 't', i.line_total) order by i.line_no), '[]')
    into v_new_items from public.sale_items i where i.sale_id = v_new_id;

  perform private.log_audit(p_store_id, 'sale.edit', 'sales', v_new_id::text,
    jsonb_build_object(
      'before', jsonb_build_object('invoice', v_orig.invoice_code, 'total', v_orig.total, 'date', v_orig.created_at,
                                   'customer_id', v_orig.customer_id, 'type', v_orig.sale_type, 'items', v_old_items),
      'after', jsonb_build_object('invoice', v_res->>'invoice_code', 'total', (v_res->>'total')::numeric, 'date', v_date,
                                  'customer_id', p_customer_id, 'type', v_res->>'type', 'items', v_new_items),
      'date_changed', v_date_changed),
    v_reason);

  return jsonb_build_object('sale_id', v_new_id, 'invoice_code', v_res->>'invoice_code', 'total', (v_res->>'total')::numeric,
                            'previous_invoice', v_orig.invoice_code, 'previous_total', v_orig.total, 'existing', false);
end;
$$;

-- =====================================================================
-- Reporte de ventas: las reemplazadas por una edición no son «anuladas»
-- =====================================================================
create or replace function public.report_sales(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_tz text;
  v_cost boolean;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  select s.timezone into v_tz from public.stores s where s.id = p_store_id;
  v_cost := private.has_permission(p_store_id, 'products.view_cost');

  with s as (
    select x.* from public.sales x
     where x.store_id = p_store_id and x.created_at >= b.v_start and x.created_at < b.v_end),
  ok as (select * from s where status = 'completed'),
  ev as (select * from private.profit_events(p_store_id, b.v_start, b.v_end)),
  pay as (
    select p.method, sum(p.amount) as amount from public.sale_payments p join ok on ok.id = p.sale_id group by p.method),
  col as (
    select c.method, sum(c.amount) as amount, count(*) as n from public.customer_payments c
     where c.store_id = p_store_id and c.status = 'applied' and c.created_at >= b.v_start and c.created_at < b.v_end
     group by c.method)
  select jsonb_build_object(
    'from', p_from, 'to', p_to, 'cost_visible', v_cost,
    'totals', (select jsonb_build_object(
        'count', count(*),
        'total', coalesce(sum(total), 0),
        'subtotal', coalesce(sum(subtotal), 0),
        'discounts', coalesce(sum(discount_total), 0),
        'paid', coalesce(sum(paid_amount), 0),
        'credit', coalesce(sum(credit_amount), 0),
        'cash_count', count(*) filter (where sale_type = 'cash'),
        'cash_total', coalesce(sum(total) filter (where sale_type = 'cash'), 0),
        'credit_count', count(*) filter (where sale_type <> 'cash'),
        'credit_sales_total', coalesce(sum(total) filter (where sale_type <> 'cash'), 0),
        'average', case when count(*) > 0 then round(sum(total) / count(*), 2) else 0 end,
        'cost', case when v_cost then coalesce(sum(cost_total), 0) end,
        -- Ganancia cobrada: contado al vender + parte de cada abono a ventas al crédito.
        'profit', case when v_cost then (select coalesce(sum(profit), 0) from ev) end,
        'profit_from_payments', case when v_cost then (select coalesce(sum(profit), 0) from ev where source = 'payment') end,
        -- Ganancia de las ventas del periodo, cobrada o no.
        'profit_sales', case when v_cost then coalesce(sum(total - cost_total), 0) end,
        -- Lo que aún falta cobrar de esas ventas: llega con los abonos.
        'profit_pending', case when v_cost then (select coalesce(sum(round(rv.balance * (x.total - x.cost_total) / x.total, 2)), 0)
            from ok x join public.receivables rv on rv.sale_id = x.id
           where rv.status = 'open' and rv.balance > 0 and x.total > 0) end) from ok),
    -- Las ventas reemplazadas por una edición no cuentan como anuladas.
    'voided', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where status = 'voided' and replaced_by_sale_id is null),
    'edited', (select jsonb_build_object('count', count(*)) from s where status = 'voided' and replaced_by_sale_id is not null),
    'by_method', jsonb_build_object(
      'cash', coalesce((select amount from pay where method = 'cash'), 0),
      'card', coalesce((select amount from pay where method = 'card'), 0),
      'transfer', coalesce((select amount from pay where method = 'transfer'), 0),
      'credit', (select coalesce(sum(credit_amount), 0) from ok)),
    'collections', jsonb_build_object(
      'count', coalesce((select sum(n) from col), 0),
      'total', coalesce((select sum(amount) from col), 0),
      'cash', coalesce((select amount from col where method = 'cash'), 0),
      'card', coalesce((select amount from col where method = 'card'), 0),
      'transfer', coalesce((select amount from col where method = 'transfer'), 0)),
    'by_day', coalesce((
      select jsonb_agg(jsonb_build_object('day', d.day, 'count', coalesce(v.n, 0), 'total', coalesce(v.total, 0),
                                          'cash_total', coalesce(v.cash_total, 0), 'credit', coalesce(v.credit, 0),
                                          'profit', case when v_cost then coalesce(e.profit, 0) end) order by d.day)
        from (select (ok.created_at at time zone v_tz)::date as day from ok
              union
              select (ev.at at time zone v_tz)::date from ev where v_cost) d
        left join (select (ok.created_at at time zone v_tz)::date as day, count(*) as n, sum(ok.total) as total,
                          coalesce(sum(ok.total) filter (where ok.sale_type = 'cash'), 0) as cash_total,
                          sum(ok.credit_amount) as credit
                     from ok group by 1) v on v.day = d.day
        left join (select (ev.at at time zone v_tz)::date as day, sum(ev.profit) as profit from ev group by 1) e on e.day = d.day), '[]'::jsonb),
    'by_seller', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', d.created_by, 'name', private.user_name(d.created_by), 'count', d.n,
                                          'total', d.total, 'credit', d.credit) order by d.total desc)
        from (select ok.created_by, count(*) as n, sum(ok.total) as total, sum(ok.credit_amount) as credit
                from ok group by ok.created_by) d), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- Privilegios -------------------------------------------------------------
revoke all on function private.sale_void_apply(uuid, uuid, text, text, uuid) from public, anon, authenticated;
revoke all on function private.sale_register(uuid, uuid, jsonb, jsonb, uuid, numeric, numeric, date, text, boolean, uuid, uuid, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.edit_sale(uuid, uuid, uuid, text, jsonb, jsonb, uuid, timestamptz, date, text, boolean) from public, anon;
grant execute on function public.edit_sale(uuid, uuid, uuid, text, jsonb, jsonb, uuid, timestamptz, date, text, boolean) to authenticated;
