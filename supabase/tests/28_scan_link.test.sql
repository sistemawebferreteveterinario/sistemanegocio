-- Canal del lector por teléfono: solo usuarios activos del mismo negocio y con
-- un nombre de canal válido.
select set_config('tests.file', '28_scan_link', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a2810000-0000-0000-0000-00000000000a', 'dueno.lector@test.local', '{"full_name":"Dueño Lector"}'),
  ('a2810000-0000-0000-0000-00000000000b', 'otro.lector@test.local', '{"full_name":"Otro Negocio"}');
select public.provision_store('Tienda Lector', 'a2810000-0000-0000-0000-00000000000a', 'Dueño Lector') as st \gset
select public.provision_store('Tienda Ajena', 'a2810000-0000-0000-0000-00000000000b', 'Otro Negocio') as st2 \gset

set role authenticated;
select tests.login('a2810000-0000-0000-0000-00000000000a');
select tests.eq(private.scan_link_allowed('scan:' || :'st' || ':K7P2QX'), true, 'miembro: puede usar el canal de su negocio');
select tests.eq(private.scan_link_allowed('scan:' || :'st2' || ':K7P2QX'), false, 'no puede usar el canal de otro negocio');
select tests.eq(private.scan_link_allowed('scan:' || :'st' || ':k7p2qx'), false, 'código con formato inválido');
select tests.eq(private.scan_link_allowed('scan:' || :'st' || ':ABC'), false, 'código corto');
select tests.eq(private.scan_link_allowed('otra-cosa'), false, 'otros canales cerrados');
select tests.eq(private.scan_link_allowed(null), false, 'sin canal');
select tests.eq(private.scan_link_allowed('scan:no-es-uuid:K7P2QX'), false, 'negocio inválido no da error');
reset role;

-- Usuario desactivado: pierde el acceso.
update public.store_members set active = false where user_id = 'a2810000-0000-0000-0000-00000000000a';
set role authenticated;
select tests.login('a2810000-0000-0000-0000-00000000000a');
select tests.eq(private.scan_link_allowed('scan:' || :'st' || ':K7P2QX'), false, 'usuario desactivado: sin acceso');
reset role;
update public.store_members set active = true where user_id = 'a2810000-0000-0000-0000-00000000000a';

-- Anónimo: no puede ejecutar la verificación.
set role anon;
select tests.throws(format('select private.scan_link_allowed(%L)', 'scan:' || :'st' || ':K7P2QX'), '42501', 'anónimo: sin permiso');
reset role;
