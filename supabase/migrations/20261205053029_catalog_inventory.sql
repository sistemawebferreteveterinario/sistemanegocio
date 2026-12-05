-- =====================================================================
-- 0200 · Catálogo e inventario
--   units, categories, suppliers, products, product_costs,
--   product_units (presentaciones), product_prices (historial),
--   inventory_balances, inventory_movements (kardex inmutable)
-- =====================================================================
-- Modelo de unidades:
--   * Cada unidad puede declarar una equivalencia hacia otra unidad de
--     referencia (ref_unit_id, ref_factor). Ej.: quintal → libra × 100.
--   * Cada producto tiene UNA unidad base de inventario (base_unit_id).
--     La existencia siempre se guarda en esa unidad.
--   * Cada presentación de venta (product_units) declara cuántas unidades
--     base contiene (factor). Si la unidad de la presentación y la unidad
--     base pertenecen a la misma cadena de equivalencias, el factor DEBE
--     coincidir con la equivalencia configurada (se valida en BD).
--     Para unidades sin equivalencia (p. ej. "saco"), el factor se define
--     por producto (un saco de 50 lb ≠ un saco de 40 lb).
-- =====================================================================

create table public.units (
  id             uuid primary key default gen_random_uuid(),
  store_id       uuid not null references public.stores(id) on delete restrict,
  code           text not null check (code ~ '^[a-z][a-z0-9_]{0,19}$'),
  name           text not null check (length(btrim(name)) between 1 and 40),
  symbol         text not null check (length(btrim(symbol)) between 1 and 12),
  allows_fraction boolean not null default false,
  ref_unit_id    uuid,
  ref_factor     numeric(18,6) check (ref_factor is null or ref_factor > 0),
  is_system      boolean not null default false,
  active         boolean not null default true,
  sort_order     integer not null default 0,
  created_at     timestamptz not null default now(),
  created_by     uuid,
  updated_at     timestamptz not null default now(),
  updated_by     uuid,
  unique (store_id, code),
  unique (store_id, id),
  foreign key (store_id, ref_unit_id) references public.units(store_id, id),
  check ((ref_unit_id is null) = (ref_factor is null)),
  check (ref_unit_id is distinct from id)
);
comment on column public.units.ref_factor is '1 unidad = ref_factor × ref_unit. Ej.: quintal = 100 × libra.';

-- Resuelve una unidad a la raíz de su cadena de equivalencias.
-- Devuelve (root_id, factor) con: 1 unidad = factor × raíz.
create or replace function private.unit_root(p_unit uuid)
returns table (root_id uuid, factor numeric)
language sql stable security definer set search_path = ''
as $$
  with recursive chain as (
    select u.id, u.ref_unit_id, u.ref_factor, 1::numeric as acc, 0 as depth
    from public.units u where u.id = p_unit
    union all
    select p.id, p.ref_unit_id, p.ref_factor, c.acc * c.ref_factor, c.depth + 1
    from chain c join public.units p on p.id = c.ref_unit_id
    where c.depth < 10
  )
  select c.id, c.acc from chain c where c.ref_unit_id is null
$$;

-- Factor de conversión entre dos unidades: 1 p_from = X p_to.
-- NULL si no comparten cadena de equivalencias.
create or replace function public.unit_conversion_factor(p_from uuid, p_to uuid)
returns numeric
language plpgsql stable security definer set search_path = ''
as $$
declare
  a record; b record;
begin
  if p_from = p_to then return 1; end if;
  select * into a from private.unit_root(p_from);
  select * into b from private.unit_root(p_to);
  if a.root_id is null or b.root_id is null or a.root_id <> b.root_id then
    return null;
  end if;
  return round(a.factor / b.factor, 6);
end;
$$;

create or replace function private.tg_units_validate()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_cycle boolean;
begin
  if new.ref_unit_id is not null then
    -- Evitar ciclos: la unidad de referencia no puede depender de esta unidad.
    with recursive chain as (
      select u.id, u.ref_unit_id, 0 as depth from public.units u where u.id = new.ref_unit_id
      union all
      select p.id, p.ref_unit_id, c.depth + 1 from chain c join public.units p on p.id = c.ref_unit_id
      where c.depth < 20
    )
    select exists (select 1 from chain where id = new.id) into v_cycle;
    if v_cycle then
      raise exception 'La equivalencia crea un ciclo entre unidades' using errcode = '23514';
    end if;
  end if;
  if tg_op = 'UPDATE' and (new.ref_unit_id is distinct from old.ref_unit_id or new.ref_factor is distinct from old.ref_factor)
     and exists (select 1 from public.product_units pu where pu.unit_id = new.id)
  then
    raise exception 'No se puede cambiar la equivalencia de una unidad que ya usan productos; cree una unidad nueva' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
