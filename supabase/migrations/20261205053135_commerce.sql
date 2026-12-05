-- =====================================================================
-- 0300 · Clientes, créditos, caja, ventas y compras
-- =====================================================================
-- Principios:
--  * Ventas, abonos, movimientos de caja y de cuenta son INMUTABLES.
--    Solo se permiten transiciones de anulación (status → 'voided') hechas
--    por funciones RPC, que además generan los movimientos de reversión.
--  * El saldo del cliente (customer_accounts.balance) solo cambia mediante
--    customer_account_movements (libro mayor del cliente).
--  * Cada venta al crédito genera una cuenta por cobrar (receivables)
--    ligada a la venta original. Los abonos se aplican a cuentas por cobrar
--    mediante payment_allocations.
--  * Idempotencia: ventas, compras y abonos llevan client_op_id único por
--    tienda; un reintento devuelve el documento existente.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Clientes
-- ---------------------------------------------------------------------
create table public.customers (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.stores(id) on delete restrict,
  full_name      text not null check (length(btrim(full_name)) between 2 and 160),
  phone          text check (phone is null or length(phone) <= 40),
  address        text check (address is null or length(address) <= 300),
  id_number      text check (id_number is null or length(id_number) <= 40),
  credit_limit   numeric(14,2) not null default 0 check (credit_limit >= 0),
  credit_days    integer check (credit_days is null or credit_days between 1 and 365),
  credit_blocked boolean not null default false,
  active         boolean not null default true,
  notes          text check (notes is null or length(notes) <= 1000),
  created_at     timestamptz not null default now(),
  created_by     uuid,
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  unique (store_id, id)
);
create unique index customers_id_number_uq on public.customers (store_id, lower(id_number)) where id_number is not null;
create index customers_name_idx on public.customers (store_id, lower(full_name));
create index customers_phone_idx on public.customers (store_id, phone);

create table public.customer_accounts (
  customer_id uuid primary key,
  store_id    uuid not null,
  balance     numeric(14,2) not null default 0,
  updated_at  timestamptz not null default now(),
  foreign key (store_id, customer_id) references public.customers(store_id, id)
);
comment on table public.customer_accounts is 'Saldo pendiente del cliente. SOLO lo modifica el libro mayor (customer_account_movements).';
create index customer_accounts_store_idx on public.customer_accounts (store_id) where balance <> 0;

-- ---------------------------------------------------------------------
-- Caja
-- ---------------------------------------------------------------------
create table public.cash_registers (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.stores(id) on delete restrict,
  name       text not null check (length(btrim(name)) between 2 and 60),
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (store_id, id)
);
create unique index cash_registers_name_uq on public.cash_registers (store_id, lower(btrim(name)));

create table public.cash_sessions (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null,
  register_id     uuid not null,
  status          text not null default 'open' check (status in ('open','closed')),
  opened_by       uuid not null,
  opened_at       timestamptz not null default now(),
  opening_amount  numeric(14,2) not null check (opening_amount >= 0),
  closed_by       uuid,
  closed_at       timestamptz,
  expected_amount numeric(14,2),
  counted_amount  numeric(14,2) check (counted_amount is null or counted_amount >= 0),
  difference      numeric(14,2),
  notes           text check (notes is null or length(notes) <= 1000),
  close_notes     text check (close_notes is null or length(close_notes) <= 1000),
  unique (store_id, id),
  foreign key (store_id, register_id) references public.cash_registers(store_id, id),
  check ((status = 'open') = (closed_at is null)),
  check (status = 'open' or (closed_by is not null and expected_amount is not null and counted_amount is not null and difference is not null))
);
create unique index cash_sessions_open_register_uq on public.cash_sessions (register_id) where status = 'open';
create unique index cash_sessions_open_user_uq on public.cash_sessions (store_id, opened_by) where status = 'open';
create index cash_sessions_store_idx on public.cash_sessions (store_id, opened_at desc);

