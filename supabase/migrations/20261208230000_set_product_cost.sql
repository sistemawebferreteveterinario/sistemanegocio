-- =====================================================================
-- Cambiar a mano el costo de un producto («Lo compró a»)
--
-- El costo promedio lo mantiene el kardex con cada entrada. Si el costo
-- quedó mal (por ejemplo al importar), quien edita productos y ve costos
-- puede corregirlo. Queda en la auditoría con el costo anterior y el nuevo.
-- La protección de la tabla sigue: solo esta función puede saltarla.
-- =====================================================================

create or replace function private.tg_product_costs_guard()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if pg_trigger_depth() < 2
     and not (tg_op = 'UPDATE' and coalesce(current_setting('app.cost_override', true), '') = 'on') then
    raise exception 'El costo promedio solo se modifica mediante movimientos de inventario' using errcode = '42501';
  end if;
  return coalesce(new, old);
end;
$$;

create or replace function public.set_product_cost(p_store_id uuid, p_product_id uuid, p_cost numeric, p_reason text default null)
returns numeric
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_old numeric;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  perform private.require_permission(p_store_id, 'products.manage');
  perform private.require_permission(p_store_id, 'products.view_cost');
  if p_cost is null or p_cost < 0 or p_cost > 99999999 or p_cost <> round(p_cost, 6) then
    raise exception 'Costo no válido' using errcode = '23514';
  end if;
  if v_reason is not null and length(v_reason) > 300 then
    raise exception 'El motivo es muy largo (máximo 300 letras)' using errcode = '23514';
  end if;
  select c.avg_cost into v_old from public.product_costs c
   where c.product_id = p_product_id and c.store_id = p_store_id for update;
  if not found then raise exception 'Producto no encontrado' using errcode = 'P0002'; end if;

  perform set_config('app.cost_override', 'on', true);
  update public.product_costs set avg_cost = round(p_cost, 6), last_cost = round(p_cost, 6), updated_at = now()
   where product_id = p_product_id and store_id = p_store_id;
  perform set_config('app.cost_override', 'off', true);

  perform private.log_audit(p_store_id, 'product.cost', 'products', p_product_id::text,
    jsonb_build_object('before', v_old, 'after', round(p_cost, 6)), coalesce(v_reason, 'Corrección de costo'));
  return round(p_cost, 6);
end;
$$;

revoke all on function public.set_product_cost(uuid, uuid, numeric, text) from public, anon;
grant execute on function public.set_product_cost(uuid, uuid, numeric, text) to authenticated;