create table public.categories (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores(id) on delete restrict,
  parent_id   uuid,
  name        text not null check (length(btrim(name)) between 2 and 80),
  description text check (description is null or length(description) <= 300),
  active      boolean not null default true,
  sort_order  integer not null default 0,
  created_at  timestamptz not null default now(),
  created_by  uuid,
  updated_at  timestamptz not null default now(),
  updated_by  uuid,
  unique (store_id, id),
  foreign key (store_id, parent_id) references public.categories(store_id, id),
  check (parent_id is distinct from id)
);
create unique index categories_name_uq on public.categories
  (store_id, coalesce(parent_id, '00000000-0000-0000-0000-000000000000'::uuid), lower(btrim(name)));

-- Solo dos niveles: categoría → subcategoría.
create or replace function private.tg_categories_validate()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.parent_id is not null then
    if exists (select 1 from public.categories c where c.id = new.parent_id and c.parent_id is not null) then
      raise exception 'Solo se permiten dos niveles (categoría y subcategoría)' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and exists (select 1 from public.categories c where c.parent_id = new.id) then
      raise exception 'Una categoría con subcategorías no puede convertirse en subcategoría' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
create table public.suppliers (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.stores(id) on delete restrict,
  name         text not null check (length(btrim(name)) between 2 and 120),
  tax_id       text check (tax_id is null or length(tax_id) <= 40),
  contact_name text check (contact_name is null or length(contact_name) <= 120),
  phone        text check (phone is null or length(phone) <= 40),
  email        text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  address      text check (address is null or length(address) <= 300),
  notes        text check (notes is null or length(notes) <= 1000),
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  unique (store_id, id)
);
create unique index suppliers_name_uq on public.suppliers (store_id, lower(btrim(name)));

-- ---------------------------------------------------------------------
create table public.products (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.stores(id) on delete restrict,
  sku          text not null check (sku ~ '^[A-Za-z0-9._-]{1,40}$'),
  barcode      text check (barcode is null or barcode ~ '^[A-Za-z0-9-]{4,64}$'),
  name         text not null check (length(btrim(name)) between 2 and 160),
  description  text check (description is null or length(description) <= 2000),
  category_id  uuid,
  base_unit_id uuid not null,
  supplier_id  uuid,
  image_path   text check (image_path is null or length(image_path) <= 300),
  min_stock    numeric(16,4) not null default 0 check (min_stock >= 0),
  track_inventory boolean not null default true,
  active       boolean not null default true,
  created_at   timestamptz not null default now(),
  created_by   uuid,
  updated_at   timestamptz not null default now(),
  updated_by   uuid,
  unique (store_id, id),
  foreign key (store_id, category_id) references public.categories(store_id, id),
  foreign key (store_id, base_unit_id) references public.units(store_id, id),
  foreign key (store_id, supplier_id) references public.suppliers(store_id, id)
);
create unique index products_sku_uq on public.products (store_id, lower(sku));
create unique index products_barcode_uq on public.products (store_id, barcode) where barcode is not null;
create index products_category_idx on public.products (store_id, category_id);
create index products_name_idx on public.products (store_id, lower(name));
comment on column public.products.min_stock is 'Inventario mínimo expresado en la unidad base.';

-- Costos separados para poder restringir su lectura (products.view_cost).
create table public.product_costs (
  product_id  uuid primary key,
  store_id    uuid not null,
  avg_cost    numeric(16,6) not null default 0 check (avg_cost >= 0),
  last_cost   numeric(16,6) check (last_cost is null or last_cost >= 0),
  updated_at  timestamptz not null default now(),
  foreign key (store_id, product_id) references public.products(store_id, id)
);
comment on table public.product_costs is 'Costo promedio ponderado por UNIDAD BASE. Lo mantiene el kardex.';

