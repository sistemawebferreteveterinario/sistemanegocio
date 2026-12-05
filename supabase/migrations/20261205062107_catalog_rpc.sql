-- =====================================================================
-- 0700 · Fase 2 · Catálogo e inventario: operaciones atómicas
--   * create_product: producto + presentación base + presentaciones
--     adicionales + existencia inicial, en una sola transacción.
--   * adjust_inventory: entradas, salidas y conteo físico con motivo,
--     idempotente por client_op_id.
--   * get_inventory_movements: kardex con costos visibles solo con
--     products.view_cost.
--   * v_product_list: listado de productos (respeta RLS del usuario).
-- =====================================================================

-- Idempotencia ---------------------------------------------------------
alter table public.products add column client_op_id uuid;
create unique index products_client_op_uq on public.products (store_id, client_op_id) where client_op_id is not null;

alter table public.inventory_movements add column client_op_id uuid;
create unique index inventory_movements_client_op_uq on public.inventory_movements (store_id, client_op_id) where client_op_id is not null;

-- Los costos del kardex no se exponen por la tabla: solo mediante
-- get_inventory_movements (que los oculta sin products.view_cost).
revoke select on public.inventory_movements from authenticated;
grant select (id, store_id, product_id, movement_type, quantity, balance_before, balance_after,
              product_unit_id, unit_quantity, unit_factor, reference_type, reference_id, reason,
              created_by, created_at) on public.inventory_movements to authenticated;

