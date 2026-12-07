-- =====================================================================
-- Panel principal: contado y crédito por separado.
-- «Cobrado hoy» = ventas de contado del día + abonos del día; lo vendido al
-- crédito se muestra aparte y no suma hasta que el cliente abona.
-- =====================================================================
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
    -- Contado y crédito por separado; lo cobrado del día suma lo de contado más los abonos.
    'sales_today_cash', coalesce((select sum(s.paid_amount) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_today_start
          and (v_all_sales or s.created_by = v_uid)), 0),
    'sales_today_credit', coalesce((select sum(s.credit_amount) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_today_start
          and (v_all_sales or s.created_by = v_uid)), 0),
    'payments_today', coalesce((select sum(cp.amount) from public.customer_payments cp
        where cp.store_id = p_store_id and cp.status = 'applied' and cp.created_at >= v_today_start
          and (v_all_sales or cp.created_by = v_uid)), 0),
    'sales_month_cash', case when v_fin then coalesce((select sum(s.paid_amount) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_month_start), 0) end,
    'sales_month_credit', case when v_fin then coalesce((select sum(s.credit_amount) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_month_start), 0) end,
    'payments_month', case when v_fin then coalesce((select sum(cp.amount) from public.customer_payments cp
        where cp.store_id = p_store_id and cp.status = 'applied' and cp.created_at >= v_month_start), 0) end,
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