-- Presentaciones de venta/compra con su precio vigente.
create table public.product_units (
  id              uuid primary key default gen_random_uuid(),
  store_id        uuid not null,
  product_id      uuid not null,
  unit_id         uuid not null,
  name            text not null check (length(btrim(name)) between 1 and 60),
  factor          numeric(16,6) not null check (factor > 0),
  price           numeric(14,2) not null check (price >= 0),
  allows_fraction boolean not null default false,
  is_base         boolean not null default false,
  barcode         text check (barcode is null or barcode ~ '^[A-Za-z0-9-]{4,64}$'),
  active          boolean not null default true,
  sort_order      integer not null default 0,
  created_at      timestamptz not null default now(),
  created_by      uuid,
  updated_at      timestamptz not null default now(),
  updated_by      uuid,
  unique (store_id, id),
  foreign key (store_id, product_id) references public.products(store_id, id),
  foreign key (store_id, unit_id) references public.units(store_id, id),
  check (not is_base or factor = 1)
);
comment on column public.product_units.factor is 'Unidades base contenidas en 1 de esta presentación (quintal de un producto en libras = 100).';
create unique index product_units_base_uq on public.product_units (product_id) where is_base;
create unique index product_units_name_uq on public.product_units (product_id, lower(btrim(name)));
create unique index product_units_barcode_uq on public.product_units (store_id, barcode) where barcode is not null;
create index product_units_product_idx on public.product_units (product_id) where active;

create or replace function private.tg_product_units_validate()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_base_unit uuid;
  v_expected numeric;
  v_unit_fraction boolean;
begin
  select p.base_unit_id into v_base_unit from public.products p where p.id = new.product_id;
  select u.allows_fraction into v_unit_fraction from public.units u where u.id = new.unit_id;

  if new.is_base and new.unit_id <> v_base_unit then
    raise exception 'La presentación base debe usar la unidad base del producto' using errcode = '23514';
  end if;

  v_expected := public.unit_conversion_factor(new.unit_id, v_base_unit);
  if v_expected is not null and abs(v_expected - new.factor) > 0.000001 then
    raise exception 'Equivalencia inválida: 1 % = % unidades base según la configuración, no %',
      (select name from public.units where id = new.unit_id), v_expected, new.factor
      using errcode = '23514';
  end if;

  if new.allows_fraction and not coalesce(v_unit_fraction, false) then
    raise exception 'La unidad seleccionada no admite fracciones' using errcode = '23514';
  end if;

  if tg_op = 'UPDATE' and (new.factor <> old.factor or new.unit_id <> old.unit_id or new.product_id <> old.product_id) then
    raise exception 'No se puede cambiar la unidad o equivalencia de una presentación existente; desactívela y cree otra' using errcode = '23514';
  end if;
  return new;
end;
$$;

-- Historial de precios (inmutable): cada cambio de precio queda registrado.
create table public.product_prices (
  id              bigint generated always as identity primary key,
  store_id        uuid not null,
  product_unit_id uuid not null,
  price           numeric(14,2) not null check (price >= 0),
  previous_price  numeric(14,2),
  changed_by      uuid,
  created_at      timestamptz not null default now(),
  foreign key (store_id, product_unit_id) references public.product_units(store_id, id)
);
create index product_prices_unit_idx on public.product_prices (product_unit_id, created_at desc);

create or replace function private.tg_product_units_price_history()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' or new.price is distinct from old.price then
    insert into public.product_prices (store_id, product_unit_id, price, previous_price, changed_by)
    values (new.store_id, new.id, new.price, case when tg_op = 'UPDATE' then old.price end, (select auth.uid()));
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Existencias y kardex
-- ---------------------------------------------------------------------
create table public.inventory_balances (
  product_id uuid primary key,
  store_id   uuid not null,
  quantity   numeric(16,4) not null default 0,
  updated_at timestamptz not null default now(),
  foreign key (store_id, product_id) references public.products(store_id, id)
);
comment on table public.inventory_balances is 'Existencia actual en unidad base. SOLO la modifica el trigger del kardex.';
create index inventory_balances_store_idx on public.inventory_balances (store_id);

create table public.inventory_movements (
  id              bigint generated always as identity primary key,
  store_id        uuid not null,
  product_id      uuid not null,
  movement_type   text not null check (movement_type in (
                    'initial','purchase','purchase_void','sale','sale_void',
                    'adjustment_in','adjustment_out')),
  quantity        numeric(16,4) not null check (quantity <> 0),
  balance_before  numeric(16,4) not null default 0,
  balance_after   numeric(16,4) not null default 0,
  unit_cost       numeric(16,6) check (unit_cost is null or unit_cost >= 0),
  avg_cost_after  numeric(16,6),
  product_unit_id uuid,
  unit_quantity   numeric(16,4),
  unit_factor     numeric(16,6),
  reference_type  text check (reference_type is null or reference_type in ('sale','purchase','adjustment','initial')),
  reference_id    uuid,
  reason          text check (reason is null or length(reason) <= 500),
  allow_negative  boolean not null default false,
  created_by      uuid,
  created_at      timestamptz not null default now(),
  foreign key (store_id, product_id) references public.products(store_id, id),
  foreign key (store_id, product_unit_id) references public.product_units(store_id, id),
  check (
    (movement_type in ('initial','purchase','sale_void','adjustment_in') and quantity > 0) or
    (movement_type in ('purchase_void','sale','adjustment_out') and quantity < 0)
  ),
  check (movement_type not in ('adjustment_in','adjustment_out') or length(btrim(coalesce(reason,''))) >= 3)
);
comment on column public.inventory_movements.quantity is 'Cantidad en unidad base, con signo (+ entrada, − salida).';
create index inventory_movements_product_idx on public.inventory_movements (product_id, created_at desc);
create index inventory_movements_store_idx on public.inventory_movements (store_id, created_at desc);
create index inventory_movements_ref_idx on public.inventory_movements (reference_type, reference_id);

