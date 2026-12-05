-- =====================================================================
-- 0400 · Row Level Security y privilegios
-- =====================================================================
-- Reglas:
--  * anon no tiene acceso a ninguna tabla.
--  * authenticated solo ve filas de tiendas donde es miembro ACTIVO y,
--    además, posee el permiso requerido por el módulo.
--  * Las tablas transaccionales (ventas, abonos, kardex, caja, compras…)
--    no tienen INSERT/UPDATE/DELETE directos: se escriben solo mediante
--    funciones RPC con validación de permisos en PostgreSQL.
--  * No existe DELETE para ningún rol de la API (se usa active=false o anulación).
-- =====================================================================

-- Funciones auxiliares adicionales para políticas -----------------------
create or replace function private.coworker_user_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select distinct m2.user_id
  from public.store_members m
  join public.stores s on s.id = m.store_id and s.active
  join public.store_members m2 on m2.store_id = m.store_id
  where m.user_id = (select auth.uid()) and m.active
$$;

create or replace function private.my_cash_session_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select cs.id from public.cash_sessions cs
  where cs.opened_by = (select auth.uid())
    and cs.store_id in (select private.member_store_ids())
$$;

-- Privilegios base ---------------------------------------------------------
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
revoke all on all functions in schema private from public, anon, authenticated;

alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from public, anon, authenticated;
alter default privileges in schema private revoke all on functions from public;

grant execute on function
  private.stores_with_permission(text),
  private.member_store_ids(),
  private.has_permission(uuid, text),
  private.is_member(uuid),
  private.coworker_user_ids(),
  private.my_cash_session_ids()
to authenticated;

-- Habilitar RLS en todas las tablas --------------------------------------
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;

-- Lectura por tablas (SELECT) ---------------------------------------------
grant select on
  public.stores, public.business_settings, public.profiles, public.permissions,
  public.roles, public.role_permissions, public.store_members, public.audit_logs,
  public.units, public.categories, public.suppliers, public.products, public.product_costs,
  public.product_units, public.product_prices, public.inventory_balances, public.inventory_movements,
  public.customers, public.customer_accounts, public.cash_registers, public.cash_sessions,
  public.cash_movements, public.sales, public.sale_items, public.sale_payments, public.receivables,
  public.customer_payments, public.payment_allocations, public.customer_account_movements,
  public.purchases, public.purchase_items
to authenticated;

-- Escrituras directas permitidas (columnas explícitas) -------------------
grant update (name, legal_name, tax_id, address, phone, email, logo_path, timezone) on public.stores to authenticated;
grant update (allow_negative_stock, default_credit_limit, default_credit_days, max_discount_percent,
              ticket_paper_width, ticket_header, ticket_footer, ticket_show_logo, invoice_prefix,
              session_idle_minutes, require_open_cash_for_sales) on public.business_settings to authenticated;
grant update (full_name, phone, avatar_path) on public.profiles to authenticated;

grant insert (store_id, code, name, symbol, allows_fraction, ref_unit_id, ref_factor, active, sort_order) on public.units to authenticated;
grant update (name, symbol, allows_fraction, ref_unit_id, ref_factor, active, sort_order) on public.units to authenticated;

grant insert (store_id, parent_id, name, description, active, sort_order) on public.categories to authenticated;
grant update (parent_id, name, description, active, sort_order) on public.categories to authenticated;

grant insert (store_id, name, tax_id, contact_name, phone, email, address, notes, active) on public.suppliers to authenticated;
grant update (name, tax_id, contact_name, phone, email, address, notes, active) on public.suppliers to authenticated;

grant update (sku, barcode, name, description, category_id, base_unit_id, supplier_id, image_path, min_stock, track_inventory, active) on public.products to authenticated;
grant update (name, price, allows_fraction, barcode, active, sort_order) on public.product_units to authenticated;
grant insert (store_id, product_id, unit_id, name, factor, price, allows_fraction, barcode, active, sort_order) on public.product_units to authenticated;