create table public.cash_movements (
  id             bigint generated always as identity primary key,
  store_id       uuid not null,
  session_id     uuid not null,
  movement_type  text not null check (movement_type in (
                   'sale','customer_payment','income','expense','sale_void','payment_void')),
  amount         numeric(14,2) not null check (amount <> 0),
  description    text check (description is null or length(description) <= 300),
  reference_type text check (reference_type is null or reference_type in ('sale','customer_payment')),
  reference_id   uuid,
  created_by     uuid,
  created_at     timestamptz not null default now(),
  foreign key (store_id, session_id) references public.cash_sessions(store_id, id),
  check (
    (movement_type in ('sale','customer_payment','income') and amount > 0) or
    (movement_type in ('expense','sale_void','payment_void') and amount < 0)
  ),
  check (movement_type not in ('income','expense') or length(btrim(coalesce(description,''))) >= 3)
);
comment on table public.cash_movements is 'Solo dinero en EFECTIVO que entra o sale físicamente de la caja.';
create index cash_movements_session_idx on public.cash_movements (session_id, created_at);
create index cash_movements_ref_idx on public.cash_movements (reference_type, reference_id);

create or replace function private.tg_cash_movement_validate()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.cash_sessions s where s.id = new.session_id and s.status = 'open') then
    raise exception 'La sesión de caja está cerrada' using errcode = 'P0001', hint = 'CASH_SESSION_CLOSED';
  end if;
  new.created_by := coalesce((select auth.uid()), new.created_by);
  new.created_at := now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Ventas
-- ---------------------------------------------------------------------
create table public.sales (
  id                    uuid primary key default gen_random_uuid(),
  store_id              uuid not null references public.stores(id) on delete restrict,
  sale_number           bigint not null,
  invoice_code          text not null,
  client_op_id          uuid not null,
  customer_id           uuid,
  cash_session_id       uuid,
  sale_type             text not null check (sale_type in ('cash','credit','mixed')),
  status                text not null default 'completed' check (status in ('completed','voided')),
  subtotal              numeric(14,2) not null check (subtotal >= 0),
  discount_total        numeric(14,2) not null default 0 check (discount_total >= 0),
  total                 numeric(14,2) not null check (total >= 0),
  cost_total            numeric(14,2) not null default 0 check (cost_total >= 0),
  paid_amount           numeric(14,2) not null default 0 check (paid_amount >= 0),
  credit_amount         numeric(14,2) not null default 0 check (credit_amount >= 0),
  cash_received         numeric(14,2) not null default 0 check (cash_received >= 0),
  change_amount         numeric(14,2) not null default 0 check (change_amount >= 0),
  customer_prev_balance numeric(14,2),
  customer_new_balance  numeric(14,2),
  due_date              date,
  notes                 text check (notes is null or length(notes) <= 1000),
  discount_authorized_by uuid,
  credit_override_by    uuid,
  created_by            uuid not null,
  created_at            timestamptz not null default now(),
  voided_by             uuid,
  voided_at             timestamptz,
  void_reason           text,
  unique (store_id, id),
  unique (store_id, sale_number),
  unique (store_id, client_op_id),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  foreign key (store_id, cash_session_id) references public.cash_sessions(store_id, id),
  check (total = subtotal - discount_total),
  check (paid_amount + credit_amount = total),
  check (credit_amount = 0 or customer_id is not null),
  check ((status = 'voided') = (voided_at is not null)),
  check (status <> 'voided' or (voided_by is not null and length(btrim(coalesce(void_reason,''))) >= 3))
);
create index sales_store_created_idx on public.sales (store_id, created_at desc);
create index sales_customer_idx on public.sales (customer_id, created_at desc) where customer_id is not null;
create index sales_seller_idx on public.sales (store_id, created_by, created_at desc);
create index sales_session_idx on public.sales (cash_session_id);

create table public.sale_items (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null,
  sale_id         uuid not null,
  line_no         integer not null check (line_no > 0),
  product_id      uuid not null,
  product_unit_id uuid not null,
  product_name    text not null,
  product_sku     text not null,
  unit_name       text not null,
  quantity        numeric(16,4) not null check (quantity > 0),
  unit_factor     numeric(16,6) not null check (unit_factor > 0),
  base_quantity   numeric(16,4) not null check (base_quantity > 0),
  unit_price      numeric(14,2) not null check (unit_price >= 0),
  discount_amount numeric(14,2) not null default 0 check (discount_amount >= 0),
  line_total      numeric(14,2) not null check (line_total >= 0),
  unit_cost       numeric(16,6) not null default 0 check (unit_cost >= 0),
  cost_total      numeric(14,2) not null default 0 check (cost_total >= 0),
  unique (sale_id, line_no),
  foreign key (store_id, sale_id) references public.sales(store_id, id),
  foreign key (store_id, product_id) references public.products(store_id, id),
  foreign key (store_id, product_unit_id) references public.product_units(store_id, id),
  check (line_total = round(quantity * unit_price, 2) - discount_amount)
);
comment on table public.sale_items is 'Fotografía histórica: nombre, unidad, precio y costo al momento de la venta.';
create index sale_items_sale_idx on public.sale_items (sale_id);
create index sale_items_product_idx on public.sale_items (store_id, product_id);

