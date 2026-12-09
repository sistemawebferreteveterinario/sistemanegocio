-- =====================================================================
-- Revisión de lo hecho sin internet (Fase 7): lista con motivo, quién,
-- equipo y monto; marcar como revisado con nota; permisos.
-- =====================================================================
select set_config('tests.file', '19_offline_review', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('a1900000-0000-0000-0000-00000000000a', 'dueno.rev@test.local', '{"full_name":"Dueño Rev"}'),
  ('a1900000-0000-0000-0000-00000000000b', 'perfil-rb@pin.invalid', '{"full_name":"Cajera Rev"}'),
  ('a1900000-0000-0000-0000-00000000000c', 'perfil-rc@pin.invalid', '{"full_name":"Supervisora Rev"}'),
  ('a2900000-0000-0000-0000-00000000000a', 'ajeno.rev@test.local', '{"full_name":"Ajeno Rev"}');
select public.provision_store('Tienda Rev', 'a1900000-0000-0000-0000-00000000000a', 'Dueño Rev') as st \gset
select public.provision_store('Tienda Ajena Rev', 'a2900000-0000-0000-0000-00000000000a', 'Ajeno Rev') as st2 \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select public.svc_create_pin_member(:'st', 'a1900000-0000-0000-0000-00000000000b', 'a1900000-0000-0000-0000-00000000000a',
  'Cajera Rev', '2582', false, array['sales.create','cash.operate','payments.create']) as cajera \gset
select public.svc_create_pin_member(:'st', 'a1900000-0000-0000-0000-00000000000c', 'a1900000-0000-0000-0000-00000000000a',
  'Supervisora Rev', '1595', false, array['sales.create','sales.view_all','offline.review']) as supervisora \gset

select tests.ok(exists (select 1 from public.permissions where code = 'offline.review'), 'existe el permiso offline.review');
select tests.ok(exists (select 1 from public.role_permissions rp join public.roles r on r.id = rp.role_id
  where r.store_id = :'st' and r.code = 'admin' and rp.permission_code = 'offline.review'), 'el rol Administrador de una tienda nueva lo tiene');

select 'TokenRevUno_abcdefghijklmnopqrstuvwxyz01234' as tok \gset
select public.svc_register_device('a1900000-0000-0000-0000-00000000000a', :'st', encode(extensions.digest(:'tok', 'sha256'), 'hex'), 'Caja 1') ->> 'device_id' as dev \gset

set role authenticated;
select tests.login('a1900000-0000-0000-0000-00000000000a');
select public.configure_pos_device(:'st', :'dev', 'Caja 1', :'reg', 'F1');
insert into public.customers (store_id, full_name, credit_limit, credit_days) values (:'st', 'Cliente Rev', 1000, 30) returning id as cust \gset

reset role;
insert into public.cash_open_permits (store_id, user_id, work_date)
select :'st', 'a1900000-0000-0000-0000-00000000000b', ((now() - interval '3 hours') at time zone s.timezone)::date from public.stores s where s.id = :'st';
set role authenticated;
-- Tres operaciones de la cajera: aplicada, para revisar y rechazada.
select tests.login('a1900000-0000-0000-0000-00000000000b');
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'cash_open', 'op_id', 'c1900000-0000-0000-0000-000000000001',
  'seller_id', 'a1900000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '3 hours')::text,
  'session_id', 'd1900000-0000-0000-0000-000000000001', 'register_id', :'reg', 'opening_amount', 150, 'notes', 'Fondo')) ->> 'status' as s1 \gset
select tests.eq(:'s1'::text, 'applied', 'apertura aplicada');
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'cash_close', 'op_id', 'c1900000-0000-0000-0000-000000000002',
  'seller_id', 'a1900000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '2 hours')::text,
  'session_id', 'd1900000-0000-0000-0000-0000000000ff', 'counted_amount', 80, 'expected_estimate', null, 'notes', 'Cierre')) ->> 'status' as s2 \gset