grant insert (store_id, full_name, phone, address, id_number, credit_limit, credit_days, credit_blocked, active, notes) on public.customers to authenticated;
grant update (full_name, phone, address, id_number, credit_limit, credit_days, credit_blocked, active, notes) on public.customers to authenticated;

grant insert (store_id, name, active) on public.cash_registers to authenticated;
grant update (name, active) on public.cash_registers to authenticated;

-- Políticas ----------------------------------------------------------------
-- stores
create policy stores_select on public.stores for select to authenticated
  using (id in (select private.member_store_ids()));
create policy stores_update on public.stores for update to authenticated
  using (id in (select private.stores_with_permission('settings.manage')))
  with check (id in (select private.stores_with_permission('settings.manage')));

-- business_settings
create policy business_settings_select on public.business_settings for select to authenticated
  using (store_id in (select private.member_store_ids()));
create policy business_settings_update on public.business_settings for update to authenticated
  using (store_id in (select private.stores_with_permission('settings.manage')))
  with check (store_id in (select private.stores_with_permission('settings.manage')));

-- profiles: el propio perfil y los compañeros de tienda (para mostrar nombres)
create policy profiles_select on public.profiles for select to authenticated
  using (id = (select auth.uid()) or id in (select private.coworker_user_ids()));
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- permissions: catálogo global de códigos (no contiene datos comerciales)
create policy permissions_select on public.permissions for select to authenticated using (true);

-- roles / role_permissions: miembros de la tienda
create policy roles_select on public.roles for select to authenticated
  using (store_id in (select private.member_store_ids()));
create policy role_permissions_select on public.role_permissions for select to authenticated
  using (store_id in (select private.member_store_ids()));

-- store_members: la propia membresía o, con users.manage, todas las de la tienda
create policy store_members_select on public.store_members for select to authenticated
  using (user_id = (select auth.uid())
         or store_id in (select private.stores_with_permission('users.manage')));

-- audit_logs
create policy audit_logs_select on public.audit_logs for select to authenticated
  using (store_id in (select private.stores_with_permission('audit.view')));

-- units
create policy units_select on public.units for select to authenticated
  using (store_id in (select private.member_store_ids()));
create policy units_insert on public.units for insert to authenticated
  with check (store_id in (select private.stores_with_permission('units.manage')));
create policy units_update on public.units for update to authenticated
  using (store_id in (select private.stores_with_permission('units.manage')) and not is_system)
  with check (store_id in (select private.stores_with_permission('units.manage')));

-- categories
create policy categories_select on public.categories for select to authenticated
  using (store_id in (select private.stores_with_permission('products.view')));
create policy categories_insert on public.categories for insert to authenticated
  with check (store_id in (select private.stores_with_permission('products.manage')));
create policy categories_update on public.categories for update to authenticated
  using (store_id in (select private.stores_with_permission('products.manage')))
  with check (store_id in (select private.stores_with_permission('products.manage')));

-- suppliers
create policy suppliers_select on public.suppliers for select to authenticated
  using (store_id in (select private.stores_with_permission('suppliers.view')));
create policy suppliers_insert on public.suppliers for insert to authenticated
  with check (store_id in (select private.stores_with_permission('suppliers.manage')));
create policy suppliers_update on public.suppliers for update to authenticated
  using (store_id in (select private.stores_with_permission('suppliers.manage')))
  with check (store_id in (select private.stores_with_permission('suppliers.manage')));

-- products (alta mediante RPC para crear presentación base y existencia inicial de forma atómica)
create policy products_select on public.products for select to authenticated
  using (store_id in (select private.stores_with_permission('products.view')));
create policy products_update on public.products for update to authenticated
  using (store_id in (select private.stores_with_permission('products.manage')))
  with check (store_id in (select private.stores_with_permission('products.manage')));

create policy product_costs_select on public.product_costs for select to authenticated
  using (store_id in (select private.stores_with_permission('products.view_cost')));

create policy product_units_select on public.product_units for select to authenticated
  using (store_id in (select private.stores_with_permission('products.view')));
create policy product_units_insert on public.product_units for insert to authenticated
  with check (store_id in (select private.stores_with_permission('products.manage')) and not is_base);
