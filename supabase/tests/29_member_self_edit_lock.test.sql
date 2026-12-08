-- =====================================================================
-- Solo el administrador cambia códigos, nombres y teléfonos
-- =====================================================================
select set_config('tests.file', '29_member_self_edit_lock', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('f9000000-0000-0000-0000-00000000000a', 'dueno.lock@test.local', '{"full_name":"Dueño Lock"}'),
  ('f9000000-0000-0000-0000-00000000000b', 'perfil-b@lock.invalid', '{"full_name":"Caja Uno"}'),
  ('f9000000-0000-0000-0000-00000000000c', 'perfil-c@lock.invalid', '{"full_name":"Admin Dos"}'),
  ('f9100000-0000-0000-0000-00000000000a', 'ajeno.lock@test.local', '{"full_name":"Ajeno"}');
select public.provision_store('Tienda Lock', 'f9000000-0000-0000-0000-00000000000a', 'Dueño Lock') as st \gset
select public.provision_store('Tienda Ajena Lock', 'f9100000-0000-0000-0000-00000000000a', 'Ajeno') as st2 \gset
select id as owner_m from public.store_members where store_id = :'st' and user_id = 'f9000000-0000-0000-0000-00000000000a' \gset
select public.svc_create_pin_member(:'st', 'f9000000-0000-0000-0000-00000000000b', 'f9000000-0000-0000-0000-00000000000a',
  'Caja Uno', '2580', false, array['dashboard.view','sales.create']) as caja \gset
select public.svc_create_pin_member(:'st', 'f9000000-0000-0000-0000-00000000000c', 'f9000000-0000-0000-0000-00000000000a',
  'Admin Dos', '7391', true, null) as adm2 \gset

set role authenticated;

-- La cajera no cambia nada de sí misma
select tests.login('f9000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.set_member_pin(%L, %L, '8642')$q$, :'st', :'caja'), '42501', 'cajera: no cambia su código');
select tests.throws(format($q$select public.save_member_profile(%L, %L, 'Otro Nombre', '8888-0000')$q$, :'st', :'caja'), '42501', 'cajera: no cambia su nombre ni teléfono');
select tests.throws($$update public.profiles set full_name = 'Otro Nombre' where id = auth.uid()$$, '42501', 'cajera: no edita su perfil directamente');
select tests.throws($$update public.profiles set phone = '8888-0000' where id = auth.uid()$$, '42501', 'cajera: no edita su teléfono directamente');

-- El administrador principal cambia todo de la cajera y lo suyo
select tests.login('f9000000-0000-0000-0000-00000000000a');
select tests.lives(format($q$select public.set_member_pin(%L, %L, '8642')$q$, :'st', :'caja'), 'principal: cambia el código de la cajera');
select tests.lives(format($q$select public.save_member_profile(%L, %L, 'Caja Principal', '+505 8888-0000')$q$, :'st', :'caja'), 'principal: cambia nombre y teléfono de la cajera');
select tests.eq((select full_name || '|' || phone from public.profiles where id = 'f9000000-0000-0000-0000-00000000000b'), 'Caja Principal|+505 8888-0000', 'datos guardados');
select tests.eq((select jsonb_path_query_first(public.list_store_users(:'st'), '$[*] ? (@.full_name == "Caja Principal").phone') #>> '{}'), '+505 8888-0000', 'la lista de usuarios trae el teléfono');
select tests.lives(format($q$select public.save_member_profile(%L, %L, 'Caja Principal', '')$q$, :'st', :'caja'), 'teléfono vacío permitido');
select tests.eq((select phone from public.profiles where id = 'f9000000-0000-0000-0000-00000000000b'), null::text, 'teléfono borrado');
select tests.throws(format($q$select public.save_member_profile(%L, %L, 'Caja', 'llame<script>')$q$, :'st', :'caja'), '23514', 'teléfono con letras rechazado');
select tests.throws(format($q$select public.save_member_profile(%L, %L, ' ', null)$q$, :'st', :'caja'), '23514', 'nombre vacío rechazado');
select tests.lives(format($q$select public.save_member_profile(%L, %L, 'Dueño Nuevo', '2222-3333')$q$, :'st', :'owner_m'), 'principal: cambia sus propios datos');
select tests.lives(format($q$select public.set_member_pin(%L, %L, '5927')$q$, :'st', :'owner_m'), 'principal: cambia su propio código');
select tests.ok(exists (select 1 from public.audit_logs where store_id = :'st' and action = 'member.profile'), 'cambio de datos queda en la bitácora');

-- Otro administrador: gestiona a la cajera y a sí mismo, pero no al principal
select tests.login('f9000000-0000-0000-0000-00000000000c');
select tests.lives(format($q$select public.set_member_pin(%L, %L, '4826')$q$, :'st', :'caja'), 'admin dos: cambia código de la cajera');
select tests.lives(format($q$select public.set_member_pin(%L, %L, '1593')$q$, :'st', :'adm2'), 'admin dos: cambia su propio código');
select tests.throws(format($q$select public.set_member_pin(%L, %L, '1593')$q$, :'st', :'owner_m'), '42501', 'admin dos: no cambia el código del principal');
select tests.throws(format($q$select public.save_member_profile(%L, %L, 'Hackeado', null)$q$, :'st', :'owner_m'), '42501', 'admin dos: no cambia datos del principal');

-- Desde otra tienda no se toca a nadie
select tests.login('f9100000-0000-0000-0000-00000000000a');
select tests.throws(format($q$select public.save_member_profile(%L, %L, 'X Y', null)$q$, :'st2', :'caja'), 'P0002', 'otra tienda: usuario no encontrado');
select tests.throws(format($q$select public.save_member_profile(%L, %L, 'X Y', null)$q$, :'st', :'caja'), '42501', 'otra tienda: sin permiso en esta tienda');

reset role;
