-- =====================================================================
-- Multiusuario con código de 4 dígitos: equipos autorizados, códigos,
-- bloqueos por intentos, permisos personales y desactivación.
-- =====================================================================
select set_config('tests.file', '15_pin_profiles', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('f1000000-0000-0000-0000-00000000000a', 'dueno.pin@test.local', '{"full_name":"Dueño Pin"}'),
  ('f1000000-0000-0000-0000-00000000000b', 'perfil-b@pin.invalid', '{"full_name":"Cajera Ana"}'),
  ('f1000000-0000-0000-0000-00000000000c', 'perfil-c@pin.invalid', '{"full_name":"Bodega Luis"}'),
  ('f2000000-0000-0000-0000-00000000000a', 'otra.pin@test.local', '{"full_name":"Otra Tienda"}');
select public.provision_store('Tienda Pin', 'f1000000-0000-0000-0000-00000000000a', 'Dueño Pin') as st \gset
select public.provision_store('Tienda Ajena', 'f2000000-0000-0000-0000-00000000000a', 'Otra Tienda') as st2 \gset
select id as owner_m from public.store_members where store_id = :'st' and user_id = 'f1000000-0000-0000-0000-00000000000a' \gset

select tests.ok((select is_owner from public.store_members where id = :'owner_m'), 'quien creó la tienda es el administrador principal');
select tests.eq((select session_idle_minutes from public.business_settings where store_id = :'st'), 15, 'bloqueo automático: 15 minutos');

-- Alta de usuarios con código (lo hace la función admin-users con service_role)
select public.svc_create_pin_member(:'st', 'f1000000-0000-0000-0000-00000000000b', 'f1000000-0000-0000-0000-00000000000a',
  'Cajera Ana', '2580', false, array['dashboard.view','sales.create','products.view','cash.operate']) as ana \gset
select tests.eq((select login_kind from public.store_members where id = :'ana'), 'pin', 'Ana entra solo con código');
select tests.ok(not (select is_owner from public.store_members where id = :'ana'), 'Ana no es la principal');
select tests.eq((select array_agg(rp.permission_code order by 1) from public.role_permissions rp join public.store_members m on m.role_id = rp.role_id where m.id = :'ana'),
  array['cash.operate','dashboard.view','products.view','sales.create'], 'Ana tiene exactamente los permisos marcados');
select tests.throws(format($q$select public.svc_create_pin_member(%L, 'f1000000-0000-0000-0000-00000000000c', 'f1000000-0000-0000-0000-00000000000b', 'Luis', '2580', false, array['products.view'])$q$, :'st'),
  '42501', 'solo quien gestiona usuarios puede crear usuarios');
select tests.throws(format($q$select public.svc_create_pin_member(%L, 'f1000000-0000-0000-0000-00000000000c', 'f1000000-0000-0000-0000-00000000000a', 'Luis', '1111', false, array['products.view'])$q$, :'st'),
  'PIN_INVALID', 'código obvio (1111) rechazado');
select tests.throws(format($q$select public.svc_create_pin_member(%L, 'f1000000-0000-0000-0000-00000000000c', 'f1000000-0000-0000-0000-00000000000a', 'Luis', '12a4', false, array['products.view'])$q$, :'st'),
  'PIN_INVALID', 'código con letras rechazado');
select public.svc_create_pin_member(:'st', 'f1000000-0000-0000-0000-00000000000c', 'f1000000-0000-0000-0000-00000000000a',
  'Bodega Luis', '7391', false, array['products.view','inventory.view','inventory.adjust']) as luis \gset

-- El código cifrado no es legible desde la aplicación
set role authenticated;
select tests.login('f1000000-0000-0000-0000-00000000000a');
select tests.throws('select pin_hash from public.store_members limit 1', '42501', 'la columna del código no se puede leer');
select tests.lives('select id, login_kind, pin_locked_until from public.store_members limit 1', 'las demás columnas sí');
select tests.eq(jsonb_array_length(public.list_store_users(:'st')), 3, 'el administrador ve 3 usuarios');
select tests.ok(not (public.list_store_users(:'st')::text like '%$2%'), 'la lista no incluye códigos cifrados');
select tests.ok(not exists (select 1 from public.audit_logs where details::text like '%pin_hash%' or details::text like '%$2a$%' or details::text like '%$2b$%'),
  'la bitácora nunca guarda el código');

-- Código del administrador principal (primera vez)
select tests.throws(format($q$select public.set_member_pin(%L, %L, '4321')$q$, :'st', :'owner_m'), 'PIN_INVALID', 'números seguidos rechazados');
select tests.lives(format($q$select public.set_member_pin(%L, %L, '5927')$q$, :'st', :'owner_m'), 'el principal crea su código');
select tests.ok((public.get_my_context()#>>'{stores,0,has_pin}')::boolean, 'contexto: ya tiene código');
select tests.eq(public.get_my_context()#>>'{stores,0,login_kind}', 'email', 'contexto: el principal ingresa con correo');

-- Ana no gestiona usuarios
select tests.login('f1000000-0000-0000-0000-00000000000b');
select tests.throws(format($q$select public.list_store_users(%L)$q$, :'st'), '42501', 'Ana no ve la gestión de usuarios');
select tests.throws(format($q$select public.set_member_pin(%L, %L, '8642')$q$, :'st', :'luis'), '42501', 'Ana no cambia el código de otro');
select tests.throws(format($q$select public.set_member_pin(%L, %L, '8642')$q$, :'st', :'ana'), '42501', 'Ana no cambia su propio código (solo el administrador)');
select tests.eq(public.get_my_context()#>>'{stores,0,login_kind}', 'pin', 'contexto de Ana: ingreso con código');
select tests.eq(public.get_my_context()#>>'{stores,0,role_name}', 'Usuario', 'el rol personal se muestra como «Usuario»');
select tests.throws(format($q$select public.save_member_access(%L, %L, 'Ana', true, null)$q$, :'st', :'ana'), '42501', 'Ana no puede darse permisos');

select tests.login('f1000000-0000-0000-0000-00000000000a');
select tests.lives(format($q$select public.set_member_pin(%L, %L, '8642')$q$, :'st', :'ana'), 'el administrador cambia el código de Ana');
reset role;

-- Equipo autorizado ---------------------------------------------------------
select encode(extensions.digest('token-equipo-1', 'sha256'), 'hex') as dev_hash \gset
select encode(extensions.digest('token-falso', 'sha256'), 'hex') as bad_hash \gset
select tests.throws(format($q$select public.svc_register_device('f1000000-0000-0000-0000-00000000000b', %L, %L, 'Caja')$q$, :'st', :'dev_hash'),
  '42501', 'un usuario sin «Usuarios» no autoriza equipos');
select public.svc_register_device('f1000000-0000-0000-0000-00000000000a', :'st', :'dev_hash', 'Caja principal') ->> 'device_id' as dev \gset
select tests.throws(format($q$select public.svc_register_device('f1000000-0000-0000-0000-00000000000a', %L, %L, 'Caja')$q$, :'st2', :'bad_hash'),
  '42501', 'no se autoriza un equipo para otra tienda');
select tests.eq(public.svc_device_profiles(:'bad_hash'), null::jsonb, 'token desconocido: no muestra nada');
select tests.eq(jsonb_array_length(public.svc_device_profiles(:'dev_hash')->'profiles'), 3, 'el panel muestra los 3 perfiles');
select tests.eq(public.svc_device_profiles(:'dev_hash')#>>'{profiles,0,full_name}', 'Dueño Pin', 'el principal aparece primero');
select tests.ok(not (public.svc_device_profiles(:'dev_hash')::text like '%@%'), 'el panel no muestra correos');

-- Ingreso con código
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '8642')->>'ok', 'true', 'código correcto: entra');
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '8642')->>'email', 'perfil-b@pin.invalid', 'devuelve su usuario interno (solo al servidor)');
select tests.eq(public.svc_pin_check(:'bad_hash', :'ana', '8642')->>'reason', 'device', 'desde un equipo no autorizado: rechazado');
select tests.eq(public.svc_pin_check(:'dev_hash', (select id from public.store_members where store_id = :'st2' limit 1), '8642')->>'reason', 'member', 'perfil de otra tienda: rechazado');
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '0000')->>'attempts_left', '4', 'código incorrecto: quedan 4 intentos');
select public.svc_pin_check(:'dev_hash', :'ana', '0001'), public.svc_pin_check(:'dev_hash', :'ana', '0002'), public.svc_pin_check(:'dev_hash', :'ana', '0003') \gset
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '0004')->>'reason', 'locked', '5 intentos fallidos: bloqueado');
select tests.ok((select pin_locked_until between now() + interval '4 minutes' and now() + interval '6 minutes' from public.store_members where id = :'ana'), 'bloqueo de 5 minutos');
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '8642')->>'reason', 'locked', 'bloqueado: ni el código correcto entra');
select tests.ok(exists (select 1 from public.audit_logs where action = 'member.pin_locked' and entity_id = :'ana'), 'el bloqueo queda en la bitácora');
-- 15 fallos: bloqueo hasta que el administrador lo quite
update public.store_members set pin_failed_attempts = 14, pin_locked_until = null where id = :'ana';
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '9999')->>'permanent', 'true', '15 intentos: bloqueado hasta que el administrador lo desbloquee');
set role authenticated;
select tests.login('f1000000-0000-0000-0000-00000000000a');
select tests.lives(format($q$select public.unlock_member_pin(%L, %L)$q$, :'st', :'ana'), 'el administrador desbloquea');
reset role;
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '8642')->>'ok', 'true', 'desbloqueada: entra');
select tests.eq((select pin_failed_attempts from public.store_members where id = :'ana'), 0, 'contador en cero');
select tests.ok((select last_login_at is not null from public.store_members where id = :'ana'), 'registra último ingreso');

