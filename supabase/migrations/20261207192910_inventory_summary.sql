-- =====================================================================
-- Resumen del inventario (pantalla Inventario → Existencias):
-- productos, unidades disponibles, valor a precio de venta y costo total.
-- El costo solo se entrega a quien tiene products.view_cost.
-- =====================================================================
create or replace function public.inventory_summary(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cost boolean;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'products.view');
  v_cost := private.has_permission(p_store_id, 'products.view_cost');

  with rows as (
    select greatest(coalesce(bal.quantity, 0), 0) as stock, coalesce(bal.quantity, 0) as raw_stock,
           coalesce(pu.price, 0) as price, coalesce(pc.avg_cost, 0) as avg_cost, p.min_stock
      from public.products p
      left join public.inventory_balances bal on bal.product_id = p.id
      left join public.product_costs pc on pc.product_id = p.id
      left join public.product_units pu on pu.product_id = p.id and pu.is_base
     where p.store_id = p_store_id and p.active and p.track_inventory)
  select jsonb_build_object(
    'cost_visible', v_cost,
    'products', count(*),
    'in_stock', count(*) filter (where raw_stock > 0),
    'out', count(*) filter (where raw_stock <= 0),
    'low', count(*) filter (where raw_stock <= min_stock),
    'units', coalesce(round(sum(stock), 3), 0),
    'sale_value', coalesce(round(sum(stock * price), 2), 0),
    'cost_value', case when v_cost then coalesce(round(sum(stock * avg_cost), 2), 0) end)
    into r
    from rows;
  return r;
end;
$$;

revoke all on function public.inventory_summary(uuid) from public, anon;
grant execute on function public.inventory_summary(uuid) to authenticated;
