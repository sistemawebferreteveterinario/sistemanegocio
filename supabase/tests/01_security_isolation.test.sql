-- =====================================================================
-- Fase 1 · Seguridad: permisos por rol, aislamiento entre tiendas,
-- privilegios de anon, inmutabilidad y protecciones de administración.
-- =====================================================================
select set_config('tests.file', '01_security_isolation', false);

-- Fixtures (como postgres) ----------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('a0000000-0000-0000-0000-00000000000a', 'admin.a@test.local', '{"full_name":"Admin A"}'),
  ('a0000000-0000-0000-0000-00000000000b', 'vendedor.a@test.local', '{"full_name":"Vendedor A"}'),
  ('b0000000-0000-0000-0000-00000000000a', 'admin.b@test.local', '{"full_name":"Admin B"}'),
  ('c0000000-0000-0000-0000-00000000000c', 'intruso@test.local', '{}');

select public.provision_store('Tienda A', 'a0000000-0000-0000-0000-00000000000a', 'Admin A') as store_a \gset
select public.provision_store('Tienda B', 'b0000000-0000-0000-0000-00000000000a', 'Admin B') as store_b \gset
select id as seller_role_a from public.roles where store_id = :'store_a' and code = 'seller' \gset
select id as admin_role_a from public.roles where store_id = :'store_a' and code = 'admin' \gset
select id as cat_b from public.categories where store_id = :'store_b' limit 1 \gset
select public.svc_add_store_member(:'store_a', 'a0000000-0000-0000-0000-00000000000b', :'seller_role_a',
                                   'a0000000-0000-0000-0000-00000000000a') as seller_member_a \gset
select id as admin_member_a from public.store_members where store_id = :'store_a' and user_id = 'a0000000-0000-0000-0000-00000000000a' \gset

select tests.ok(public.svc_user_has_permission('a0000000-0000-0000-0000-00000000000a', :'store_a', 'users.manage'), 'svc: admin A tiene users.manage');
select tests.throws(format($$select public.svc_add_store_member(%L, 'c0000000-0000-0000-0000-00000000000c', %L, 'a0000000-0000-0000-0000-00000000000b')$$,
                           :'store_a', :'seller_role_a'), '42501', 'svc: un vendedor no puede agregar miembros');
select tests.eq((select count(*) from public.profiles), 4::bigint, 'perfil creado automáticamente para cada usuario de Auth');

-- Privilegios de anon ---------------------------------------------------
set role anon;
select tests.login(null);
select tests.throws('select * from public.stores', '42501', 'anon: sin acceso a stores');
select tests.throws('select * from public.products', '42501', 'anon: sin acceso a products');
select tests.throws('select public.get_my_context()', '42501', 'anon: no puede ejecutar get_my_context');
reset role;

-- Service-only functions no ejecutables por authenticated ----------------
set role authenticated;
select tests.login('a0000000-0000-0000-0000-00000000000a');
select tests.throws($$select public.provision_store('X', 'a0000000-0000-0000-0000-00000000000a')$$, '42501', 'authenticated: no puede aprovisionar tiendas');
select tests.throws($$select public.svc_find_user_by_email('admin.b@test.local')$$, '42501', 'authenticated: no puede buscar usuarios de Auth');

-- Contexto del administrador A --------------------------------------------
select tests.eq(jsonb_array_length(public.get_my_context()->'stores'), 1, 'admin A: una sola tienda en su contexto');
select tests.eq(public.get_my_context()->'stores'->0->>'role_code', 'admin', 'admin A: rol admin');
select tests.eq(jsonb_array_length(public.get_my_context()->'stores'->0->'permissions'),
                (select count(*)::int from public.permissions), 'admin A: todos los permisos');

-- Aislamiento -------------------------------------------------------------
select tests.eq((select count(*) from public.stores), 1::bigint, 'admin A: solo ve su tienda');
select tests.eq((select count(*) from public.categories where store_id = :'store_b'), 0::bigint, 'admin A: no ve categorías de B');
select tests.eq((select count(*) from public.units where store_id = :'store_b'), 0::bigint, 'admin A: no ve unidades de B');
select tests.eq((select count(*) from public.roles where store_id = :'store_b'), 0::bigint, 'admin A: no ve roles de B');
select tests.eq((select count(*) from public.profiles where id = 'b0000000-0000-0000-0000-00000000000a'), 0::bigint, 'admin A: no ve perfiles de B');
select tests.ok((select count(*) from public.categories) = 7, 'admin A: ve sus 7 categorías iniciales');
select tests.throws(format($$insert into public.categories (store_id, name) values (%L, 'Intrusa')$$, :'store_b'), '42501', 'admin A: no puede insertar en tienda B');
select tests.throws(format($$insert into public.categories (store_id, parent_id, name) values (%L, %L, 'Sub cruzada')$$, :'store_a', :'cat_b'), '23503', 'admin A: FK compuesta impide referenciar categoría de B');
select tests.lives(format($$insert into public.categories (store_id, name) values (%L, 'Mascotas exóticas')$$, :'store_a'), 'admin A: crea categoría en su tienda');
select tests.throws(format($$update public.categories set store_id = %L where name = 'Mascotas exóticas'$$, :'store_b'), null, 'admin A: no puede mover un registro a otra tienda');
select tests.eq((select count(*) from public.audit_logs where entity = 'categories' and action = 'insert' and details->>'name' = 'Mascotas exóticas' and user_id = 'a0000000-0000-0000-0000-00000000000a'), 1::bigint, 'auditoría registra la nueva categoría');
update public.business_settings set max_discount_percent = 15 where store_id = :'store_a';
select tests.eq((select max_discount_percent from public.business_settings where store_id = :'store_a'), 15.00::numeric(5,2), 'admin A: actualiza configuración');