-- Gestión de permisos ---------------------------------------------------------
set role authenticated;
select tests.login('f1000000-0000-0000-0000-00000000000a');
select tests.lives(format($q$select public.save_member_access(%L, %L, 'Luis Bodega', false, array['products.view','purchases.view'])$q$, :'st', :'luis'), 'cambiar permisos de Luis');
select tests.eq((select permissions from jsonb_to_recordset(public.list_store_users(:'st')) as x(member_id uuid, permissions jsonb) where member_id = :'luis'),
  '["products.view", "purchases.view"]'::jsonb, 'Luis queda con los permisos nuevos');
select tests.eq((select full_name from public.profiles where id = 'f1000000-0000-0000-0000-00000000000c'), 'Luis Bodega', 'nombre actualizado');
select tests.throws(format($q$select public.save_member_access(%L, %L, 'Luis', false, array[]::text[])$q$, :'st', :'luis'), '23514', 'sin ningún permiso: rechazado');
select tests.throws(format($q$select public.save_member_access(%L, %L, 'Luis', false, array['volar.alto'])$q$, :'st', :'luis'), '23503', 'permiso inventado: rechazado');
select tests.throws(format($q$select public.save_member_access(%L, %L, 'Dueño', false, array['products.view'])$q$, :'st', :'owner_m'), '42501', 'el principal no puede perder el control total');
-- Luis como administrador y de vuelta
select tests.lives(format($q$select public.save_member_access(%L, %L, 'Luis Bodega', true, null)$q$, :'st', :'luis'), 'Luis pasa a administrador');
select tests.ok((select is_admin from jsonb_to_recordset(public.list_store_users(:'st')) as x(member_id uuid, is_admin boolean) where member_id = :'luis'), 'Luis es administrador');
select tests.lives(format($q$select public.save_member_access(%L, %L, 'Luis Bodega', false, array['products.view'])$q$, :'st', :'luis'), 'Luis vuelve a permisos limitados');
select tests.eq((select count(*) from public.roles where store_id = :'st' and code like 'u\_%')::int, 2, 'sin roles personales sobrantes');
select tests.throws(format($q$select public.set_member_pin(%L, %L, '1357')$q$, :'st2', :'luis'), 'P0002', 'no se toca un usuario desde otra tienda');

