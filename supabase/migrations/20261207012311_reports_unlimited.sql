-- =====================================================================
-- Reportes sin límite de periodo y exportación completa de productos
--  * report_bounds ya no limita el rango a un año: se puede consultar un
--    año completo o varios. Sigue validando que el rango sea correcto y
--    que esté entre el año 2000 y el 2100.
--  * report_products acepta hasta 5,000 productos (para exportar a
--    Excel/PDF todos los vendidos en el periodo; la pantalla sigue en 200).
-- =====================================================================

create or replace function private.report_bounds(p_store uuid, p_from date, p_to date,
  out v_start timestamptz, out v_end timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare v_tz text;
begin
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Rango de fechas no válido' using errcode = '22023';
  end if;
  if p_from < date '2000-01-01' or p_to > date '2100-12-31' then
    raise exception 'Las fechas deben estar entre el año 2000 y el 2100' using errcode = '22023';
  end if;
  select s.timezone into v_tz from public.stores s where s.id = p_store;
  v_start := p_from::timestamp at time zone coalesce(v_tz, 'America/Managua');
  v_end := (p_to + 1)::timestamp at time zone coalesce(v_tz, 'America/Managua');
end;
$$;
revoke all on function private.report_bounds(uuid, date, date) from public;

create or replace function public.report_products(p_store_id uuid, p_from date, p_to date, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_cost boolean;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 5000);
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  v_cost := private.has_permission(p_store_id, 'products.view_cost');

  with it as (
    select i.product_id, i.base_quantity, i.line_total, i.cost_total
      from public.sale_items i join public.sales s on s.id = i.sale_id
     where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= b.v_start and s.created_at < b.v_end),
  prod as (
    select it.product_id, sum(it.base_quantity) as qty, sum(it.line_total) as revenue, sum(it.cost_total) as cost, count(*) as lines
      from it group by it.product_id)
  select jsonb_build_object(
    'cost_visible', v_cost,
    'products', coalesce((
      select jsonb_agg(jsonb_build_object(
               'product_id', p.id, 'name', p.name, 'sku', p.sku, 'category', c.name, 'unit', u.symbol,
               'quantity', pr.qty, 'revenue', pr.revenue, 'lines', pr.lines,
               'cost', case when v_cost then pr.cost end,
               'profit', case when v_cost then pr.revenue - pr.cost end) order by pr.revenue desc, p.name)
        from (select * from prod order by revenue desc limit v_limit) pr
        join public.products p on p.id = pr.product_id
        left join public.categories c on c.id = p.category_id
        join public.units u on u.id = p.base_unit_id), '[]'::jsonb),
    'categories', coalesce((
      select jsonb_agg(jsonb_build_object('category', d.name, 'revenue', d.revenue, 'products', d.n,
                                          'profit', case when v_cost then d.profit end) order by d.revenue desc)
        from (select coalesce(c.name, 'Sin categoría') as name, sum(pr.revenue) as revenue, count(*) as n,
                     sum(pr.revenue - pr.cost) as profit
                from prod pr join public.products p on p.id = pr.product_id
                left join public.categories c on c.id = p.category_id
               group by 1) d), '[]'::jsonb),
    'product_count', (select count(*) from prod)
  ) into r;
  return r;
end;
$$;
revoke all on function public.report_products(uuid, date, date, integer) from public, anon;
grant execute on function public.report_products(uuid, date, date, integer) to authenticated;