create table public.sale_payments (
  id        uuid primary key default gen_random_uuid(),
  store_id  uuid not null,
  sale_id   uuid not null,
  method    text not null check (method in ('cash','card','transfer')),
  amount    numeric(14,2) not null check (amount > 0),
  reference text check (reference is null or length(reference) <= 100),
  foreign key (store_id, sale_id) references public.sales(store_id, id)
);
comment on table public.sale_payments is 'Dinero efectivamente recibido en una venta (contado o parte de contado en pago mixto).';
create index sale_payments_sale_idx on public.sale_payments (sale_id);

-- ---------------------------------------------------------------------
-- Cuentas por cobrar, abonos y libro mayor del cliente
-- ---------------------------------------------------------------------
create table public.receivables (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null,
  customer_id     uuid not null,
  sale_id         uuid not null,
  original_amount numeric(14,2) not null check (original_amount > 0),
  paid_amount     numeric(14,2) not null default 0 check (paid_amount >= 0),
  balance         numeric(14,2) generated always as (original_amount - paid_amount) stored,
  due_date        date,
  status          text not null default 'open' check (status in ('open','paid','voided')),
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  unique (store_id, id),
  unique (sale_id),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  foreign key (store_id, sale_id) references public.sales(store_id, id),
  check (paid_amount <= original_amount),
  check (status <> 'paid' or paid_amount = original_amount)
);
create index receivables_customer_open_idx on public.receivables (customer_id, created_at) where status = 'open';
create index receivables_due_idx on public.receivables (store_id, due_date) where status = 'open';

create table public.customer_payments (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null,
  payment_number bigint not null,
  client_op_id   uuid not null,
  customer_id    uuid not null,
  amount         numeric(14,2) not null check (amount > 0),
  method         text not null check (method in ('cash','card','transfer')),
  reference      text check (reference is null or length(reference) <= 100),
  notes          text check (notes is null or length(notes) <= 500),
  cash_session_id uuid,
  balance_before numeric(14,2) not null,
  balance_after  numeric(14,2) not null,
  status         text not null default 'applied' check (status in ('applied','voided')),
  created_by     uuid not null,
  created_at     timestamptz not null default now(),
  voided_by      uuid,
  voided_at      timestamptz,
  void_reason    text,
  unique (store_id, id),
  unique (store_id, payment_number),
  unique (store_id, client_op_id),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  foreign key (store_id, cash_session_id) references public.cash_sessions(store_id, id),
  check (method <> 'cash' or cash_session_id is not null),
  check ((status = 'voided') = (voided_at is not null)),
  check (status <> 'voided' or (voided_by is not null and length(btrim(coalesce(void_reason,''))) >= 3))
);
create index customer_payments_customer_idx on public.customer_payments (customer_id, created_at desc);
create index customer_payments_store_idx on public.customer_payments (store_id, created_at desc);

create table public.payment_allocations (
  id            uuid primary key default gen_random_uuid(),
  store_id      uuid not null,
  payment_id    uuid not null,
  receivable_id uuid not null,
  amount        numeric(14,2) not null check (amount > 0),
  unique (payment_id, receivable_id),
  foreign key (store_id, payment_id) references public.customer_payments(store_id, id),
  foreign key (store_id, receivable_id) references public.receivables(store_id, id)
);
create index payment_allocations_receivable_idx on public.payment_allocations (receivable_id);

create table public.customer_account_movements (
  id             bigint generated always as identity primary key,
  store_id       uuid not null,
  customer_id    uuid not null,
  movement_type  text not null check (movement_type in ('charge','payment','charge_void','payment_void','adjustment')),
  amount         numeric(14,2) not null check (amount <> 0),
  balance_before numeric(14,2) not null default 0,
  balance_after  numeric(14,2) not null default 0,
  sale_id        uuid,
  payment_id     uuid,
  description    text check (description is null or length(description) <= 300),
  created_by     uuid,
  created_at     timestamptz not null default now(),
  foreign key (store_id, customer_id) references public.customers(store_id, id),
  foreign key (store_id, sale_id) references public.sales(store_id, id),
  foreign key (store_id, payment_id) references public.customer_payments(store_id, id),
  check (
    (movement_type = 'charge' and amount > 0 and sale_id is not null) or
    (movement_type = 'charge_void' and amount < 0 and sale_id is not null) or
    (movement_type = 'payment' and amount < 0 and payment_id is not null) or
    (movement_type = 'payment_void' and amount > 0 and payment_id is not null) or
    (movement_type = 'adjustment' and length(btrim(coalesce(description,''))) >= 3)
  )
);
comment on column public.customer_account_movements.amount is 'Con signo: + aumenta la deuda (cargo), − la disminuye (abono).';
create index customer_account_movements_customer_idx on public.customer_account_movements (customer_id, created_at);

