-- =====================================================================
-- Bancos: cuentas bancarias y sus movimientos.
-- Lo cobrado con tarjeta o transferencia (ventas y abonos) entra a una
-- cuenta bancaria, no a la caja. Anular la venta/abono lo revierte.
-- =====================================================================

-- Permisos ---------------------------------------------------------------
insert into public.permissions (code, module, description, sort_order) values
  ('banks.view',   'Bancos', 'Consultar cuentas bancarias, saldos y movimientos', 85),
  ('banks.manage', 'Bancos', 'Crear cuentas bancarias y registrar depósitos, retiros y comisiones', 86)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

-- El rol administrador de cada negocio existente recibe los permisos nuevos
insert into public.role_permissions (store_id, role_id, permission_code)
select r.store_id, r.id, p.code from public.roles r cross join (values ('banks.view'), ('banks.manage')) p(code)
 where r.code = 'admin'
on conflict do nothing;

-- Cuentas ----------------------------------------------------------------
create table public.bank_accounts (
  id               uuid primary key default gen_random_uuid(),
  store_id         uuid not null references public.stores(id) on delete restrict,
  name             text not null check (length(btrim(name)) between 2 and 60),
  bank_name        text not null check (length(btrim(bank_name)) between 2 and 60),
  account_number   text check (account_number is null or account_number ~ '^[0-9A-Za-z -]{2,34}$'),
  opening_balance  numeric(14,2) not null default 0 check (opening_balance = round(opening_balance, 2)),
  accepts_card     boolean not null default true,
  accepts_transfer boolean not null default true,
  active           boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (store_id, id)
);
comment on table public.bank_accounts is 'Cuentas bancarias del negocio. El saldo = saldo inicial + movimientos.';
create unique index bank_accounts_name_uq on public.bank_accounts (store_id, lower(btrim(name)));
create trigger bank_accounts_stamp before insert or update on public.bank_accounts for each row execute function private.tg_stamp();
create trigger bank_accounts_audit after insert or update on public.bank_accounts for each row execute function private.tg_audit();
create trigger bank_accounts_no_delete before delete on public.bank_accounts for each row execute function private.tg_forbid_delete();

-- Movimientos (inmutables) -----------------------------------------------
create table public.bank_movements (
  id             bigint generated always as identity primary key,
  store_id       uuid not null,
  account_id     uuid not null,
  movement_type  text not null check (movement_type in (
                   'sale','customer_payment','deposit','cash_deposit','interest',
                   'withdrawal','fee','sale_void','payment_void')),
  amount         numeric(14,2) not null check (amount <> 0 and amount = round(amount, 2)),
  description    text check (description is null or length(description) <= 300),
  reference_type text check (reference_type is null or reference_type in ('sale','customer_payment','cash_session')),
  reference_id   uuid,
  client_op_id   uuid,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  foreign key (store_id, account_id) references public.bank_accounts(store_id, id),
  check (
    (movement_type in ('sale','customer_payment','deposit','cash_deposit','interest') and amount > 0) or
    (movement_type in ('withdrawal','fee','sale_void','payment_void') and amount < 0)
  )
);
comment on table public.bank_movements is 'Entradas y salidas de cada cuenta bancaria. Solo se escriben mediante funciones y triggers autorizados.';
create index bank_movements_account_idx on public.bank_movements (account_id, created_at desc);
create index bank_movements_store_idx on public.bank_movements (store_id, created_at desc);
create index bank_movements_ref_idx on public.bank_movements (reference_type, reference_id);
create unique index bank_movements_client_op_uq on public.bank_movements (store_id, client_op_id) where client_op_id is not null;
create trigger bank_movements_no_update before update on public.bank_movements for each row execute function private.tg_forbid_update();
create trigger bank_movements_no_delete before delete on public.bank_movements for each row execute function private.tg_forbid_delete();