create policy product_units_update on public.product_units for update to authenticated
  using (store_id in (select private.stores_with_permission('products.manage')))
  with check (store_id in (select private.stores_with_permission('products.manage')));

create policy product_prices_select on public.product_prices for select to authenticated
  using (store_id in (select private.stores_with_permission('products.view')));

create policy inventory_balances_select on public.inventory_balances for select to authenticated
  using (store_id in (select private.stores_with_permission('products.view')));
create policy inventory_movements_select on public.inventory_movements for select to authenticated
  using (store_id in (select private.stores_with_permission('inventory.view')));

-- customers y créditos
create policy customers_select on public.customers for select to authenticated
  using (store_id in (select private.stores_with_permission('customers.view')));
create policy customers_insert on public.customers for insert to authenticated
  with check (store_id in (select private.stores_with_permission('customers.manage')));
create policy customers_update on public.customers for update to authenticated
  using (store_id in (select private.stores_with_permission('customers.manage'))
         or store_id in (select private.stores_with_permission('credit.manage')))
  with check (store_id in (select private.stores_with_permission('customers.manage'))
         or store_id in (select private.stores_with_permission('credit.manage')));

create policy customer_accounts_select on public.customer_accounts for select to authenticated
  using (store_id in (select private.stores_with_permission('customers.view')));
create policy customer_account_movements_select on public.customer_account_movements for select to authenticated
  using (store_id in (select private.stores_with_permission('customers.view')));
create policy receivables_select on public.receivables for select to authenticated
  using (store_id in (select private.stores_with_permission('customers.view')));
create policy customer_payments_select on public.customer_payments for select to authenticated
  using (store_id in (select private.stores_with_permission('customers.view')));
create policy payment_allocations_select on public.payment_allocations for select to authenticated
  using (store_id in (select private.stores_with_permission('customers.view')));

-- caja
create policy cash_registers_select on public.cash_registers for select to authenticated
  using (store_id in (select private.member_store_ids()));
create policy cash_registers_insert on public.cash_registers for insert to authenticated
  with check (store_id in (select private.stores_with_permission('cash.manage')));
create policy cash_registers_update on public.cash_registers for update to authenticated
  using (store_id in (select private.stores_with_permission('cash.manage')))
  with check (store_id in (select private.stores_with_permission('cash.manage')));
create policy cash_sessions_select on public.cash_sessions for select to authenticated
  using (store_id in (select private.stores_with_permission('cash.manage'))
         or id in (select private.my_cash_session_ids()));
create policy cash_movements_select on public.cash_movements for select to authenticated
  using (store_id in (select private.stores_with_permission('cash.manage'))
         or session_id in (select private.my_cash_session_ids()));

-- ventas: todas con sales.view_all; las propias con sales.create
create policy sales_select on public.sales for select to authenticated
  using (store_id in (select private.stores_with_permission('sales.view_all'))
         or (created_by = (select auth.uid()) and store_id in (select private.stores_with_permission('sales.create'))));
create policy sale_items_select on public.sale_items for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id));
create policy sale_payments_select on public.sale_payments for select to authenticated
  using (exists (select 1 from public.sales s where s.id = sale_id));

-- compras
create policy purchases_select on public.purchases for select to authenticated
  using (store_id in (select private.stores_with_permission('purchases.view')));
create policy purchase_items_select on public.purchase_items for select to authenticated
  using (store_id in (select private.stores_with_permission('purchases.view')));

-- Vista de existencias (respeta RLS del usuario que consulta) ---------------
create view public.v_product_stock with (security_invoker = true) as
select p.id as product_id, p.store_id, p.sku, p.name, p.category_id, p.active,
       p.track_inventory, p.min_stock,
       coalesce(b.quantity, 0) as quantity,
       u.id as base_unit_id, u.name as base_unit_name, u.symbol as base_unit_symbol,
       (p.track_inventory and coalesce(b.quantity, 0) <= p.min_stock) as is_low
from public.products p
join public.units u on u.id = p.base_unit_id
left join public.inventory_balances b on b.product_id = p.id;
revoke all on public.v_product_stock from anon, authenticated;
grant select on public.v_product_stock to authenticated;
