-- =====================================================================
-- Dinero sacado de caja que se descuenta de la ganancia
--  * Cuenta solo «Sacar dinero» de la caja (gastos y retiros con motivo).
--  * NO cuenta: compras de mercadería pagadas con caja (su costo ya está en
--    la ganancia) ni depósitos de caja al banco (el dinero sigue siendo del negocio).
--  * Lo ve quien ve reportes (igual que la ganancia).
-- =====================================================================
create or replace function public.cash_withdrawals(p_store_id uuid, p_from date, p_to date)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  b record;
  v_tz text;
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'reports.view');
  select * into b from private.report_bounds(p_store_id, p_from, p_to);
  select s.timezone into v_tz from public.stores s where s.id = p_store_id;
  with w as (
    select m.* from public.cash_movements m
     where m.store_id = p_store_id and m.movement_type = 'expense' and m.reference_type is null
       and m.created_at >= b.v_start and m.created_at < b.v_end
       and not exists (select 1 from public.bank_movements bm
                        where bm.store_id = m.store_id and bm.movement_type = 'cash_deposit'
                          and bm.client_op_id is not null and bm.client_op_id = m.client_op_id))
  select jsonb_build_object(
    'total', (select coalesce(sum(-amount), 0) from w),
    'count', (select count(*) from w),
    'by_day', coalesce((select jsonb_agg(jsonb_build_object('day', x.day, 'total', x.total) order by x.day)
        from (select (w.created_at at time zone v_tz)::date as day, sum(-w.amount) as total from w group by 1) x), '[]'::jsonb),
    'list', coalesce((select jsonb_agg(jsonb_build_object('id', w.id, 'at', w.created_at, 'amount', -w.amount,
               'description', w.description, 'cashier', private.user_name(w.created_by)) order by w.created_at desc)
        from (select * from w order by created_at desc limit 500) w), '[]'::jsonb)
  ) into r;
  return r;
end;
$$;
revoke all on function public.cash_withdrawals(uuid, date, date) from public, anon;
grant execute on function public.cash_withdrawals(uuid, date, date) to authenticated;