-- Cuenta de destino en los cobros ---------------------------------------
alter table public.sale_payments add column bank_account_id uuid;
alter table public.sale_payments add constraint sale_payments_bank_fk foreign key (store_id, bank_account_id) references public.bank_accounts(store_id, id);
alter table public.customer_payments add column bank_account_id uuid;
alter table public.customer_payments add constraint customer_payments_bank_fk foreign key (store_id, bank_account_id) references public.bank_accounts(store_id, id);
create index sale_payments_bank_idx on public.sale_payments (bank_account_id) where bank_account_id is not null;
create index customer_payments_bank_idx on public.customer_payments (bank_account_id) where bank_account_id is not null;

-- Cuentas predeterminadas por forma de pago
alter table public.business_settings add column default_card_account_id uuid;
alter table public.business_settings add column default_transfer_account_id uuid;
alter table public.business_settings add constraint business_settings_card_acc_fk foreign key (store_id, default_card_account_id) references public.bank_accounts(store_id, id);
alter table public.business_settings add constraint business_settings_transfer_acc_fk foreign key (store_id, default_transfer_account_id) references public.bank_accounts(store_id, id);

-- Seguridad ---------------------------------------------------------------
alter table public.bank_accounts enable row level security;
alter table public.bank_movements enable row level security;
revoke all on public.bank_accounts, public.bank_movements from anon, authenticated;
grant select on public.bank_accounts, public.bank_movements to authenticated;
grant insert (store_id, name, bank_name, account_number, opening_balance, accepts_card, accepts_transfer, active) on public.bank_accounts to authenticated;
grant update (name, bank_name, account_number, accepts_card, accepts_transfer, active) on public.bank_accounts to authenticated;
grant update (default_card_account_id, default_transfer_account_id) on public.business_settings to authenticated;

-- Quien cobra necesita ver las cuentas activas para elegir el destino;
-- el detalle y los saldos solo con banks.view.
create policy bank_accounts_select on public.bank_accounts for select to authenticated
  using (store_id in (select private.stores_with_permission('banks.view'))
         or (active and store_id in (select private.stores_with_permission('sales.create')))
         or (active and store_id in (select private.stores_with_permission('payments.create'))));
create policy bank_accounts_insert on public.bank_accounts for insert to authenticated
  with check (store_id in (select private.stores_with_permission('banks.manage')));
create policy bank_accounts_update on public.bank_accounts for update to authenticated
  using (store_id in (select private.stores_with_permission('banks.manage')))
  with check (store_id in (select private.stores_with_permission('banks.manage')));
create policy bank_movements_select on public.bank_movements for select to authenticated
  using (store_id in (select private.stores_with_permission('banks.view')));

-- La cuenta predeterminada solo puede ser una cuenta activa del negocio
create or replace function private.tg_validate_default_accounts()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.default_card_account_id is distinct from old.default_card_account_id and new.default_card_account_id is not null
     and not exists (select 1 from public.bank_accounts a where a.id = new.default_card_account_id and a.store_id = new.store_id and a.active and a.accepts_card) then
    raise exception 'La cuenta para tarjeta debe estar activa y aceptar tarjeta' using errcode = '23514';
  end if;
  if new.default_transfer_account_id is distinct from old.default_transfer_account_id and new.default_transfer_account_id is not null
     and not exists (select 1 from public.bank_accounts a where a.id = new.default_transfer_account_id and a.store_id = new.store_id and a.active and a.accepts_transfer) then
    raise exception 'La cuenta para transferencias debe estar activa y aceptar transferencias' using errcode = '23514';
  end if;
  return new;
end $$;
revoke all on function private.tg_validate_default_accounts() from public, anon, authenticated;
create trigger business_settings_bank_validate before update on public.business_settings for each row execute function private.tg_validate_default_accounts();