-- Desactivar conserva el historial
select tests.throws(format($q$select public.set_member_active(%L, %L, false)$q$, :'st', :'owner_m'), '42501', 'el principal no se puede desactivar');
select tests.lives(format($q$select public.set_member_active(%L, %L, false)$q$, :'st', :'ana'), 'desactivar a Ana');
select tests.ok(exists (select 1 from public.store_members where id = :'ana' and not active), 'Ana sigue registrada (historial intacto)');
reset role;
select tests.eq(jsonb_array_length(public.svc_device_profiles(:'dev_hash')->'profiles'), 2, 'Ana ya no aparece en el panel');
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '8642')->>'reason', 'member', 'Ana desactivada no entra');
set role authenticated;
select tests.login('f1000000-0000-0000-0000-00000000000b');
select tests.eq(jsonb_array_length(public.get_my_context()->'stores'), 0, 'Ana desactivada no tiene acceso a la tienda');
select tests.login('f1000000-0000-0000-0000-00000000000a');
select tests.lives(format($q$select public.set_member_active(%L, %L, true)$q$, :'st', :'ana'), 'reactivar a Ana');

-- Retirar el equipo
select tests.lives(format($q$select public.revoke_pos_device(%L, %L)$q$, :'st', :'dev'), 'retirar el equipo');
reset role;
select tests.eq(public.svc_device_profiles(:'dev_hash'), null::jsonb, 'equipo retirado: ya no muestra el panel');
select tests.eq(public.svc_pin_check(:'dev_hash', :'ana', '8642')->>'reason', 'device', 'equipo retirado: no permite entrar');
