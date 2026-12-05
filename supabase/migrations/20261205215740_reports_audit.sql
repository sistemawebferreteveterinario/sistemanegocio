-- =====================================================================
-- Fase 6 · Reportes, auditoría y configuración
--   * Reportes de solo lectura (RPC SECURITY DEFINER con permiso
--     reports.view + el permiso del módulo; costos y utilidad sólo con
--     products.view_cost).
--   * sales_totals: resumen de ventas (contado / crédito) respetando
--     sales.view_all (si no, sólo las ventas propias).
--   * get_audit_log: bitácora con filtros y nombres de usuario.
--   * Validación en servidor de la configuración del negocio.
-- =====================================================================

-- Límites [inicio, fin) de un rango de fechas locales de la tienda.
create or replace function private.report_bounds(p_store uuid, p_from date, p_to date,
  out v_start timestamptz, out v_end timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare v_tz text;
begin
  if p_from is null or p_to is null or p_from > p_to then
    raise exception 'Rango de fechas no válido' using errcode = '22023';
  end if;
  if p_to - p_from > 366 then
    raise exception 'El rango máximo es de un año' using errcode = '22023';
  end if;
  select s.timezone into v_tz from public.stores s where s.id = p_store;
  v_start := p_from::timestamp at time zone coalesce(v_tz, 'America/Managua');
  v_end := (p_to + 1)::timestamp at time zone coalesce(v_tz, 'America/Managua');
end;
$$;
revoke all on function private.report_bounds(uuid, date, date) from public;

create or replace function private.user_name(p_user uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select coalesce(nullif(p.full_name, ''), p.email) from public.profiles p where p.id = p_user
$$;
revoke all on function private.user_name(uuid) from public;

-- =====================================================================
-- Resumen de ventas para la pantalla de Ventas (contado vs. crédito)
-- =====================================================================
create or replace function public.sales_totals(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_all boolean;
  v_uid uuid := (select auth.uid());
  r jsonb;
begin
  if not private.has_any_permission(p_store_id, array['sales.create','sales.view_all']) then
    raise exception 'No tiene permiso para consultar ventas' using errcode = '42501';
  end if;
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  v_all := private.has_permission(p_store_id, 'sales.view_all');
  with ok as (
    select x.* from public.sales x
     where x.store_id = p_store_id and x.status = 'completed'
       and x.created_at >= b.v_start and x.created_at < b.v_end
       and (v_all or x.created_by = v_uid))
  select jsonb_build_object(
    'scope', case when v_all then 'store' else 'own' end,
    'count', (select count(*) from ok),
    'total', (select coalesce(sum(total), 0) from ok),
    'cash_count', (select count(*) from ok where sale_type = 'cash'),
    'cash_total', (select coalesce(sum(total), 0) from ok where sale_type = 'cash'),
    'credit_count', (select count(*) from ok where sale_type <> 'cash'),
    'paid', (select coalesce(sum(paid_amount), 0) from ok),
    'credit', (select coalesce(sum(credit_amount), 0) from ok),
    'by_method', jsonb_build_object(
      'cash', coalesce((select sum(p.amount) from public.sale_payments p join ok on ok.id = p.sale_id where p.method = 'cash'), 0),
      'card', coalesce((select sum(p.amount) from public.sale_payments p join ok on ok.id = p.sale_id where p.method = 'card'), 0),
      'transfer', coalesce((select sum(p.amount) from public.sale_payments p join ok on ok.id = p.sale_id where p.method = 'transfer'), 0))
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Reporte de ventas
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
        'profit', case when v_cost then coalesce(sum(total - cost_total), 0) end) from ok),
    'voided', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where status = 'voided'),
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
      select jsonb_agg(jsonb_build_object('day', d.day, 'count', d.n, 'total', d.total, 'cash_total', d.cash_total,
                                          'credit', d.credit, 'profit', d.profit) order by d.day)
        from (select (ok.created_at at time zone v_tz)::date as day, count(*) as n, sum(ok.total) as total,
                     coalesce(sum(ok.total) filter (where ok.sale_type = 'cash'), 0) as cash_total,
                     sum(ok.credit_amount) as credit,
                     case when v_cost then sum(ok.total - ok.cost_total) end as profit
                from ok group by 1) d), '[]'::jsonb),
    'by_seller', coalesce((
      select jsonb_agg(jsonb_build_object('user_id', d.created_by, 'name', private.user_name(d.created_by), 'count', d.n,
                                          'total', d.total, 'credit', d.credit) order by d.total desc)
        from (select ok.created_by, count(*) as n, sum(ok.total) as total, sum(ok.credit_amount) as credit
                from ok group by ok.created_by) d), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Productos más vendidos y ventas por categoría
-- =====================================================================
create or replace function public.report_products(p_store_id uuid, p_from date, p_to date, p_limit integer default 100)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_cost boolean;
  v_limit integer := least(greatest(coalesce(p_limit, 100), 1), 500);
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

-- =====================================================================
-- Inventario actual (valorizado sólo con products.view_cost)
-- =====================================================================
create or replace function public.report_inventory(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_cost boolean;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  perform private.require_permission(p_store_id, 'products.view');
  v_cost := private.has_permission(p_store_id, 'products.view_cost');

  with rows as (
    select p.id, p.name, p.sku, c.name as category, u.symbol as unit, coalesce(bal.quantity, 0) as stock, p.min_stock,
           coalesce(pc.avg_cost, 0) as avg_cost
      from public.products p
      join public.units u on u.id = p.base_unit_id
      left join public.categories c on c.id = p.category_id
      left join public.inventory_balances bal on bal.product_id = p.id
      left join public.product_costs pc on pc.product_id = p.id
     where p.store_id = p_store_id and p.active and p.track_inventory)
  select jsonb_build_object(
    'cost_visible', v_cost,
    'totals', jsonb_build_object(
      'products', (select count(*) from rows),
      'low', (select count(*) from rows where stock <= min_stock),
      'out', (select count(*) from rows where stock <= 0),
      'value', case when v_cost then (select coalesce(round(sum(greatest(stock, 0) * avg_cost), 2), 0) from rows) end),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'product_id', id, 'name', name, 'sku', sku, 'category', category, 'unit', unit,
               'stock', stock, 'min_stock', min_stock, 'low', stock <= min_stock,
               'avg_cost', case when v_cost then avg_cost end,
               'value', case when v_cost then round(greatest(stock, 0) * avg_cost, 2) end) order by name)
        from rows), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Cuentas por cobrar por antigüedad de vencimiento
