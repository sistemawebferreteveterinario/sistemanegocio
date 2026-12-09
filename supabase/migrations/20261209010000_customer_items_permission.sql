-- =====================================================================
-- Permiso «Ver los productos que llevaron los clientes»
--  * El administrador lo marca a cada empleado por separado.
--  * Con él, el empleado ve los productos de TODAS las facturas del cliente
--    (no solo las que él vendió), sin ver el resto de ventas del negocio:
--    no cambia la política de public.sales; se lee por esta función.
--  * Sin él, sigue igual que antes: quien ve todas las ventas ve todo; quien
--    solo vende ve únicamente sus propias ventas.
--  * Nunca devuelve costos.
-- =====================================================================

insert into public.permissions (code, module, description, sort_order) values
  ('customers.view_items', 'Clientes', 'Ver los productos que llevaron los clientes (todas sus facturas)', 52)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;

insert into public.role_permissions (store_id, role_id, permission_code)
select r.store_id, r.id, 'customers.view_items' from public.roles r where r.code = 'admin'
on conflict do nothing;

-- p_sale_ids nulo: las últimas 300 facturas no anuladas del cliente (solo crédito si p_only_credit).
-- p_sale_ids dado: esas facturas del cliente (cualquier estado; máx. 500), p. ej. para el estado de cuenta.
create or replace function public.customer_sales_items(
  p_store_id uuid, p_customer_id uuid, p_sale_ids uuid[] default null, p_only_credit boolean default false
) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_all boolean;
  v_own boolean;
  v_ids uuid[];
begin
  if v_uid is null or not private.has_permission(p_store_id, 'customers.view') then
    raise exception 'Sin permiso para ver clientes' using errcode = '42501';
  end if;
  if not exists (select 1 from public.customers c where c.id = p_customer_id and c.store_id = p_store_id) then
    raise exception 'Cliente no encontrado' using errcode = 'P0002';
  end if;
  if p_sale_ids is not null and cardinality(p_sale_ids) > 500 then
    raise exception 'Demasiadas facturas' using errcode = '22023';
  end if;

  v_all := private.has_permission(p_store_id, 'sales.view_all') or private.has_permission(p_store_id, 'customers.view_items');
  v_own := private.has_permission(p_store_id, 'sales.create');

  select coalesce(array_agg(x.id), '{}') into v_ids from (
    select s.id from public.sales s
    where s.store_id = p_store_id and s.customer_id = p_customer_id
      and (v_all or (v_own and s.created_by = v_uid))
      and (case when p_sale_ids is null
                then s.status <> 'voided' and (not p_only_credit or s.credit_amount > 0)
                else s.id = any (p_sale_ids) end)
    order by s.created_at desc
    limit case when p_sale_ids is null then 300 else 500 end
  ) x;

  return jsonb_build_object(
    'sales', coalesce((
      select jsonb_agg(jsonb_build_object('id', s.id, 'invoice_code', s.invoice_code, 'created_at', s.created_at,
               'credit_amount', s.credit_amount, 'total', s.total, 'status', s.status) order by s.created_at desc)
      from public.sales s where s.id = any (v_ids)), '[]'::jsonb),
    'lines', coalesce((
      select jsonb_agg(jsonb_build_object('sale_id', i.sale_id, 'line_no', i.line_no, 'product_id', i.product_id,
               'product_name', i.product_name, 'unit_name', i.unit_name, 'unit_symbol', i.unit_symbol,
               'quantity', i.quantity, 'unit_price', i.unit_price, 'line_total', i.line_total) order by i.sale_id, i.line_no)
      from public.sale_items i where i.sale_id = any (v_ids)), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.customer_sales_items(uuid, uuid, uuid[], boolean) from public, anon;
grant execute on function public.customer_sales_items(uuid, uuid, uuid[], boolean) to authenticated;
