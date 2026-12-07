-- =====================================================================
-- Reporte de ventas, tabla «Por día»: la columna Contado es lo cobrado al vender
-- (incluye el abono inicial de las ventas mixtas), así Contado + Crédito = Total.
-- Se agregan los abonos de clientes de cada día, para que Contado + Abonos
-- cuadre con «Cobrado».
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
    -- Las ventas reemplazadas por una edición no cuentan como anuladas.
    'voided', (select jsonb_build_object('count', count(*), 'total', coalesce(sum(total), 0)) from s where status = 'voided' and replaced_by_sale_id is null),
    'edited', (select jsonb_build_object('count', count(*)) from s where status = 'voided' and replaced_by_sale_id is not null),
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
                                          'paid', coalesce(v.paid, 0), 'collections', coalesce(cd.amount, 0),
                                          'profit', case when v_cost then coalesce(e.profit, 0) end) order by d.day)
        from (select (ok.created_at at time zone v_tz)::date as day from ok
              union
              select (ev.at at time zone v_tz)::date from ev where v_cost
              union
              select (c.created_at at time zone v_tz)::date from public.customer_payments c
               where c.store_id = p_store_id and c.status = 'applied' and c.created_at >= b.v_start and c.created_at < b.v_end) d
        left join (select (ok.created_at at time zone v_tz)::date as day, count(*) as n, sum(ok.total) as total,
                          coalesce(sum(ok.total) filter (where ok.sale_type = 'cash'), 0) as cash_total,
                          sum(ok.credit_amount) as credit, sum(ok.paid_amount) as paid
                     from ok group by 1) v on v.day = d.day
        left join (select (c.created_at at time zone v_tz)::date as day, sum(c.amount) as amount
                     from public.customer_payments c
                    where c.store_id = p_store_id and c.status = 'applied' and c.created_at >= b.v_start and c.created_at < b.v_end
                    group by 1) cd on cd.day = d.day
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