-- Aplica cada movimiento sobre la existencia y el costo promedio.
-- Estrategia de costo: PROMEDIO PONDERADO MÓVIL por unidad base.
--   Entradas con costo (initial, purchase, adjustment_in con costo, sale_void):
--     nuevo_promedio = (max(exist,0)·prom + cant·costo) / (max(exist,0) + cant)
--   purchase_void retira la compra a su costo:
--     nuevo_promedio = (exist·prom − cant·costo) / (exist − cant)   si el resultado es válido
--   Salidas (sale, adjustment_out): no cambian el promedio; se registran a costo promedio.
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
    if not (coalesce(v_allow_negative, false) and new.allow_negative) then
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

-- Bloquear escrituras directas sobre saldos fuera del trigger del kardex.
create or replace function private.tg_inventory_balance_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception 'La existencia solo puede modificarse mediante movimientos de inventario' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

-- ---------------------------------------------------------------------
-- Triggers
-- ---------------------------------------------------------------------
create trigger units_stamp before insert or update on public.units for each row execute function private.tg_stamp();
create trigger units_validate before insert or update on public.units for each row execute function private.tg_units_validate();
create trigger units_audit after insert or update on public.units for each row execute function private.tg_audit();

create trigger categories_stamp before insert or update on public.categories for each row execute function private.tg_stamp();
create trigger categories_validate before insert or update on public.categories for each row execute function private.tg_categories_validate();
create trigger categories_audit after insert or update on public.categories for each row execute function private.tg_audit();

create trigger suppliers_stamp before insert or update on public.suppliers for each row execute function private.tg_stamp();
create trigger suppliers_audit after insert or update on public.suppliers for each row execute function private.tg_audit();

create trigger products_stamp before insert or update on public.products for each row execute function private.tg_stamp();
create trigger products_audit after insert or update on public.products for each row execute function private.tg_audit();

create or replace function private.tg_products_base_unit_lock()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.base_unit_id <> old.base_unit_id and (
       exists (select 1 from public.inventory_movements m where m.product_id = new.id)
    or exists (select 1 from public.product_units pu where pu.product_id = new.id and not pu.is_base)) then
    raise exception 'No se puede cambiar la unidad base de un producto con movimientos o presentaciones' using errcode = '23514';
  end if;
  return new;
end;
$$;
create trigger products_base_unit_lock before update of base_unit_id on public.products
  for each row execute function private.tg_products_base_unit_lock();

create trigger product_units_stamp before insert or update on public.product_units for each row execute function private.tg_stamp();
create trigger product_units_validate before insert or update on public.product_units for each row execute function private.tg_product_units_validate();
create trigger product_units_price_history after insert or update of price on public.product_units for each row execute function private.tg_product_units_price_history();
create trigger product_units_audit after insert or update on public.product_units for each row execute function private.tg_audit();

create trigger product_prices_no_update before update on public.product_prices for each row execute function private.tg_forbid_update();
create trigger product_prices_no_delete before delete on public.product_prices for each row execute function private.tg_forbid_delete();

create trigger inventory_movements_apply before insert on public.inventory_movements for each row execute function private.tg_inventory_movement_apply();
create trigger inventory_movements_no_update before update on public.inventory_movements for each row execute function private.tg_forbid_update();
create trigger inventory_movements_no_delete before delete on public.inventory_movements for each row execute function private.tg_forbid_delete();

create trigger inventory_balances_guard before insert or update or delete on public.inventory_balances
  for each row execute function private.tg_inventory_balance_guard();

create or replace function private.tg_product_costs_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if pg_trigger_depth() < 2 then
    raise exception 'El costo promedio solo se modifica mediante movimientos de inventario' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;
create trigger product_costs_guard before update or delete on public.product_costs
  for each row execute function private.tg_product_costs_guard();