-- =====================================================================
-- Resolución de la cuenta destino (tarjeta / transferencia)
-- =====================================================================
create or replace function private.resolve_bank_account(p_store uuid, p_method text, p_account uuid)
returns uuid
language plpgsql stable security definer set search_path = ''
as $$
declare v_id uuid; v_n int;
begin
  if p_method not in ('card','transfer') then
    if p_account is not null then raise exception 'El efectivo no se asigna a una cuenta bancaria' using errcode = '23514'; end if;
    return null;
  end if;
  if p_account is not null then
    if not exists (select 1 from public.bank_accounts a where a.id = p_account and a.store_id = p_store and a.active
                   and ((p_method = 'card' and a.accepts_card) or (p_method = 'transfer' and a.accepts_transfer))) then
      raise exception 'La cuenta bancaria elegida no está activa o no acepta %', case p_method when 'card' then 'tarjeta' else 'transferencias' end
        using errcode = '23514', hint = 'BANK_ACCOUNT_INVALID';
    end if;
    return p_account;
  end if;
  select case p_method when 'card' then s.default_card_account_id else s.default_transfer_account_id end into v_id
    from public.business_settings s where s.store_id = p_store;
  if v_id is not null and exists (select 1 from public.bank_accounts a where a.id = v_id and a.active) then return v_id; end if;
  select count(*), min(a.id::text)::uuid into v_n, v_id from public.bank_accounts a
   where a.store_id = p_store and a.active and ((p_method = 'card' and a.accepts_card) or (p_method = 'transfer' and a.accepts_transfer));
  if v_n = 1 then return v_id; end if;
  raise exception '%', case when v_n = 0
      then 'Registre una cuenta bancaria en «Bancos» para cobrar con ' || case p_method when 'card' then 'tarjeta' else 'transferencia' end
      else 'Elija la cuenta bancaria donde entra el pago' end
    using errcode = 'P0001', hint = 'BANK_ACCOUNT_REQUIRED';
end;
$$;
revoke all on function private.resolve_bank_account(uuid, text, uuid) from public, anon, authenticated;

-- Triggers: cobros con tarjeta/transferencia → movimiento bancario
create or replace function private.tg_payment_bank()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_desc text;
begin
  if tg_op = 'INSERT' then
    new.bank_account_id := private.resolve_bank_account(new.store_id, new.method, new.bank_account_id);
    return new;
  end if;
  return new;
end;
$$;

create or replace function private.tg_payment_bank_after()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_code text;
begin
  if new.bank_account_id is null then return null; end if;
  if tg_table_name = 'sale_payments' then
    select s.invoice_code into v_code from public.sales s where s.id = new.sale_id;
    insert into public.bank_movements (store_id, account_id, movement_type, amount, description, reference_type, reference_id, created_by)
    values (new.store_id, new.bank_account_id, 'sale', new.amount,
            'Venta ' || coalesce(v_code, '') || case new.method when 'card' then ' · tarjeta' else ' · transferencia' end
              || coalesce(' · ref. ' || new.reference, ''), 'sale', new.sale_id, (select auth.uid()));
  else
    insert into public.bank_movements (store_id, account_id, movement_type, amount, description, reference_type, reference_id, created_by)
    values (new.store_id, new.bank_account_id, 'customer_payment', new.amount,
            'Abono R-' || lpad(new.payment_number::text, 6, '0') || case new.method when 'card' then ' · tarjeta' else ' · transferencia' end
              || coalesce(' · ref. ' || new.reference, ''), 'customer_payment', new.id, new.created_by);
  end if;
  return null;
end;
$$;

-- Anulaciones → reverso en el banco
create or replace function private.tg_void_bank()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not (old.status <> 'voided' and new.status = 'voided') then return null; end if;
  if tg_table_name = 'sales' then
    insert into public.bank_movements (store_id, account_id, movement_type, amount, description, reference_type, reference_id, created_by)
    select p.store_id, p.bank_account_id, 'sale_void', -p.amount, 'Anulación venta ' || new.invoice_code, 'sale', new.id, (select auth.uid())
      from public.sale_payments p where p.sale_id = new.id and p.bank_account_id is not null;
  elsif new.bank_account_id is not null then
    insert into public.bank_movements (store_id, account_id, movement_type, amount, description, reference_type, reference_id, created_by)
    values (new.store_id, new.bank_account_id, 'payment_void', -new.amount,
            'Anulación abono R-' || lpad(new.payment_number::text, 6, '0'), 'customer_payment', new.id, (select auth.uid()));
  end if;
  return null;
end;
$$;
revoke all on function private.tg_payment_bank(), private.tg_payment_bank_after(), private.tg_void_bank() from public, anon, authenticated;

