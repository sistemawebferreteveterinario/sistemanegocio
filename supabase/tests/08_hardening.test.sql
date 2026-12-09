-- =====================================================================
-- Auditoría de seguridad: privilegios de funciones internas y
-- movimientos de caja idempotentes (doble clic / reintento).
-- =====================================================================
select set_config('tests.file', '08_hardening', false);

-- Funciones internas: anon no ejecuta nada de private
select tests.eq((select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'private' and has_function_privilege('anon', p.oid, 'execute')), 0::bigint, 'anon no ejecuta funciones de private');
select tests.ok(not has_function_privilege('authenticated', 'private.active_admin_count(uuid)', 'execute'), 'active_admin_count solo interna');
select tests.ok(not has_function_privilege('authenticated', 'private.tg_validate_store()', 'execute'), 'función de trigger no ejecutable');
select tests.ok(has_function_privilege('authenticated', 'private.storage_store_id(text)', 'execute'), 'storage_store_id disponible para políticas de Storage');
select tests.ok(not has_function_privilege('anon', 'public.register_cash_movement(uuid,text,numeric,text,uuid,boolean)', 'execute'), 'anon no registra movimientos de caja');

insert into auth.users (id, email, raw_user_meta_data) values
  ('a1000000-0000-0000-0000-00000000000a', 'admin.hard@test.local', '{"full_name":"Admin Hard"}'),
  ('b1000000-0000-0000-0000-00000000000a', 'admin.hard2@test.local', '{"full_name":"Admin Hard 2"}');
select public.provision_store('Tienda H', 'a1000000-0000-0000-0000-00000000000a', 'Admin Hard') as st \gset
select public.provision_store('Tienda H2', 'b1000000-0000-0000-0000-00000000000a', 'Admin Hard 2') as st2 \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset

set role authenticated;
select tests.login('a1000000-0000-0000-0000-00000000000a');
select public.open_cash_session(:'st', :'reg', 500) as ses \gset

-- Mismo client_op_id dos veces → un solo movimiento
select public.register_cash_movement(:'st', 'expense', 100, 'Pago de flete', 'c1000000-0000-0000-0000-000000000001') as m1 \gset
select public.register_cash_movement(:'st', 'expense', 100, 'Pago de flete', 'c1000000-0000-0000-0000-000000000001') as m2 \gset
select tests.eq(:'m1'::bigint, :'m2'::bigint, 'doble clic devuelve el mismo movimiento');
select tests.eq((select count(*) from public.cash_movements where session_id = :'ses' and movement_type = 'expense'), 1::bigint, 'solo un egreso registrado');
select tests.eq((public.get_my_cash_session(:'st')->>'expected_amount')::numeric, 400::numeric, 'efectivo esperado descontado una sola vez');
select tests.eq((select created_by from public.cash_movements where id = :'m1'::bigint), 'a1000000-0000-0000-0000-00000000000a'::uuid, 'el movimiento registra a su autor');

-- Sin client_op_id sigue funcionando (compatibilidad) y operaciones distintas sí se registran
select tests.ok(public.register_cash_movement(:'st', 'income', 50, 'Sencillo adicional') > 0, 'movimiento sin identificador');
select tests.ok(public.register_cash_movement(:'st', 'income', 50, 'Sencillo adicional', 'c1000000-0000-0000-0000-000000000002') <> :'m1'::bigint, 'otra operación, otro movimiento');

-- Validaciones
select tests.throws(format($$select public.register_cash_movement(%L, 'income', 1000000000, 'Monto absurdo', gen_random_uuid())$$, :'st'), '23514', 'monto fuera de rango');
select tests.throws(format($$select public.register_cash_movement(%L, 'income', 10.555, 'Tres decimales', gen_random_uuid())$$, :'st'), '23514', 'más de 2 decimales');

-- Otro negocio no puede reutilizar ni registrar en esta tienda
select tests.login('b1000000-0000-0000-0000-00000000000a');
select tests.throws(format($$select public.register_cash_movement(%L, 'income', 10, 'Intento ajeno', 'c1000000-0000-0000-0000-000000000001')$$, :'st'), '42501', 'otro negocio no ve ni reutiliza el movimiento');

-- El cliente no inserta movimientos directamente
select tests.login('a1000000-0000-0000-0000-00000000000a');
select tests.throws(format($$insert into public.cash_movements (store_id, session_id, movement_type, amount) values (%L, %L, 'income', 10)$$, :'st', :'ses'), '42501', 'no se insertan movimientos de caja directamente');
select tests.throws(format($$delete from public.audit_logs where store_id = %L$$, :'st'), '42501', 'la bitácora no se borra');
select tests.throws(format($$update public.audit_logs set reason = 'x' where store_id = %L$$, :'st'), '42501', 'la bitácora no se modifica');
reset role;