select tests.eq(:'s2'::text, 'review', 'cierre de una caja desconocida: para revisar');
select public.sync_offline_op(:'st', :'tok', jsonb_build_object('kind', 'payment', 'op_id', 'c1900000-0000-0000-0000-000000000003',
  'seller_id', 'a1900000-0000-0000-0000-00000000000b', 'occurred_at', (now() - interval '1 hours')::text,
  'receipt_code', 'F1-R000001', 'customer_id', 'e1900000-0000-0000-0000-000000000001', 'amount', 40, 'method', 'cash', 'reference', '', 'notes', '',
  'bank_account_id', null, 'cash_session_id', 'd1900000-0000-0000-0000-0000000000ee')) ->> 'status' as s3 \gset
select tests.eq(:'s3'::text, 'rejected', 'abono a un cliente que no existe en la nube: rechazado');

-- 1) Permisos ------------------------------------------------------------------
select tests.throws($$select public.list_offline_ops('$$ || :'st' || $$')$$, '42501', 'la cajera no ve la revisión');
select tests.eq(public.offline_review_count(:'st'), 0, 'la cajera no ve el aviso');
select tests.throws($$select public.review_offline_op('$$ || :'st' || $$', 'c1900000-0000-0000-0000-000000000002', 'Visto bueno')$$, '42501', 'la cajera no puede marcar');
select tests.eq((select count(*) from public.offline_ops)::int, 0, 'la cajera no lee la tabla');
select tests.login('a2900000-0000-0000-0000-00000000000a');
select tests.throws($$select public.list_offline_ops('$$ || :'st' || $$')$$, '42501', 'el dueño de otra tienda no la ve');
select tests.eq((public.list_offline_ops(:'st2')->>'total')::int, 0, 'en su tienda no hay nada');
select tests.throws($$select public.review_offline_op('$$ || :'st2' || $$', 'c1900000-0000-0000-0000-000000000002', 'Visto bueno')$$, 'P0002', 'ni marcar algo de otra tienda');
reset role;
set role anon;
select tests.throws($$select public.list_offline_ops('$$ || :'st' || $$')$$, '42501', 'anónimo no puede');
reset role;

-- 2) Lista -----------------------------------------------------------------------
set role authenticated;
select tests.login('a1900000-0000-0000-0000-00000000000a');
select public.list_offline_ops(:'st') as l1 \gset
select tests.eq((:'l1'::jsonb->>'total')::int, 2, 'por revisar: el cierre y el abono');
select tests.eq((:'l1'::jsonb->>'pending')::int, 2, 'cuenta para el aviso');
select tests.eq(public.offline_review_count(:'st'), 2, 'aviso del menú');
select tests.eq((public.list_offline_ops(:'st', 'all')->>'total')::int, 3, 'todo: también lo aplicado');
select tests.eq((public.list_offline_ops(:'st', 'problems', 'payment')->>'total')::int, 1, 'filtro por tipo');
select (select r from jsonb_array_elements(:'l1'::jsonb->'rows') r where r->>'kind' = 'payment') as pay \gset
select tests.eq(:'pay'::jsonb->>'status', 'rejected', 'el abono figura rechazado');
select tests.ok(length(:'pay'::jsonb->>'error') > 0, 'con el motivo del rechazo');
select tests.eq((:'pay'::jsonb->>'amount')::numeric, 40::numeric, 'monto del abono');
select tests.ok(:'pay'::jsonb->'customer_name' = 'null'::jsonb, 'cliente desconocido: sin nombre (sin error)');
select tests.eq(:'pay'::jsonb->>'device_name', 'Caja 1', 'equipo');
select tests.eq(:'pay'::jsonb->>'seller_name', 'Cajera Rev', 'quién lo hizo');
select tests.eq(:'pay'::jsonb->>'invoice_code', 'F1-R000001', 'recibo del equipo');
select (select r from jsonb_array_elements(:'l1'::jsonb->'rows') r where r->>'kind' = 'cash_close') as clo \gset
select tests.eq((:'clo'::jsonb->'issues'->0->>'code'), 'NO_CASH_SESSION', 'el cierre trae su motivo');
select tests.eq((:'clo'::jsonb->>'amount')::numeric, 80::numeric, 'monto contado');
select tests.eq((select r->>'register_name' from jsonb_array_elements(public.list_offline_ops(:'st', 'all', 'cash_open')->'rows') r),
  (select name from public.cash_registers where id = :'reg'), 'la apertura dice qué caja');
