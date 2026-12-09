-- =====================================================================
-- Reinicio de datos de una tienda (operación única, no es migración).
-- Reemplace __STORE__ por el id de la tienda y __BK__ por el nombre del
-- esquema de respaldo (p. ej. backup_reset_20261209) y __LOAD__ por el
-- momento en que terminó la carga inicial (lo creado después se borra).
--
-- Conserva: usuarios y contraseñas, miembros, roles y permisos, tienda,
--   configuración, cajas, equipos, categorías, unidades, empleados con
--   usuario, y los productos tal como se cargaron (existencia, costo,
--   precio y código de barras de la carga inicial).
-- Borra: ventas, abonos, créditos, clientes, caja, banco, compras,
--   ajustes de inventario, operaciones sin internet, asistencia, pagos y
--   cargos de empleados, productos creados después de la carga y la
--   bitácora (queda una nota del reinicio). La numeración vuelve a 1.
-- Todo en un solo bloque: si algo falla, no cambia nada. Antes copia
-- todas las tablas de public al esquema de respaldo (sin acceso de la API).
-- =====================================================================
do $RESET$
declare
  v_store constant uuid := '__STORE__';
  v_bk constant text := '__BK__';
  v_load constant timestamptz := '__LOAD__';
  t text;
  v_tables text[] := array['sales','sale_items','sale_payments','cash_sessions','cash_movements','cash_open_permits',
    'customer_payments','payment_allocations','receivables','customer_account_movements','customer_accounts','customers',
    'bank_movements','purchases','purchase_items','offline_ops','employee_attendance','employee_payments','employee_charges',
    'employees','inventory_movements','inventory_balances','product_costs','product_prices','product_units','products',
    'audit_logs','store_counters','suppliers','bank_accounts'];
  v_counts jsonb := '{}';
  n bigint;