-- =====================================================================
create or replace function public.report_receivables(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_today date := private.store_today(p_store_id);
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  perform private.require_permission(p_store_id, 'customers.view');

  with open_r as (
    select rv.customer_id, rv.balance, rv.due_date,
           case when rv.due_date is null or rv.due_date >= v_today then 0 else v_today - rv.due_date end as late
      from public.receivables rv
     where rv.store_id = p_store_id and rv.status = 'open' and rv.balance > 0),
  agg as (
    select o.customer_id,
           sum(o.balance) filter (where late = 0) as current_amt,
           sum(o.balance) filter (where late between 1 and 30) as d30,
           sum(o.balance) filter (where late between 31 and 60) as d60,
           sum(o.balance) filter (where late between 61 and 90) as d90,
           sum(o.balance) filter (where late > 90) as d90p,
           sum(o.balance) as total,
           max(o.late) as max_late,
           count(*) as docs
      from open_r o group by o.customer_id)
  select jsonb_build_object(
    'as_of', v_today,
    'totals', jsonb_build_object(
      'customers', (select count(*) from agg),
      'current', coalesce((select sum(current_amt) from agg), 0),
      'd30', coalesce((select sum(d30) from agg), 0),
      'd60', coalesce((select sum(d60) from agg), 0),
      'd90', coalesce((select sum(d90) from agg), 0),
      'd90p', coalesce((select sum(d90p) from agg), 0),
      'total', coalesce((select sum(total) from agg), 0)),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'customer_id', c.id, 'name', c.full_name, 'phone', c.phone,
               'current', coalesce(a.current_amt, 0), 'd30', coalesce(a.d30, 0), 'd60', coalesce(a.d60, 0),
               'd90', coalesce(a.d90, 0), 'd90p', coalesce(a.d90p, 0), 'total', a.total,
               'max_late', a.max_late, 'documents', a.docs) order by a.max_late desc, a.total desc)
        from agg a join public.customers c on c.id = a.customer_id), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Compras por proveedor y producto
-- =====================================================================
create or replace function public.report_purchases(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  perform private.require_permission(p_store_id, 'purchases.view');
  perform private.report_bounds(p_store_id, p_from, p_to);

  with pu as (
    select p.* from public.purchases p
     where p.store_id = p_store_id and p.status = 'confirmed' and p.purchase_date between p_from and p_to)
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'count', (select count(*) from pu),
      'total', (select coalesce(sum(total), 0) from pu),
      'from_cash', (select coalesce(sum(total) filter (where paid_from_cash), 0) from pu)),
    'by_supplier', coalesce((
      select jsonb_agg(jsonb_build_object('supplier_id', d.supplier_id, 'name', coalesce(s.name, 'Sin proveedor'),
                                          'count', d.n, 'total', d.total, 'last_date', d.last_date) order by d.total desc)
        from (select supplier_id, count(*) as n, sum(total) as total, max(purchase_date) as last_date from pu group by supplier_id) d
        left join public.suppliers s on s.id = d.supplier_id), '[]'::jsonb),
    'by_product', coalesce((
      select jsonb_agg(jsonb_build_object('product_id', d.product_id, 'name', p.name, 'unit', u.symbol,
                                          'quantity', d.qty, 'total', d.total) order by d.total desc)
        from (select i.product_id, sum(i.base_quantity) as qty, sum(i.line_total) as total
                from public.purchase_items i join pu on pu.id = i.purchase_id
               group by i.product_id order by 3 desc limit 100) d
        join public.products p on p.id = d.product_id
        join public.units u on u.id = p.base_unit_id), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Cierres de caja: faltantes y sobrantes
-- =====================================================================
create or replace function public.report_cash(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  perform private.require_permission(p_store_id, 'cash.manage');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);

  with cs as (
    select s.* from public.cash_sessions s
     where s.store_id = p_store_id and s.status = 'closed' and s.closed_at >= b.v_start and s.closed_at < b.v_end)
  select jsonb_build_object(
    'totals', jsonb_build_object(
      'sessions', (select count(*) from cs),
      'expected', (select coalesce(sum(expected_amount), 0) from cs),
      'counted', (select coalesce(sum(counted_amount), 0) from cs),
      'shortage', (select coalesce(sum(difference) filter (where difference < 0), 0) from cs),
      'overage', (select coalesce(sum(difference) filter (where difference > 0), 0) from cs),
      'with_difference', (select count(*) from cs where difference <> 0)),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'session_id', cs.id, 'register', reg.name, 'cashier', private.user_name(cs.opened_by),
               'opened_at', cs.opened_at, 'closed_at', cs.closed_at, 'opening', cs.opening_amount,
               'expected', cs.expected_amount, 'counted', cs.counted_amount, 'difference', cs.difference) order by cs.closed_at desc)
        from cs join public.cash_registers reg on reg.id = cs.register_id), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Bitácora de auditoría