create or replace function private.tg_customer_movement_apply()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_balance numeric(14,2);
begin
  insert into public.customer_accounts (customer_id, store_id, balance)
  values (new.customer_id, new.store_id, 0) on conflict (customer_id) do nothing;
  select a.balance into v_balance from public.customer_accounts a where a.customer_id = new.customer_id for update;
  if v_balance + new.amount < 0 then
    raise exception 'El movimiento dejaría un saldo negativo (saldo actual %)', v_balance
      using errcode = 'P0001', hint = 'NEGATIVE_BALANCE';
  end if;
  new.balance_before := v_balance;
  new.balance_after  := v_balance + new.amount;
  new.created_by     := coalesce((select auth.uid()), new.created_by);
  new.created_at     := now();
  update public.customer_accounts set balance = new.balance_after, updated_at = now() where customer_id = new.customer_id;
  return new;
end;
$$;

create or replace function private.tg_customer_account_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception 'El saldo del cliente solo puede modificarse mediante movimientos de cuenta' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

-- Límite de crédito / bloqueo solo con permiso credit.manage.
create or replace function private.tg_customers_credit_guard()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then return new; end if;  -- procesos internos / service_role
  if (tg_op = 'INSERT' and (new.credit_limit > 0 or new.credit_blocked or new.credit_days is not null))
     or (tg_op = 'UPDATE' and (new.credit_limit is distinct from old.credit_limit
                               or new.credit_blocked is distinct from old.credit_blocked
                               or new.credit_days is distinct from old.credit_days)) then
    perform private.require_permission(new.store_id, 'credit.manage');
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Compras
-- ---------------------------------------------------------------------
create table public.purchases (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null references public.stores(id) on delete restrict,
  purchase_number bigint not null,
  client_op_id    uuid not null,
  supplier_id     uuid,
  document_number text check (document_number is null or length(document_number) <= 60),
  purchase_date   date not null default current_date,
  status          text not null default 'confirmed' check (status in ('confirmed','voided')),
  total           numeric(14,2) not null check (total >= 0),
  notes           text check (notes is null or length(notes) <= 1000),
  created_by      uuid not null,
  created_at      timestamptz not null default now(),
  voided_by       uuid,
  voided_at       timestamptz,
  void_reason     text,
  unique (store_id, id),
  unique (store_id, purchase_number),
  unique (store_id, client_op_id),
  foreign key (store_id, supplier_id) references public.suppliers(store_id, id),
  check ((status = 'voided') = (voided_at is not null)),
  check (status <> 'voided' or (voided_by is not null and length(btrim(coalesce(void_reason,''))) >= 3))
);
create index purchases_store_date_idx on public.purchases (store_id, purchase_date desc);
create index purchases_supplier_idx on public.purchases (supplier_id);

create table public.purchase_items (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null,
  purchase_id     uuid not null,
  line_no         integer not null check (line_no > 0),
  product_id      uuid not null,
  product_unit_id uuid not null,
  product_name    text not null,
  unit_name       text not null,
  quantity        numeric(16,4) not null check (quantity > 0),
  unit_factor     numeric(16,6) not null check (unit_factor > 0),
  base_quantity   numeric(16,4) not null check (base_quantity > 0),
  unit_cost       numeric(16,6) not null check (unit_cost >= 0),
  line_total      numeric(14,2) not null check (line_total >= 0),
  unique (purchase_id, line_no),
  foreign key (store_id, purchase_id) references public.purchases(store_id, id),
  foreign key (store_id, product_id) references public.products(store_id, id),
  foreign key (store_id, product_unit_id) references public.product_units(store_id, id)
);
create index purchase_items_purchase_idx on public.purchase_items (purchase_id);
create index purchase_items_product_idx on public.purchase_items (store_id, product_id);