-- Protecciones de administración -----------------------------------------
select tests.throws(format($$select public.update_store_member(%L, %L, true)$$, :'admin_member_a', :'seller_role_a'), '42501', 'admin A: no puede cambiar su propio rol');
select tests.throws(format($$select public.save_role(%L, %L, 'admin', 'Admin', null, array['sales.create'])$$, :'store_a', :'admin_role_a'), '42501', 'rol Administrador no editable');
select tests.lives(format($$select public.save_role(%L, null, 'cajero', 'Cajero', 'Solo caja', array['sales.create','cash.operate'])$$, :'store_a'), 'admin A: crea rol personalizado');
select tests.throws(format($$select public.save_role(%L, null, 'malo', 'Malo', null, array['hackear.todo'])$$, :'store_a'), '23503', 'save_role rechaza permisos inexistentes');
select tests.throws(format($$select public.save_role(%L, null, 'otro', 'Otro', null, array['sales.create'])$$, :'store_b'), '42501', 'admin A: no puede crear roles en B');

-- Transaccionales: sin escritura directa ----------------------------------
select tests.throws(format($$insert into public.inventory_movements (store_id, product_id, movement_type, quantity) values (%L, gen_random_uuid(), 'initial', 1)$$, :'store_a'), '42501', 'authenticated: no inserta en kardex directamente');
select tests.throws(format($$insert into public.sales (store_id) values (%L)$$, :'store_a'), '42501', 'authenticated: no inserta ventas directamente');
select tests.throws($$update public.customer_accounts set balance = 0$$, '42501', 'authenticated: no modifica saldos de clientes');
select tests.throws($$delete from public.categories$$, '42501', 'authenticated: no puede borrar registros');
select tests.throws($$insert into public.audit_logs (action, entity) values ('x','y')$$, '42501', 'authenticated: no escribe auditoría');

-- Panel
select tests.ok((public.dashboard_summary(:'store_a')->>'financials_visible')::boolean, 'admin A: panel con cifras financieras');
select tests.throws(format($$select public.dashboard_summary(%L)$$, :'store_b'), '42501', 'admin A: no consulta el panel de B');

-- Vendedor A -------------------------------------------------------------
select tests.login('a0000000-0000-0000-0000-00000000000b');
select tests.eq(public.get_my_context()->'stores'->0->>'role_code', 'seller', 'vendedor A: rol seller');
select tests.ok(not (public.get_my_context()->'stores'->0->'permissions') ? 'users.manage', 'vendedor A: sin users.manage');
select tests.eq((select count(*) from public.audit_logs), 0::bigint, 'vendedor A: no ve auditoría');
select tests.eq((select count(*) from public.store_members), 1::bigint, 'vendedor A: solo ve su propia membresía');
select tests.eq((select count(*) from public.product_costs), 0::bigint, 'vendedor A: no ve costos');
select tests.throws(format($$insert into public.categories (store_id, name) values (%L, 'No permitida')$$, :'store_a'), '42501', 'vendedor A: no crea categorías');
update public.business_settings set max_discount_percent = 99 where store_id = :'store_a';
select tests.throws(format($$select public.update_store_member(%L, %L, false)$$, :'admin_member_a', :'admin_role_a'), '42501', 'vendedor A: no gestiona usuarios');
select tests.ok(not (public.dashboard_summary(:'store_a')->>'financials_visible')::boolean, 'vendedor A: panel sin cifras financieras');
select tests.ok(public.dashboard_summary(:'store_a')->'sales_month_total' = 'null'::jsonb, 'vendedor A: ventas del mes ocultas');
select tests.throws($$update public.profiles set full_name = 'Vendedor Uno' where id = auth.uid()$$, '42501', 'vendedor A: no edita su perfil directamente');
select tests.throws($$update public.profiles set email = 'x@y.z' where id = auth.uid()$$, '42501', 'vendedor A: no cambia su email en perfiles');
reset role;
select tests.eq((select max_discount_percent from public.business_settings where store_id = :'store_a'), 15.00::numeric(5,2), 'el vendedor no pudo cambiar la configuración');