-- =====================================================================
create or replace function public.get_audit_log(
  p_store_id uuid,
  p_from date,
  p_to date,
  p_user_id uuid default null,
  p_entity text default null,
  p_search text default null,
  p_limit integer default 50,
  p_offset integer default 0)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_limit integer := least(greatest(coalesce(p_limit, 50), 1), 200);
  v_offset integer := greatest(coalesce(p_offset, 0), 0);
  v_search text := nullif(btrim(coalesce(p_search, '')), '');
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'audit.view');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  if v_search is not null and length(v_search) > 100 then
    raise exception 'Búsqueda demasiado larga' using errcode = '22023';
  end if;

  with f as (
    select a.* from public.audit_logs a
     where a.store_id = p_store_id and a.created_at >= b.v_start and a.created_at < b.v_end
       and (p_user_id is null or a.user_id = p_user_id)
       and (p_entity is null or a.entity = p_entity)
       and (v_search is null
            or a.action ilike '%' || v_search || '%'
            or a.entity_id ilike '%' || v_search || '%'
            or a.reason ilike '%' || v_search || '%'
            or a.details::text ilike '%' || v_search || '%'))
  select jsonb_build_object(
    'total', (select count(*) from f),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', x.id, 'created_at', x.created_at, 'user_id', x.user_id, 'user_name', private.user_name(x.user_id),
               'action', x.action, 'entity', x.entity, 'entity_id', x.entity_id, 'reason', x.reason, 'details', x.details)
               order by x.created_at desc, x.id desc)
        from (select * from f order by created_at desc, id desc limit v_limit offset v_offset) x), '[]'::jsonb),
    'users', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.user_id, 'name', private.user_name(m.user_id)) order by private.user_name(m.user_id))
        from public.store_members m where m.store_id = p_store_id), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;

-- =====================================================================
-- Configuración: validaciones del lado del servidor
-- =====================================================================
create or replace function private.tg_validate_store()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.timezone is distinct from old.timezone
     and not exists (select 1 from pg_catalog.pg_timezone_names t where t.name = new.timezone) then
    raise exception 'Zona horaria no válida' using errcode = '23514';
  end if;
  -- El logo debe estar en la carpeta de la propia tienda.
  if new.logo_path is not null and split_part(new.logo_path, '/', 1) <> new.id::text then
    raise exception 'Ruta de logo no válida' using errcode = '23514';
  end if;
  new.name := btrim(new.name);
  return new;
end;
$$;
drop trigger if exists stores_validate on public.stores;
create trigger stores_validate before update on public.stores for each row execute function private.tg_validate_store();

-- Privilegios ---------------------------------------------------------------
revoke all on function public.sales_totals(uuid, date, date) from public, anon;
revoke all on function public.report_sales(uuid, date, date) from public, anon;
revoke all on function public.report_products(uuid, date, date, integer) from public, anon;
revoke all on function public.report_inventory(uuid) from public, anon;
revoke all on function public.report_receivables(uuid) from public, anon;
revoke all on function public.report_purchases(uuid, date, date) from public, anon;
revoke all on function public.report_cash(uuid, date, date) from public, anon;
revoke all on function public.get_audit_log(uuid, date, date, uuid, text, text, integer, integer) from public, anon;
grant execute on function public.sales_totals(uuid, date, date) to authenticated;
grant execute on function public.report_sales(uuid, date, date) to authenticated;
grant execute on function public.report_products(uuid, date, date, integer) to authenticated;
grant execute on function public.report_inventory(uuid) to authenticated;
grant execute on function public.report_receivables(uuid) to authenticated;
grant execute on function public.report_purchases(uuid, date, date) to authenticated;
grant execute on function public.report_cash(uuid, date, date) to authenticated;
grant execute on function public.get_audit_log(uuid, date, date, uuid, text, text, integer, integer) to authenticated;
