-- =====================================================================
-- Programa de escritorio sin internet (Fase 2): serie y caja por equipo,
-- y descarga de los datos necesarios para trabajar sin conexión.
-- =====================================================================
select set_config('tests.file', '16_offline_devices', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a1600000-0000-0000-0000-00000000000a', 'dueno.offline@test.local', '{"full_name":"Dueño Offline"}'),
  ('a1600000-0000-0000-0000-00000000000b', 'perfil-ob@pin.invalid', '{"full_name":"Cajera Offline"}'),
  ('a2600000-0000-0000-0000-00000000000a', 'otra.offline@test.local', '{"full_name":"Otra Offline"}');
select public.provision_store('Tienda Offline', 'a1600000-0000-0000-0000-00000000000a', 'Dueño Offline') as st \gset
select public.provision_store('Tienda Ajena Off', 'a2600000-0000-0000-0000-00000000000a', 'Otra Offline') as st2 \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select id as reg2 from public.cash_registers where store_id = :'st2' limit 1 \gset
select public.svc_create_pin_member(:'st', 'a1600000-0000-0000-0000-00000000000b', 'a1600000-0000-0000-0000-00000000000a',
  'Cajera Offline', '2580', false, array['sales.create','cash.operate']) as cajera \gset

-- Tokens de 43 caracteres (como los genera el servidor)
select 'TokenEquipoUno_abcdefghijklmnopqrstuvwxyz01' as tok1, 'TokenEquipoDos_abcdefghijklmnopqrstuvwxyz01' as tok2 \gset
select public.svc_register_device('a1600000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok1', 'sha256'), 'hex'), 'Caja 1') ->> 'device_id' as dev1 \gset
select public.svc_register_device('a1600000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok2', 'sha256'), 'hex'), 'Caja 2') ->> 'device_id' as dev2 \gset

set role authenticated;
select tests.login('a1600000-0000-0000-0000-00000000000a');
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Offline', 3000) returning id as cust \gset
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado', 'base_unit_id', :'lb', 'base_price', 18), '[]', 100, 12) as prod \gset
select public.create_product(:'st', jsonb_build_object('name', 'Producto inactivo', 'base_unit_id', :'lb', 'base_price', 5), '[]', 0, 0) as prod_off \gset
update public.products set active = false where id = :'prod_off';

-- Configurar equipos ---------------------------------------------------------
select tests.lives(format($q$select public.configure_pos_device(%L, %L, 'Caja 1', %L, 'f1')$q$, :'st', :'dev1', :'reg'), 'asignar caja y serie F1');
select tests.eq((select invoice_series from public.pos_devices where id = :'dev1'), 'F1', 'la serie se guarda en mayúsculas');
select tests.throws(format($q$select public.configure_pos_device(%L, %L, 'Caja 2', null, 'F1')$q$, :'st', :'dev2'), '23505', 'dos equipos no comparten serie');
select tests.throws(format($q$select public.configure_pos_device(%L, %L, 'Caja 2', null, 'F')$q$, :'st', :'dev2'), '23514', 'la serie de las ventas en línea no se reutiliza');
select tests.throws(format($q$select public.configure_pos_device(%L, %L, 'Caja 2', null, '1X')$q$, :'st', :'dev2'), '23514', 'la serie debe empezar con letra');
select tests.throws(format($q$select public.configure_pos_device(%L, %L, 'Caja 2', %L, 'F2')$q$, :'st', :'dev2', :'reg2'), '23514', 'no se asigna una caja de otra tienda');
select tests.lives(format($q$select public.configure_pos_device(%L, %L, 'Caja 2', null, 'F2')$q$, :'st', :'dev2'), 'segundo equipo con serie F2');
select tests.ok(exists (select 1 from public.audit_logs where action = 'device.configure' and entity_id = :'dev1'), 'la configuración queda en la auditoría');