-- ---------------------------------------------------------------------
-- Inmutabilidad: solo se permite la transición de anulación desde RPC.
-- ---------------------------------------------------------------------
create or replace function private.tg_document_void_only()
returns trigger
language plpgsql set search_path = ''
as $$
declare
  v_old jsonb := to_jsonb(old) - array['status','voided_by','voided_at','void_reason'];
  v_new jsonb := to_jsonb(new) - array['status','voided_by','voided_at','void_reason'];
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

create or replace function private.tg_receivables_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_setting('app.allow_receivable_update', true) is distinct from 'on' then
    raise exception 'Las cuentas por cobrar solo se modifican mediante abonos o anulaciones' using errcode = '42501';
  end if;
  if new.original_amount <> old.original_amount or new.sale_id <> old.sale_id or new.customer_id <> old.customer_id then
    raise exception 'Datos de origen de la cuenta por cobrar inmutables' using errcode = '42501';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

create or replace function private.tg_cash_session_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if current_setting('app.allow_cash_close', true) is distinct from 'on' then
    raise exception 'Las sesiones de caja solo se cierran mediante la función de cierre' using errcode = '42501';
  end if;
  if old.status = 'closed' then
    raise exception 'La sesión de caja ya está cerrada' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------
create trigger customers_stamp before insert or update on public.customers for each row execute function private.tg_stamp();
create trigger customers_credit_guard before insert or update on public.customers for each row execute function private.tg_customers_credit_guard();
create trigger customers_audit after insert or update on public.customers for each row execute function private.tg_audit();

create trigger customer_accounts_guard before insert or update or delete on public.customer_accounts
  for each row execute function private.tg_customer_account_guard();
create trigger customer_account_movements_apply before insert on public.customer_account_movements
  for each row execute function private.tg_customer_movement_apply();
create trigger customer_account_movements_no_update before update on public.customer_account_movements for each row execute function private.tg_forbid_update();
create trigger customer_account_movements_no_delete before delete on public.customer_account_movements for each row execute function private.tg_forbid_delete();

create trigger cash_registers_stamp before insert or update on public.cash_registers for each row execute function private.tg_stamp();
create trigger cash_registers_audit after insert or update on public.cash_registers for each row execute function private.tg_audit();
create trigger cash_sessions_guard before update on public.cash_sessions for each row execute function private.tg_cash_session_guard();
create trigger cash_sessions_no_delete before delete on public.cash_sessions for each row execute function private.tg_forbid_delete();
create trigger cash_movements_validate before insert on public.cash_movements for each row execute function private.tg_cash_movement_validate();
create trigger cash_movements_no_update before update on public.cash_movements for each row execute function private.tg_forbid_update();
create trigger cash_movements_no_delete before delete on public.cash_movements for each row execute function private.tg_forbid_delete();

create trigger sales_void_only before update on public.sales for each row execute function private.tg_document_void_only();
create trigger sales_no_delete before delete on public.sales for each row execute function private.tg_forbid_delete();
create trigger sale_items_no_update before update on public.sale_items for each row execute function private.tg_forbid_update();
create trigger sale_items_no_delete before delete on public.sale_items for each row execute function private.tg_forbid_delete();
create trigger sale_payments_no_update before update on public.sale_payments for each row execute function private.tg_forbid_update();
create trigger sale_payments_no_delete before delete on public.sale_payments for each row execute function private.tg_forbid_delete();

create trigger receivables_guard before update on public.receivables for each row execute function private.tg_receivables_guard();
create trigger receivables_no_delete before delete on public.receivables for each row execute function private.tg_forbid_delete();
create trigger customer_payments_void_only before update on public.customer_payments for each row execute function private.tg_document_void_only();
create trigger customer_payments_no_delete before delete on public.customer_payments for each row execute function private.tg_forbid_delete();
create trigger payment_allocations_no_update before update on public.payment_allocations for each row execute function private.tg_forbid_update();
create trigger payment_allocations_no_delete before delete on public.payment_allocations for each row execute function private.tg_forbid_delete();

create trigger purchases_void_only before update on public.purchases for each row execute function private.tg_document_void_only();
create trigger purchases_no_delete before delete on public.purchases for each row execute function private.tg_forbid_delete();
create trigger purchase_items_no_update before update on public.purchase_items for each row execute function private.tg_forbid_update();
create trigger purchase_items_no_delete before delete on public.purchase_items for each row execute function private.tg_forbid_delete();
