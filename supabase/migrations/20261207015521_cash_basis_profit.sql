-- =====================================================================
-- Ganancia cobrada (pedido del cliente): las ventas al crédito NO suman a la
-- ganancia del día en que se venden, sino conforme el cliente va abonando.
--
--   · Venta de contado (o la parte pagada al vender): su ganancia cuenta ese día.
--   · Cada abono aplicado a una venta al crédito: cuenta la parte proporcional
--     de la ganancia de esa venta, el día del abono.
--       ganancia del abono = abono × (total − costo) / total
--   · Ventas anuladas y abonos anulados no cuentan.
-- =====================================================================

create or replace function private.profit_events(p_store_id uuid, p_start timestamptz, p_end timestamptz)
returns table (at timestamptz, source text, collected numeric, profit numeric)
language sql stable security definer set search_path = ''
as $$
  select s.created_at, 'sale'::text, s.paid_amount,
         case when s.total > 0 then round(s.paid_amount * (s.total - s.cost_total) / s.total, 2)
              else s.total - s.cost_total end
    from public.sales s
   where s.store_id = p_store_id and s.status = 'completed'
     and s.created_at >= p_start and s.created_at < p_end
  union all
  select cp.created_at, 'payment'::text, pa.amount,
         round(pa.amount * (s.total - s.cost_total) / s.total, 2)
    from public.payment_allocations pa
    join public.customer_payments cp on cp.id = pa.payment_id
    join public.receivables rv on rv.id = pa.receivable_id
    join public.sales s on s.id = rv.sale_id
   where cp.store_id = p_store_id and cp.status = 'applied'
     and s.status = 'completed' and s.total > 0
     and cp.created_at >= p_start and cp.created_at < p_end
$$;
revoke all on function private.profit_events(uuid, timestamptz, timestamptz) from public, anon, authenticated;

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

create or replace function public.dashboard_summary(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tz text;
  v_today_start timestamptz;
  v_month_start timestamptz;
  v_fin boolean;
  v_all_sales boolean;
  v_uid uuid := (select auth.uid());
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'dashboard.view');
  select timezone into v_tz from public.stores where id = p_store_id;
  v_today_start := date_trunc('day', now() at time zone v_tz) at time zone v_tz;
  v_month_start := date_trunc('month', now() at time zone v_tz) at time zone v_tz;
  v_fin := private.has_permission(p_store_id, 'reports.view');
  v_all_sales := private.has_permission(p_store_id, 'sales.view_all');

  select jsonb_build_object(
    'scope', case when v_all_sales then 'store' else 'own' end,
    'financials_visible', v_fin,
    'sales_today_total', coalesce((select sum(s.total) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_today_start
          and (v_all_sales or s.created_by = v_uid)), 0),
    'sales_today_count', (select count(*) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_today_start
          and (v_all_sales or s.created_by = v_uid)),
    'sales_month_total', case when v_fin then coalesce((select sum(s.total) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_month_start), 0) end,
    -- Ganancia cobrada: el crédito suma conforme el cliente abona.
    'profit_month_estimate', case when v_fin then (select coalesce(sum(e.profit), 0)
        from private.profit_events(p_store_id, v_month_start, 'infinity') e) end,
    'profit_today', case when v_fin then (select coalesce(sum(e.profit), 0)
        from private.profit_events(p_store_id, v_today_start, 'infinity') e) end,
    'purchases_month_total', case when v_fin then coalesce((select sum(p.total) from public.purchases p
        where p.store_id = p_store_id and p.status = 'confirmed'
          and p.purchase_date >= date_trunc('month', now() at time zone v_tz)::date), 0) end,
    'receivables_total', case when private.has_permission(p_store_id, 'customers.view') then
        coalesce((select sum(a.balance) from public.customer_accounts a where a.store_id = p_store_id), 0) end,
    'customers_count', (select count(*) from public.customers c where c.store_id = p_store_id and c.active),
    'products_count', (select count(*) from public.products p where p.store_id = p_store_id and p.active),
    'low_stock_count', (select count(*) from public.products p
        left join public.inventory_balances b on b.product_id = p.id
        where p.store_id = p_store_id and p.active and p.track_inventory and coalesce(b.quantity, 0) <= p.min_stock)
  ) into r;
  return r;
end;
$$;