-- ---------------------------------------------------------------------
-- Alta de producto
-- p_product: { sku?, barcode?, name, description?, category_id?, base_unit_id,
--              supplier_id?, min_stock?, track_inventory?, base_price,
--              base_allows_fraction? }
-- p_presentations: [{ unit_id, name, factor?, price, allows_fraction?, barcode? }]
-- p_initial_qty: existencia inicial en unidad base (opcional)
-- p_initial_cost: costo por unidad base de la existencia inicial (opcional)
-- ---------------------------------------------------------------------
create or replace function public.create_product(
  p_store_id uuid,
  p_product jsonb,
  p_presentations jsonb default '[]'::jsonb,
  p_initial_qty numeric default null,
  p_initial_cost numeric default null,
  p_client_op_id uuid default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_sku text;
  v_base_unit uuid;
  v_unit_fraction boolean;
  v_base_fraction boolean;
  v_track boolean;
  v_price numeric;
  v_pres jsonb;
  v_factor numeric;
  v_conv numeric;
begin
  perform private.require_permission(p_store_id, 'products.manage');

  if p_client_op_id is not null then
    select p.id into v_id from public.products p where p.store_id = p_store_id and p.client_op_id = p_client_op_id;
    if found then return v_id; end if;
  end if;

  if jsonb_typeof(p_product) is distinct from 'object' then
    raise exception 'Datos del producto no válidos' using errcode = '22023';
  end if;
  if p_presentations is not null and jsonb_typeof(p_presentations) <> 'array' then
    raise exception 'Presentaciones no válidas' using errcode = '22023';
  end if;

  v_base_unit := nullif(p_product->>'base_unit_id', '')::uuid;
  select u.allows_fraction into v_unit_fraction
  from public.units u where u.id = v_base_unit and u.store_id = p_store_id and u.active;
  if not found then
    raise exception 'Seleccione una unidad base válida' using errcode = '23514';
  end if;

  v_price := (p_product->>'base_price')::numeric;
  if v_price is null or v_price < 0 then
    raise exception 'El precio de la unidad base es obligatorio y no puede ser negativo' using errcode = '23514';
  end if;

  v_track := coalesce((p_product->>'track_inventory')::boolean, true);
  v_base_fraction := coalesce((p_product->>'base_allows_fraction')::boolean, v_unit_fraction);

  v_sku := nullif(btrim(coalesce(p_product->>'sku', '')), '');
  if v_sku is null then
    -- SKU automático consecutivo: P00001, P00002…
    loop
      v_sku := 'P' || lpad(private.next_number(p_store_id, 'product_sku')::text, 5, '0');
      exit when not exists (select 1 from public.products p where p.store_id = p_store_id and lower(p.sku) = lower(v_sku));
    end loop;
  end if;

  insert into public.products (store_id, sku, barcode, name, description, category_id, base_unit_id,
                               supplier_id, min_stock, track_inventory, client_op_id)
  values (p_store_id, v_sku,
          nullif(btrim(coalesce(p_product->>'barcode', '')), ''),
          btrim(coalesce(p_product->>'name', '')),
          nullif(btrim(coalesce(p_product->>'description', '')), ''),
          nullif(p_product->>'category_id', '')::uuid,
          v_base_unit,
          nullif(p_product->>'supplier_id', '')::uuid,
          coalesce((p_product->>'min_stock')::numeric, 0),
          v_track,
          p_client_op_id)
  returning id into v_id;

  -- Presentación base (factor 1). Su nombre es el de la unidad.
  insert into public.product_units (store_id, product_id, unit_id, name, factor, price, allows_fraction, is_base, sort_order)
  select p_store_id, v_id, u.id, u.name, 1, v_price, v_base_fraction, true, 0
  from public.units u where u.id = v_base_unit;

  -- Presentaciones adicionales
  for v_pres in select value from jsonb_array_elements(coalesce(p_presentations, '[]'::jsonb)) loop
    v_conv := public.unit_conversion_factor(nullif(v_pres->>'unit_id', '')::uuid, v_base_unit);
    v_factor := coalesce(nullif(v_pres->>'factor', '')::numeric, v_conv);
    if v_factor is null then
      raise exception 'Indique cuántas unidades base contiene la presentación "%"', coalesce(v_pres->>'name', '')
        using errcode = '23514';
    end if;
    insert into public.product_units (store_id, product_id, unit_id, name, factor, price, allows_fraction, barcode, sort_order)
    values (p_store_id, v_id,
            nullif(v_pres->>'unit_id', '')::uuid,
            btrim(coalesce(v_pres->>'name', '')),
            v_factor,
            (v_pres->>'price')::numeric,
            coalesce((v_pres->>'allows_fraction')::boolean, false),
            nullif(btrim(coalesce(v_pres->>'barcode', '')), ''),
            (select coalesce(max(pu.sort_order), 0) + 1 from public.product_units pu where pu.product_id = v_id));
  end loop;

  -- Existencia inicial
  if coalesce(p_initial_qty, 0) <> 0 then
    if p_initial_qty < 0 then
      raise exception 'La existencia inicial no puede ser negativa' using errcode = '23514';
    end if;
    if not v_track then
      raise exception 'El producto no controla inventario; no registre existencia inicial' using errcode = '23514';
    end if;
    perform private.require_permission(p_store_id, 'inventory.adjust');
    if p_initial_cost is not null then
      perform private.require_permission(p_store_id, 'products.view_cost');
      if p_initial_cost < 0 then
        raise exception 'El costo no puede ser negativo' using errcode = '23514';
      end if;
    end if;
    if not v_base_fraction and not v_unit_fraction and p_initial_qty <> trunc(p_initial_qty) then
      raise exception 'La unidad base no admite fracciones' using errcode = '23514';
    end if;
    insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost,
                                            reference_type, reason)
    values (p_store_id, v_id, 'initial', p_initial_qty, p_initial_cost, 'initial', 'Existencia inicial');
  end if;

  perform private.log_audit(p_store_id, 'product.create', 'products', v_id::text,
    jsonb_build_object('sku', v_sku, 'initial_qty', p_initial_qty));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Ajuste de inventario
-- p_mode: 'in' (entrada), 'out' (salida), 'set' (conteo físico: la
--         existencia pasa a ser p_quantity)
-- p_quantity: cantidad expresada en la presentación p_product_unit_id
--             (o en unidad base si es NULL)
-- p_unit_cost: costo por unidad de la presentación (solo 'in', opcional)
-- Devuelve el id del movimiento, o NULL si el conteo coincide.
-- ---------------------------------------------------------------------
create or replace function public.adjust_inventory(
  p_store_id uuid,
  p_product_id uuid,
  p_mode text,
  p_quantity numeric,
  p_reason text,
  p_product_unit_id uuid default null,
  p_unit_cost numeric default null,
  p_client_op_id uuid default null)