create trigger sale_payments_bank before insert on public.sale_payments for each row execute function private.tg_payment_bank();
create trigger sale_payments_bank_after after insert on public.sale_payments for each row execute function private.tg_payment_bank_after();
create trigger customer_payments_bank before insert on public.customer_payments for each row execute function private.tg_payment_bank();
create trigger customer_payments_bank_after after insert on public.customer_payments for each row execute function private.tg_payment_bank_after();
create trigger sales_void_bank after update of status on public.sales for each row execute function private.tg_void_bank();
create trigger customer_payments_void_bank after update of status on public.customer_payments for each row execute function private.tg_void_bank();

-- =====================================================================
-- Venta: cada pago puede indicar bank_account_id (tarjeta/transferencia).
-- Sin cuenta, se usa la predeterminada de la forma de pago.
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
    insert into public.sale_payments (store_id, sale_id, method, amount, reference, bank_account_id)
    values (p_store_id, v_sale_id, v_pay->>'method', (v_pay->>'amount')::numeric,
            nullif(btrim(coalesce(v_pay->>'reference', '')), ''), nullif(v_pay->>'bank_account_id', '')::uuid);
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
-- Abono: nuevo parámetro p_bank_account_id
-- =====================================================================
drop function if exists public.register_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb);
create or replace function public.register_customer_payment(
  p_store_id uuid,
  p_client_op_id uuid,
  p_customer_id uuid,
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
                                        notes, cash_session_id, balance_before, balance_after, created_by, bank_account_id)
  values (p_store_id, v_num, p_client_op_id, p_customer_id, p_amount, p_method,
          nullif(btrim(coalesce(p_reference, '')), ''), nullif(btrim(coalesce(p_notes, '')), ''),
          v_session, v_balance, v_after, v_uid, p_bank_account_id)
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
revoke all on function public.register_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb, uuid) from public, anon;
grant execute on function public.register_customer_payment(uuid, uuid, uuid, numeric, text, text, text, jsonb, uuid) to authenticated;

-- =====================================================================
-- Resumen de cuentas con saldo
-- =====================================================================
create or replace function public.bank_accounts_summary(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare v_from timestamptz; v_to timestamptz;
begin
  perform private.require_permission(p_store_id, 'banks.view');
  select r.v_start, r.v_end into v_from, v_to
    from private.report_bounds(p_store_id, date_trunc('month', private.store_today(p_store_id))::date, private.store_today(p_store_id)) r;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', a.id, 'name', a.name, 'bank_name', a.bank_name, 'account_number', a.account_number,
      'accepts_card', a.accepts_card, 'accepts_transfer', a.accepts_transfer, 'active', a.active,
      'opening_balance', a.opening_balance,
      'balance', a.opening_balance + coalesce((select sum(m.amount) from public.bank_movements m where m.account_id = a.id), 0),
      'month_in', coalesce((select sum(m.amount) from public.bank_movements m where m.account_id = a.id and m.amount > 0 and m.created_at >= v_from and m.created_at < v_to), 0),
      'month_out', coalesce((select -sum(m.amount) from public.bank_movements m where m.account_id = a.id and m.amount < 0 and m.created_at >= v_from and m.created_at < v_to), 0),
      'is_default_card', a.id = s.default_card_account_id,
      'is_default_transfer', a.id = s.default_transfer_account_id
    ) order by a.active desc, a.name)
    from public.bank_accounts a join public.business_settings s on s.store_id = a.store_id
    where a.store_id = p_store_id), '[]'::jsonb);
end;
$$;

-- =====================================================================
-- Movimiento manual: depósito, interés, retiro, comisión
-- =====================================================================
create or replace function public.register_bank_movement(
  p_store_id uuid, p_account_id uuid, p_type text, p_amount numeric, p_description text, p_client_op_id uuid)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id bigint;
