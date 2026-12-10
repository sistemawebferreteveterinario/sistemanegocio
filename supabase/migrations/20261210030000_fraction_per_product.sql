-- =====================================================================
-- Decimales por producto: cada presentación decide si admite decimales,
-- sin importar la unidad (ej. «Unidad» con 1.5 und). El campo
-- units.allows_fraction queda solo como valor sugerido al crear.
-- =====================================================================
create or replace function private.tg_product_units_validate()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_base_unit uuid;
  v_expected numeric;
  v_base_change boolean := coalesce(current_setting('app.base_unit_change', true), '') = 'on';
begin
  select p.base_unit_id into v_base_unit from public.products p where p.id = new.product_id;

  if new.is_base and new.unit_id <> v_base_unit then
    raise exception 'La presentación base debe usar la unidad base del producto' using errcode = '23514';
  end if;

  -- Una presentación eliminada no se vuelve a validar (su unidad puede
  -- haber dejado de ser compatible).
  if new.deleted_at is null then
    v_expected := public.unit_conversion_factor(new.unit_id, v_base_unit);
    if v_expected is not null and abs(v_expected - new.factor) > 0.000001 then
      raise exception 'Equivalencia inválida: 1 % = % unidades base según la configuración, no %',
        (select name from public.units where id = new.unit_id), v_expected, new.factor
        using errcode = '23514';
    end if;
  end if;

  if tg_op = 'UPDATE' and (new.factor <> old.factor or new.unit_id <> old.unit_id or new.product_id <> old.product_id)
     and not (v_base_change and new.is_base and new.factor = old.factor and new.product_id = old.product_id) then
    raise exception 'No se puede cambiar la unidad o equivalencia de una presentación existente; desactívela y cree otra' using errcode = '23514';
  end if;
  return new;
end;
$$;


create or replace function public.change_product_base_unit(
  p_store_id uuid, p_product_id uuid, p_unit_id uuid, p_allows_fraction boolean)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_prod public.products;
  v_base public.product_units;
  v_old_unit public.units;
  v_unit public.units;
  v_conflict text;
begin
  perform private.require_permission(p_store_id, 'products.manage');

  select * into v_prod from public.products p
  where p.id = p_product_id and p.store_id = p_store_id for update;
  if not found or v_prod.deleted_at is not null then
    raise exception 'Producto no encontrado' using errcode = 'P0002';
  end if;
  select * into v_unit from public.units u where u.id = p_unit_id and u.store_id = p_store_id and u.active;
  if not found then raise exception 'Unidad no válida' using errcode = '23514'; end if;
  select * into v_base from public.product_units pu where pu.product_id = p_product_id and pu.is_base;
  select * into v_old_unit from public.units u where u.id = v_prod.base_unit_id;

  if v_unit.id = v_prod.base_unit_id and v_base.allows_fraction = coalesce(p_allows_fraction, false) then
    return;
  end if;

  if v_unit.id <> v_prod.base_unit_id then
    -- Las demás presentaciones con equivalencia fija deben seguir cuadrando.
    select pu.name into v_conflict from public.product_units pu
    where pu.product_id = p_product_id and not pu.is_base and pu.deleted_at is null
      and public.unit_conversion_factor(pu.unit_id, v_unit.id) is not null
      and abs(public.unit_conversion_factor(pu.unit_id, v_unit.id) - pu.factor) > 0.000001
    limit 1;
    if v_conflict is not null then
      raise exception 'La presentación "%" no cuadra con la nueva unidad; elimínela primero', v_conflict using errcode = '23514';
    end if;
    if exists (select 1 from public.product_units pu
               where pu.product_id = p_product_id and not pu.is_base
                 and lower(btrim(pu.name)) = lower(btrim(v_unit.name))) then
      raise exception 'Ya existe una presentación llamada "%"; elimínela o renómbrela primero', v_unit.name using errcode = '23505';
    end if;
  end if;

  perform set_config('app.base_unit_change', 'on', true);
  update public.products set base_unit_id = v_unit.id where id = p_product_id;
  update public.product_units
  set unit_id = v_unit.id,
      name = case when v_unit.id <> v_prod.base_unit_id then v_unit.name else name end,
      allows_fraction = coalesce(p_allows_fraction, false)
  where id = v_base.id;
  perform set_config('app.base_unit_change', 'off', true);

  perform private.log_audit(p_store_id, 'product.base_unit_change', 'products', p_product_id::text,
    jsonb_build_object('product', v_prod.name,
                       'old_unit', v_old_unit.name, 'old_allows_fraction', v_base.allows_fraction,
                       'new_unit', v_unit.name, 'new_allows_fraction', coalesce(p_allows_fraction, false),
                       'quantity', (select b.quantity from public.inventory_balances b where b.product_id = p_product_id)),
    null);
end;
$$;



-- El listado indica si la presentación base admite decimales (edición rápida).
create or replace view public.v_product_list with (security_invoker = true) as
select p.id, p.store_id, p.sku, p.barcode, p.name, p.description, p.active, p.track_inventory,
       p.min_stock, p.image_path, p.created_at, p.updated_at,
       p.category_id, c.name as category_name, pc.id as parent_category_id, pc.name as parent_category_name,
       p.supplier_id,
       p.base_unit_id, u.name as base_unit_name, u.symbol as base_unit_symbol,
       bpu.id as base_product_unit_id, bpu.price as base_price,
       coalesce(b.quantity, 0) as quantity,
       (p.track_inventory and coalesce(b.quantity, 0) <= p.min_stock) as is_low,
       cost.avg_cost,
       (select count(*) from public.product_units x where x.product_id = p.id and x.active) as presentations_count,
       bpu.allows_fraction as base_allows_fraction
from public.products p
join public.units u on u.id = p.base_unit_id
left join public.product_units bpu on bpu.product_id = p.id and bpu.is_base
left join public.inventory_balances b on b.product_id = p.id
left join public.product_costs cost on cost.product_id = p.id
left join public.categories c on c.id = p.category_id
left join public.categories pc on pc.id = c.parent_id
where p.deleted_at is null;