returns bigint
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_prod public.products;
  v_factor numeric := 1;
  v_fraction boolean;
  v_base_qty numeric;
  v_current numeric;
  v_delta numeric;
  v_type text;
  v_cost numeric;
  v_mov bigint;
begin
  perform private.require_permission(p_store_id, 'inventory.adjust');

  if p_client_op_id is not null then
    select m.id into v_mov from public.inventory_movements m
    where m.store_id = p_store_id and m.client_op_id = p_client_op_id;
    if found then return v_mov; end if;
  end if;

  if p_mode not in ('in', 'out', 'set') then
    raise exception 'Tipo de ajuste no válido' using errcode = '22023';
  end if;
  if length(btrim(coalesce(p_reason, ''))) < 3 then
    raise exception 'Indique el motivo del ajuste' using errcode = '23514';
  end if;
  if p_quantity is null or p_quantity < 0 or (p_mode <> 'set' and p_quantity = 0) then
    raise exception 'La cantidad debe ser mayor que cero' using errcode = '23514';
  end if;

  -- Bloquea el producto: serializa ajustes concurrentes (el conteo físico
  -- se compara con la existencia vigente).
  select * into v_prod from public.products p where p.id = p_product_id and p.store_id = p_store_id for update;
  if not found then raise exception 'Producto no encontrado' using errcode = 'P0002'; end if;
  if not v_prod.track_inventory then
    raise exception 'El producto no controla inventario' using errcode = '23514';
  end if;

  if p_product_unit_id is null then
    select pu.allows_fraction or u.allows_fraction into v_fraction
    from public.product_units pu join public.units u on u.id = pu.unit_id
    where pu.product_id = p_product_id and pu.is_base;
  else
    select pu.factor, pu.allows_fraction into v_factor, v_fraction
    from public.product_units pu
    where pu.id = p_product_unit_id and pu.product_id = p_product_id and pu.store_id = p_store_id;
    if not found then raise exception 'Presentación no válida para este producto' using errcode = '23514'; end if;
  end if;
  if not coalesce(v_fraction, false) and p_quantity <> trunc(p_quantity) then
    raise exception 'Esta presentación no admite cantidades fraccionadas' using errcode = '23514';
  end if;

  v_base_qty := round(p_quantity * v_factor, 4);

  if p_mode = 'set' then
    select b.quantity into v_current from public.inventory_balances b where b.product_id = p_product_id;
    v_delta := v_base_qty - coalesce(v_current, 0);
    if v_delta = 0 then return null; end if;
  elsif p_mode = 'in' then
    v_delta := v_base_qty;
  else
    v_delta := -v_base_qty;
  end if;
  v_type := case when v_delta > 0 then 'adjustment_in' else 'adjustment_out' end;

  if p_unit_cost is not null then
    if p_mode <> 'in' then
      raise exception 'El costo solo se indica en entradas' using errcode = '23514';
    end if;
    if p_unit_cost < 0 then
      raise exception 'El costo no puede ser negativo' using errcode = '23514';
    end if;
    perform private.require_permission(p_store_id, 'products.view_cost');
    v_cost := round(p_unit_cost / v_factor, 6);
  end if;

  insert into public.inventory_movements (store_id, product_id, movement_type, quantity, unit_cost,
                                          product_unit_id, unit_quantity, unit_factor,
                                          reference_type, reason, client_op_id)
  values (p_store_id, p_product_id, v_type, v_delta, v_cost,
          p_product_unit_id, case when p_product_unit_id is not null then p_quantity end,
          case when p_product_unit_id is not null then v_factor end,
          'adjustment',
          case when p_mode = 'set' then 'Conteo físico: ' else '' end || btrim(p_reason),
          p_client_op_id)
  returning id into v_mov;

  perform private.log_audit(p_store_id, 'inventory.adjust', 'products', p_product_id::text,
    jsonb_build_object('mode', p_mode, 'quantity_base', v_delta, 'movement_id', v_mov), btrim(p_reason));
  return v_mov;