begin
  perform private.require_permission(p_store_id, 'banks.manage');
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select m.id into v_id from public.bank_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  if p_type is null or p_type not in ('deposit','interest','withdrawal','fee') then
    raise exception 'Tipo de movimiento no válido' using errcode = '23514';
  end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 999999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  if length(btrim(coalesce(p_description, ''))) < 3 or length(p_description) > 300 then
    raise exception 'Describa el movimiento (3 a 300 caracteres)' using errcode = '23514';
  end if;
  perform 1 from public.bank_accounts a where a.id = p_account_id and a.store_id = p_store_id and a.active for update;
  if not found then raise exception 'Cuenta bancaria no válida o inactiva' using errcode = '23514'; end if;
  select m.id into v_id from public.bank_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  insert into public.bank_movements (store_id, account_id, movement_type, amount, description, client_op_id, created_by)
  values (p_store_id, p_account_id, p_type, case when p_type in ('withdrawal','fee') then -p_amount else p_amount end,
          btrim(p_description), p_client_op_id, (select auth.uid()))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'bank.' || p_type, 'bank_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'account_id', p_account_id), btrim(p_description));
  return v_id;
end;
$$;

-- =====================================================================
-- Depositar efectivo de la caja al banco (sale de la caja, entra al banco)
-- =====================================================================
create or replace function public.deposit_cash_to_bank(
  p_store_id uuid, p_account_id uuid, p_amount numeric, p_description text, p_client_op_id uuid)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare v_session uuid; v_id bigint; v_acc public.bank_accounts; v_desc text;
begin
  if not private.has_any_permission(p_store_id, array['banks.manage','cash.manage']) then
    raise exception 'No tiene permiso para depositar al banco' using errcode = '42501';
  end if;
  if p_client_op_id is null then raise exception 'Falta el identificador de operación' using errcode = '22023'; end if;
  select m.id into v_id from public.bank_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) or p_amount > 999999999 then
    raise exception 'Monto no válido' using errcode = '23514';
  end if;
  select * into v_acc from public.bank_accounts a where a.id = p_account_id and a.store_id = p_store_id and a.active;
  if not found then raise exception 'Cuenta bancaria no válida o inactiva' using errcode = '23514'; end if;
  select s.id into v_session from public.cash_sessions s
   where s.store_id = p_store_id and s.opened_by = (select auth.uid()) and s.status = 'open' for update;
  if v_session is null then
    raise exception 'Abra su caja para depositar efectivo' using errcode = 'P0001', hint = 'CASH_SESSION_REQUIRED';
  end if;
  select m.id into v_id from public.bank_movements m where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
  if v_id is not null then return v_id; end if;
  if p_amount > private.cash_expected(v_session) then
    raise exception 'No hay suficiente efectivo en caja (disponible %)', private.cash_expected(v_session)
      using errcode = 'P0001', hint = 'INSUFFICIENT_CASH';
  end if;
  v_desc := left('Depósito a ' || v_acc.name || coalesce(' · ' || nullif(btrim(coalesce(p_description, '')), ''), ''), 300);
  insert into public.cash_movements (store_id, session_id, movement_type, amount, description, client_op_id, created_by)
  values (p_store_id, v_session, 'expense', -p_amount, v_desc, p_client_op_id, (select auth.uid()));
  insert into public.bank_movements (store_id, account_id, movement_type, amount, description, reference_type, reference_id, client_op_id, created_by)
  values (p_store_id, p_account_id, 'cash_deposit', p_amount, left('Depósito de efectivo de caja' || coalesce(' · ' || nullif(btrim(coalesce(p_description, '')), ''), ''), 300),
          'cash_session', v_session, p_client_op_id, (select auth.uid()))
  returning id into v_id;
  perform private.log_audit(p_store_id, 'bank.cash_deposit', 'bank_movements', v_id::text,
    jsonb_build_object('amount', p_amount, 'account_id', p_account_id, 'session_id', v_session), nullif(btrim(coalesce(p_description, '')), ''));
  return v_id;
end;
$$;

revoke all on function public.bank_accounts_summary(uuid) from public, anon;
revoke all on function public.register_bank_movement(uuid, uuid, text, numeric, text, uuid) from public, anon;
revoke all on function public.deposit_cash_to_bank(uuid, uuid, numeric, text, uuid) from public, anon;
grant execute on function public.bank_accounts_summary(uuid) to authenticated;
grant execute on function public.register_bank_movement(uuid, uuid, text, numeric, text, uuid) to authenticated;
grant execute on function public.deposit_cash_to_bank(uuid, uuid, numeric, text, uuid) to authenticated;