-- Límite de crédito: requiere credit.manage aun con customers.manage
set role authenticated;
select tests.login('a0000000-0000-0000-0000-00000000000a');
select public.save_role(:'store_a', :'seller_role_a', 'seller', 'Vendedor', null,
  array['dashboard.view','products.view','customers.view','customers.manage','sales.create','credit.sell','payments.create','cash.operate']);
select tests.lives(format($$insert into public.customers (store_id, full_name, credit_limit) values (%L, 'Cliente Uno', 2000)$$, :'store_a'), 'admin A: crea cliente con límite');
select tests.login('a0000000-0000-0000-0000-00000000000b');
select tests.lives($$update public.customers set phone = '8888-0000' where full_name = 'Cliente Uno'$$, 'vendedor con customers.manage: edita teléfono');
select tests.throws($$update public.customers set credit_limit = 99999 where full_name = 'Cliente Uno'$$, '42501', 'vendedor sin credit.manage: no cambia límite de crédito');
select tests.throws(format($$insert into public.customers (store_id, full_name, credit_limit) values (%L, 'Cliente Dos', 500)$$, :'store_a'), '42501', 'vendedor sin credit.manage: no asigna límite al crear');

-- Último administrador ----------------------------------------------------
reset role;
insert into auth.users (id, email) values ('a0000000-0000-0000-0000-0000000000ad', 'admin2.a@test.local');
select public.svc_add_store_member(:'store_a', 'a0000000-0000-0000-0000-0000000000ad', :'admin_role_a', 'a0000000-0000-0000-0000-00000000000a') as admin2_member \gset
set role authenticated;
select tests.login('a0000000-0000-0000-0000-0000000000ad');
select tests.lives(format($$select public.update_store_member(%L, %L, false)$$, :'admin_member_a', :'admin_role_a'), 'admin2: puede desactivar a otro admin si queda uno');
select tests.login('a0000000-0000-0000-0000-00000000000a');
select tests.eq(jsonb_array_length(public.get_my_context()->'stores'), 0, 'admin A desactivado: pierde acceso a la tienda');
select tests.eq((select count(*) from public.categories), 0::bigint, 'admin A desactivado: no ve datos');
reset role;
-- Reactivar via admin2 y verificar guardia de último admin
set role authenticated;
select tests.login('a0000000-0000-0000-0000-0000000000ad');
select public.update_store_member(:'admin_member_a', :'admin_role_a', true);
select tests.login('a0000000-0000-0000-0000-00000000000a');
select tests.lives(format($$select public.update_store_member(%L, %L, false)$$, :'admin2_member', :'admin_role_a'), 'admin A: desactiva a admin2');
reset role;
select tests.eq(private.active_admin_count(:'store_a'), 1, 'queda exactamente un admin activo');

-- Usuario sin tienda -------------------------------------------------------
set role authenticated;
select tests.login('c0000000-0000-0000-0000-00000000000c');
select tests.eq(jsonb_array_length(public.get_my_context()->'stores'), 0, 'intruso: sin tiendas');
select tests.eq((select count(*) from public.stores), 0::bigint, 'intruso: no ve tiendas');
select tests.eq((select count(*) from public.customers), 0::bigint, 'intruso: no ve clientes');
select tests.eq((select count(*) from public.profiles), 1::bigint, 'intruso: solo ve su propio perfil');
reset role;

-- Storage ----------------------------------------------------------------
set role authenticated;
select tests.login('a0000000-0000-0000-0000-00000000000a');
select tests.lives(format($$insert into storage.objects (bucket_id, name) values ('store-assets', %L)$$, :'store_a' || '/logo.png'), 'storage: admin sube logo a su tienda');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('store-assets', %L)$$, :'store_b' || '/logo.png'), '42501', 'storage: admin A no sube a carpeta de B');
select tests.throws($$insert into storage.objects (bucket_id, name) values ('store-assets', 'sin-tienda/logo.png')$$, '42501', 'storage: ruta sin store_id rechazada');
select tests.login('a0000000-0000-0000-0000-00000000000b');
select tests.throws(format($$insert into storage.objects (bucket_id, name) values ('store-assets', %L)$$, :'store_a' || '/x.png'), '42501', 'storage: vendedor no sube logo');
select tests.eq((select count(*) from storage.objects where bucket_id = 'store-assets'), 1::bigint, 'storage: vendedor puede ver el logo de su tienda');
select tests.login('b0000000-0000-0000-0000-00000000000a');
select tests.eq((select count(*) from storage.objects where bucket_id = 'store-assets'), 0::bigint, 'storage: admin B no ve archivos de A');
reset role;