end;
$$;

-- ---------------------------------------------------------------------
-- Kardex con filtros y paginación. Devuelve { total, rows: [...] }.
-- ---------------------------------------------------------------------
create or replace function public.get_inventory_movements(
  p_store_id uuid,
  p_product_id uuid default null,
  p_type text default null,
  p_from timestamptz default null,
  p_to timestamptz default null,
  p_limit integer default 50,
  p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cost boolean;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'inventory.view');
  v_cost := private.has_permission(p_store_id, 'products.view_cost');

  with f as (
    select m.* from public.inventory_movements m
    where m.store_id = p_store_id
      and (p_product_id is null or m.product_id = p_product_id)
      and (p_type is null or m.movement_type = p_type)
      and (p_from is null or m.created_at >= p_from)
      and (p_to is null or m.created_at < p_to)
  )
  select jsonb_build_object(
    'total', (select count(*) from f),
    'cost_visible', v_cost,
    'rows', coalesce((
      select jsonb_agg(row_to_json(x) order by x.created_at desc, x.id desc) from (
        select m.id, m.created_at, m.product_id, p.name as product_name, p.sku,
               m.movement_type, m.quantity, m.balance_before, m.balance_after,
               u.symbol as unit_symbol, pu.name as presentation_name, m.unit_quantity,
               case when v_cost then m.unit_cost end as unit_cost,
               case when v_cost then m.avg_cost_after end as avg_cost_after,
               m.reason, m.reference_type, m.reference_id,
               pr.full_name as created_by_name
        from f m
        join public.products p on p.id = m.product_id
        join public.units u on u.id = p.base_unit_id
        left join public.product_units pu on pu.id = m.product_unit_id
        left join public.profiles pr on pr.id = m.created_by
        order by m.created_at desc, m.id desc
        limit v_limit offset v_offset
      ) x), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- ---------------------------------------------------------------------
-- Listado de productos (security_invoker: aplica la RLS de quien consulta;
-- el costo promedio sale NULL si no tiene products.view_cost).
-- ---------------------------------------------------------------------
create view public.v_product_list with (security_invoker = true) as
select p.id, p.store_id, p.sku, p.barcode, p.name, p.description, p.active, p.track_inventory,
       p.min_stock, p.image_path, p.created_at, p.updated_at,
       p.category_id, c.name as category_name, pc.id as parent_category_id, pc.name as parent_category_name,
       p.supplier_id,
       p.base_unit_id, u.name as base_unit_name, u.symbol as base_unit_symbol,
       bpu.id as base_product_unit_id, bpu.price as base_price,
       coalesce(b.quantity, 0) as quantity,
       (p.track_inventory and coalesce(b.quantity, 0) <= p.min_stock) as is_low,
       cost.avg_cost,
       (select count(*) from public.product_units x where x.product_id = p.id and x.active) as presentations_count
from public.products p
join public.units u on u.id = p.base_unit_id
left join public.product_units bpu on bpu.product_id = p.id and bpu.is_base
left join public.inventory_balances b on b.product_id = p.id
left join public.product_costs cost on cost.product_id = p.id
left join public.categories c on c.id = p.category_id
left join public.categories pc on pc.id = c.parent_id;
revoke all on public.v_product_list from anon, authenticated;
grant select on public.v_product_list to authenticated;

-- Privilegios de ejecución -------------------------------------------------
revoke all on function public.create_product(uuid, jsonb, jsonb, numeric, numeric, uuid) from public, anon;
revoke all on function public.adjust_inventory(uuid, uuid, text, numeric, text, uuid, numeric, uuid) from public, anon;
revoke all on function public.get_inventory_movements(uuid, uuid, text, timestamptz, timestamptz, integer, integer) from public, anon;
grant execute on function public.create_product(uuid, jsonb, jsonb, numeric, numeric, uuid) to authenticated;
grant execute on function public.adjust_inventory(uuid, uuid, text, numeric, text, uuid, numeric, uuid) to authenticated;
grant execute on function public.get_inventory_movements(uuid, uuid, text, timestamptz, timestamptz, integer, integer) to authenticated;