begin
  if not exists (select 1 from public.stores where id = v_store) then raise exception 'Tienda no encontrada'; end if;

  -- 1) Respaldo completo de public.
  execute format('create schema %I', v_bk);
  execute format('revoke all on schema %I from public, anon, authenticated', v_bk);
  for t in select c.relname from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('create table %I.%I as table public.%I', v_bk, t, t);
  end loop;

  if not exists (select 1 from public.products where store_id = v_store and created_at <= v_load) then raise exception 'No hay productos de la carga'; end if;

  -- Solo triggers de usuario (candados de documentos); las llaves foráneas siguen activas.
  foreach t in array v_tables loop execute format('alter table public.%I disable trigger user', t); end loop;

  -- 2) Documentos y movimientos.
  delete from public.payment_allocations where store_id = v_store;
  delete from public.customer_account_movements where store_id = v_store;
  delete from public.cash_movements where store_id = v_store;
  delete from public.bank_movements where store_id = v_store;
  delete from public.employee_charges where store_id = v_store;
  delete from public.employee_attendance where store_id = v_store;
  delete from public.employee_payments where store_id = v_store;
  delete from public.offline_ops where store_id = v_store;
  update public.customer_payments set replaces_payment_id = null where store_id = v_store;
  delete from public.customer_payments where store_id = v_store;
  delete from public.receivables where store_id = v_store;
  delete from public.sale_payments where store_id = v_store;
  delete from public.sale_items where store_id = v_store;
  delete from public.sales where store_id = v_store;
  delete from public.purchase_items where store_id = v_store;
  delete from public.purchases where store_id = v_store;
  delete from public.cash_open_permits where store_id = v_store;
  delete from public.cash_sessions where store_id = v_store;
  delete from public.customer_accounts where store_id = v_store;
  delete from public.customers where store_id = v_store;
  delete from public.employees where store_id = v_store and user_id is null;

  -- 3) Inventario: solo la carga inicial.
  delete from public.inventory_movements where store_id = v_store and movement_type <> 'initial';
  -- Productos creados después de la carga.
  delete from public.inventory_movements m using public.products p where p.id = m.product_id and p.store_id = v_store and p.created_at > v_load;
  delete from public.inventory_balances b using public.products p where p.id = b.product_id and p.store_id = v_store and p.created_at > v_load;
  delete from public.product_costs c using public.products p where p.id = c.product_id and p.store_id = v_store and p.created_at > v_load;
  delete from public.product_prices pp using public.product_units u, public.products p
   where u.id = pp.product_unit_id and p.id = u.product_id and p.store_id = v_store and p.created_at > v_load;
  delete from public.product_units u using public.products p where p.id = u.product_id and p.store_id = v_store and p.created_at > v_load;
  delete from public.products where store_id = v_store and created_at > v_load;
  -- Existencia = la de la carga.
  update public.inventory_balances b set quantity = m.balance_after, updated_at = now()
    from public.inventory_movements m where m.product_id = b.product_id and m.movement_type = 'initial' and b.store_id = v_store;
  delete from public.inventory_balances b where b.store_id = v_store
    and not exists (select 1 from public.inventory_movements m where m.product_id = b.product_id);
  -- Costo = el de la carga.
  update public.product_costs c set avg_cost = m.avg_cost_after, last_cost = m.unit_cost, updated_at = now()
    from public.inventory_movements m where m.product_id = c.product_id and m.movement_type = 'initial' and c.store_id = v_store;
  -- Productos y presentaciones = la foto de su alta en la bitácora.
  update public.products p set barcode = s.d->>'barcode', name = s.d->>'name', description = s.d->>'description',
      category_id = (s.d->>'category_id')::uuid, supplier_id = (s.d->>'supplier_id')::uuid, image_path = s.d->>'image_path',
      min_stock = (s.d->>'min_stock')::numeric, track_inventory = (s.d->>'track_inventory')::boolean, active = (s.d->>'active')::boolean,
      updated_at = now()
    from (select distinct on (entity_id) entity_id::uuid id, details d from public.audit_logs
           where store_id = v_store and entity = 'products' and action = 'insert' order by entity_id, created_at) s
   where s.id = p.id and p.store_id = v_store
     and (to_jsonb(p) - 'updated_at' - 'updated_by') <> (s.d - 'updated_at' - 'updated_by');
  get diagnostics n = row_count; v_counts := v_counts || jsonb_build_object('productos_restaurados', n);
  update public.product_units u set barcode = s.d->>'barcode', name = s.d->>'name', price = (s.d->>'price')::numeric,
      factor = (s.d->>'factor')::numeric, allows_fraction = (s.d->>'allows_fraction')::boolean, active = (s.d->>'active')::boolean,
      updated_at = now()
    from (select distinct on (entity_id) entity_id::uuid id, details d from public.audit_logs
           where store_id = v_store and entity = 'product_units' and action = 'insert' order by entity_id, created_at) s
   where s.id = u.id and u.store_id = v_store
     and (to_jsonb(u) - 'updated_at' - 'updated_by') <> (s.d - 'updated_at' - 'updated_by');
  -- Historial de precios: solo el primero de cada presentación.
  delete from public.product_prices pp where pp.store_id = v_store and exists (
    select 1 from public.product_prices o where o.product_unit_id = pp.product_unit_id and (o.created_at, o.id) < (pp.created_at, pp.id));

  -- 4) Numeración.
  update public.store_counters set value = 0 where store_id = v_store and key in ('sale', 'payment', 'purchase');
  update public.store_counters set value = (select count(*) from public.products where store_id = v_store)
   where store_id = v_store and key = 'product_sku';

  -- 5) Bitácora: solo la nota del reinicio.
  delete from public.audit_logs where store_id = v_store;
  insert into public.audit_logs (store_id, action, entity, entity_id, reason, details)
  values (v_store, 'system.reset', 'stores', v_store::text, 'Reinicio del sistema: datos en 0 con el inventario de la carga inicial',
          v_counts || jsonb_build_object('respaldo', v_bk));

  set constraints all immediate;
  foreach t in array v_tables loop execute format('alter table public.%I enable trigger user', t); end loop;
end $RESET$;