-- Solo quien gestiona usuarios configura equipos
select tests.login('a1600000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.configure_pos_device(%L, %L, 'X', null, 'F9')$q$, :'st', :'dev1'), '42501', 'la cajera no configura equipos');

-- Descarga de datos ------------------------------------------------------------
select public.device_snapshot(:'st', :'tok1') as snap \gset
select tests.eq((:'snap'::jsonb)#>>'{device,invoice_series}', 'F1', 'la descarga trae la serie del equipo');
select tests.eq((:'snap'::jsonb)#>>'{device,register_id}', :'reg', 'y su caja asignada');
select tests.eq(((:'snap'::jsonb)#>>'{device,last_number}')::int, 0, 'serie nueva: último número 0');
select tests.eq(jsonb_array_length((:'snap'::jsonb)->'products'), 1, 'solo productos activos');
select tests.eq(((:'snap'::jsonb)#>>'{products,0,quantity}')::numeric, 100::numeric, 'con su existencia');
select tests.eq(((:'snap'::jsonb)#>>'{presentations,0,price}')::numeric, 18::numeric, 'y su precio');
select tests.ok(not ((:'snap'::jsonb)::text like '%avg_cost%' or (:'snap'::jsonb)::text like '%unit_cost%'), 'la descarga no incluye costos');
select tests.ok(not ((:'snap'::jsonb)::text like '%pin_hash%' or (:'snap'::jsonb)::text like '%$2a$%' or (:'snap'::jsonb)::text like '%$2b$%'), 'ni códigos cifrados');
select tests.eq(jsonb_array_length((:'snap'::jsonb)->'members'), 2, 'trae los usuarios activos');
select tests.ok((:'snap'::jsonb)->'members' @> jsonb_build_array(jsonb_build_object('full_name', 'Cajera Offline', 'permissions', jsonb_build_array('cash.operate', 'sales.create'))),
  'con sus permisos');
select tests.eq(jsonb_array_length((:'snap'::jsonb)->'customers'), 1, 'trae los clientes');
select tests.ok(((:'snap'::jsonb)->'store'->>'timezone') is not null and ((:'snap'::jsonb)->'settings') ? 'max_discount_percent', 'trae tienda y configuración');

-- Candados de la descarga
select tests.throws(format($q$select public.device_snapshot(%L, 'TokenFalso_abcdefghijklmnopqrstuvwxyz0123456')$q$, :'st'), 'DEVICE', 'token desconocido: no descarga');
select tests.throws(format($q$select public.device_snapshot(%L, 'corto')$q$, :'st'), 'DEVICE', 'token con formato inválido');
select tests.throws(format($q$select public.device_snapshot(%L, %L)$q$, :'st2', :'tok1'), '42501', 'un equipo no descarga datos de otra tienda');
select tests.login('a2600000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.device_snapshot(%L, %L)$q$, :'st', :'tok1'), '42501', 'alguien de otra tienda no descarga aunque tenga el token');

-- Número siguiente de la serie y serie con facturas
select tests.login('a1600000-0000-0000-0000-00000000000a');
reset role;
select tests.eq(private.series_last_number(:'st', 'F1'), 0::bigint, 'sin facturas F1 todavía');
set role authenticated;
select tests.login('a1600000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg', 100) \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', (select id from public.product_units where product_id = :'prod' and is_base), 'quantity', 1)),
  jsonb_build_array(jsonb_build_object('method', 'cash', 'amount', 18))) ->> 'sale_id' as s1 \gset
reset role;
-- Simula una factura F1 ya emitida (la sincronización de la fase 3 las creará).
set session_replication_role = replica;
update public.sales set invoice_code = 'F1-000041' where id = :'s1';
set session_replication_role = origin;
select tests.eq(private.series_last_number(:'st', 'F1'), 41::bigint, 'último número de la serie F1');
select tests.eq(private.series_last_number(:'st', 'F2'), 0::bigint, 'otra serie no se mezcla');
set role authenticated;
select tests.login('a1600000-0000-0000-0000-00000000000a');
select tests.eq((public.device_snapshot(:'st', :'tok1')#>>'{device,last_number}')::int, 41, 'la descarga trae el último número para continuar');
select tests.throws(format($q$select public.configure_pos_device(%L, %L, 'Caja 1', %L, 'F7')$q$, :'st', :'dev1', :'reg'), 'P0001', 'una serie con facturas no se cambia');
select tests.lives(format($q$select public.configure_pos_device(%L, %L, 'Caja uno', %L, 'F1')$q$, :'st', :'dev1', :'reg'), 'pero sí el nombre');

-- Equipo retirado: ya no descarga
select tests.lives(format($q$select public.revoke_pos_device(%L, %L)$q$, :'st', :'dev2'), 'retirar el equipo 2');
select tests.throws(format($q$select public.device_snapshot(%L, %L)$q$, :'st', :'tok2'), 'DEVICE', 'equipo retirado: no descarga');
reset role;