select tests.throws($$select public.list_offline_ops('$$ || :'st' || $$', 'raro')$$, '22023', 'filtro no válido');
select tests.throws($$select public.list_offline_ops('$$ || :'st' || $$', 'all', 'otro')$$, '22023', 'tipo no válido');

-- 3) Marcar como revisado --------------------------------------------------------
select tests.throws($$select public.review_offline_op('$$ || :'st' || $$', 'c1900000-0000-0000-0000-000000000002', ' ok ')$$, '23514', 'la nota es obligatoria');
select tests.throws($$select public.review_offline_op('$$ || :'st' || $$', 'c1900000-0000-0000-0000-000000000002', repeat('x', 501))$$, '23514', 'nota de máximo 500');
select tests.throws($$select public.review_offline_op('$$ || :'st' || $$', 'c1900000-0000-0000-0000-000000000001', 'Visto bueno')$$, '22023', 'lo aplicado no se revisa');
select tests.throws($$select public.review_offline_op('$$ || :'st' || $$', 'c1900000-0000-0000-0000-0000000000aa', 'Visto bueno')$$, 'P0002', 'operación inexistente');
select public.review_offline_op(:'st', 'c1900000-0000-0000-0000-000000000002', '  Caja contada a mano, cuadra.  ') as rv \gset
select tests.eq(:'rv'::jsonb->>'already', 'false', 'queda revisada');
select tests.eq(public.offline_review_count(:'st'), 1, 'queda una por revisar');
select (select r from jsonb_array_elements(public.list_offline_ops(:'st', 'reviewed')->'rows') r) as rr \gset
select tests.eq(:'rr'::jsonb->>'review_note', 'Caja contada a mano, cuadra.', 'con la nota (sin espacios de más)');
select tests.eq(:'rr'::jsonb->>'reviewed_by_name', 'Dueño Rev', 'y quién la revisó');
select tests.eq(public.review_offline_op(:'st', 'c1900000-0000-0000-0000-000000000002', 'Otra nota')->>'already', 'true', 'repetir no cambia nada');
select tests.eq((select review_note from public.offline_ops where id = 'c1900000-0000-0000-0000-000000000002'), 'Caja contada a mano, cuadra.', 'la nota original se conserva');
reset role;
select tests.ok(exists (select 1 from public.audit_logs where action = 'offline.reviewed' and entity_id = 'c1900000-0000-0000-0000-000000000002'
  and reason = 'Caja contada a mano, cuadra.' and user_id = 'a1900000-0000-0000-0000-00000000000a'), 'queda en la bitácora');
select tests.eq((select count(*) from public.audit_logs where action = 'offline.reviewed')::int, 1, 'una sola vez');
select tests.throws($$update public.offline_ops set review_note = 'x' where id = 'c1900000-0000-0000-0000-000000000003'$$, '23514', 'la nota cumple el largo también en la tabla');

-- 4) Usuario con permiso de revisar (no administrador) -------------------------------
set role authenticated;
select tests.login('a1900000-0000-0000-0000-00000000000c');
select tests.eq((public.list_offline_ops(:'st')->>'total')::int, 1, 'la supervisora ve lo pendiente');
select tests.eq((select count(*) from public.offline_ops)::int, 3, 'y puede leer la tabla');
select tests.eq(public.review_offline_op(:'st', 'c1900000-0000-0000-0000-000000000003', 'Abono registrado a mano en la ficha del cliente.')->>'already', 'false', 'y marcar el rechazado');
select tests.eq(public.offline_review_count(:'st'), 0, 'no queda nada por revisar');
select tests.throws($$update public.offline_ops set review_note = 'cambiada' where id = 'c1900000-0000-0000-0000-000000000003'$$, '42501', 'no puede editar la tabla directamente');
reset role;
select tests.eq((select review_note from public.offline_ops where id = 'c1900000-0000-0000-0000-000000000003'), 'Abono registrado a mano en la ficha del cliente.', 'nadie edita la tabla directamente');
