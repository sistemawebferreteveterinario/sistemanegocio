-- =====================================================================
-- Fase 6 · Reportes, resumen de ventas, bitácora de auditoría y
-- validación de la configuración del negocio.
-- =====================================================================
select set_config('tests.file', '07_reports_audit', false);

insert into auth.users (id, email, raw_user_meta_data) values
  ('71000000-0000-0000-0000-00000000000a', 'admin.reportes@test.local', '{"full_name":"Admin Reportes"}'),
  ('71000000-0000-0000-0000-00000000000b', 'vendedor.reportes@test.local', '{"full_name":"Vendedor Reportes"}'),
  ('71000000-0000-0000-0000-00000000000c', 'supervisor.reportes@test.local', '{"full_name":"Supervisor Reportes"}'),
  ('81000000-0000-0000-0000-00000000000a', 'admin.ajena@test.local', '{"full_name":"Admin Ajena"}');
select public.provision_store('Tienda R', '71000000-0000-0000-0000-00000000000a', 'Admin Reportes') as st \gset
insert into public.bank_accounts (store_id, name, bank_name) values (:'st', 'Cuenta de prueba', 'Banco de prueba');  -- cobros con tarjeta/transferencia
select public.provision_store('Tienda S', '81000000-0000-0000-0000-00000000000a', 'Admin Ajena') as st_s \gset
select id as seller_role from public.roles where store_id = :'st' and code = 'seller' \gset
select public.svc_add_store_member(:'st', '71000000-0000-0000-0000-00000000000b', :'seller_role', '71000000-0000-0000-0000-00000000000a') \gset
-- Rol de supervisión: ve reportes pero no costos.
insert into public.roles (store_id, code, name, description) values (:'st', 'supervisor', 'Supervisor', 'Reportes sin costos') returning id as sup_role \gset
insert into public.role_permissions (store_id, role_id, permission_code)
select :'st', :'sup_role', code from public.permissions where code in ('dashboard.view','reports.view','products.view','sales.view_all');
select public.svc_add_store_member(:'st', '71000000-0000-0000-0000-00000000000c', :'sup_role', '71000000-0000-0000-0000-00000000000a') \gset
select id as lb from public.units where store_id = :'st' and code = 'lb' \gset
select id as reg from public.cash_registers where store_id = :'st' limit 1 \gset
select private.store_today(:'st') as today \gset

set role authenticated;
select tests.login('71000000-0000-0000-0000-00000000000a');

-- Catálogo: 100 lb a costo 15, precio 18 por libra.
select public.create_product(:'st', jsonb_build_object('name', 'Concentrado Reporte', 'base_unit_id', :'lb', 'base_price', 18), '[]', 100, 15) as prod \gset
select id as pu from public.product_units where product_id = :'prod' and is_base \gset
insert into public.customers (store_id, full_name, credit_limit) values (:'st', 'Cliente Reporte', 1000) returning id as cust \gset
insert into public.suppliers (store_id, name) values (:'st', 'Proveedor Reporte') returning id as supl \gset
insert into public.cash_registers (store_id, name) values (:'st', 'Caja 2') returning id as reg2 \gset

-- Ventas del admin: efectivo 180, tarjeta 90, crédito 360 y una anulada de 36.
select public.open_cash_session(:'st', :'reg', 500) as ses \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10)),
  '[{"method":"cash","amount":180}]', null, 0, 200) \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 5)),
  '[{"method":"card","amount":90,"reference":"4411"}]') \gset
select (public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 20)), '[]', :'cust')->>'sale_id') as s_credit \gset
select (public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 2)),
  '[{"method":"cash","amount":36}]')->>'sale_id') as s_void \gset
select public.void_sale(:'st', :'s_void', 'Cliente se arrepintió') \gset

-- Venta del vendedor (1 lb en efectivo) con su propia caja.
reset role;
insert into public.cash_open_permits (store_id, user_id, work_date) values (:'st', '71000000-0000-0000-0000-00000000000b', private.store_today(:'st'));
set role authenticated;
select tests.login('71000000-0000-0000-0000-00000000000b');
select public.open_cash_session(:'st', :'reg2', 0) as ses_b \gset
select public.create_sale(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 1)), '[{"method":"cash","amount":18}]') \gset

-- ---------------------------------------------------------------------
-- Resumen de ventas (pantalla Ventas)
-- ---------------------------------------------------------------------
select public.sales_totals(:'st', :'today', :'today') as tot_b \gset
select tests.eq(:'tot_b'::jsonb->>'scope', 'own', 'el vendedor sólo resume sus ventas');
select tests.eq((:'tot_b'::jsonb->>'count')::int, 1, 'vendedor: 1 venta');
select tests.throws(format($$select public.report_sales(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'el vendedor no ve reportes');
select tests.throws(format($$select public.get_audit_log(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'el vendedor no ve la auditoría');
select tests.throws(format($$select public.report_inventory(%L)$$, :'st'), '42501', 'el vendedor no ve el inventario valorizado');

select tests.login('71000000-0000-0000-0000-00000000000a');
select public.sales_totals(:'st', :'today', :'today') as tot \gset
select tests.eq(:'tot'::jsonb->>'scope', 'store', 'el admin resume toda la tienda');
select tests.eq((:'tot'::jsonb->>'count')::int, 4, '4 ventas completadas (la anulada no cuenta)');
select tests.eq((:'tot'::jsonb->>'total')::numeric, 648::numeric, 'total 180 + 90 + 360 + 18');
select tests.eq((:'tot'::jsonb->>'cash_count')::int, 3, '3 ventas de contado');
select tests.eq((:'tot'::jsonb->>'cash_total')::numeric, 288::numeric, 'contado 180 + 90 + 18');
select tests.eq((:'tot'::jsonb->>'credit')::numeric, 360::numeric, 'al crédito 360');
select tests.eq((:'tot'::jsonb#>>'{by_method,cash}')::numeric, 198::numeric, 'efectivo 180 + 18');
select tests.eq((:'tot'::jsonb#>>'{by_method,card}')::numeric, 90::numeric, 'tarjeta 90');

-- ---------------------------------------------------------------------
-- Reporte de ventas
-- ---------------------------------------------------------------------
select public.report_sales(:'st', :'today', :'today') as rs \gset
select tests.eq((:'rs'::jsonb#>>'{totals,count}')::int, 4, 'reporte: 4 ventas');
select tests.eq((:'rs'::jsonb#>>'{totals,profit_sales}')::numeric, 108::numeric, 'ganancia de lo vendido 648 − 36 lb × 15');
select tests.eq((:'rs'::jsonb#>>'{totals,profit}')::numeric, 48::numeric, 'ganancia cobrada: sin la venta al crédito (108 − 60)');
select tests.eq((:'rs'::jsonb#>>'{totals,average}')::numeric, 162::numeric, 'ticket promedio 648 / 4');
select tests.eq((:'rs'::jsonb#>>'{voided,count}')::int, 1, 'una venta anulada');
select tests.eq((:'rs'::jsonb#>>'{voided,total}')::numeric, 36::numeric, 'monto anulado 36');
select tests.eq(jsonb_array_length(:'rs'::jsonb->'by_day'), 1, 'un día con ventas');
select tests.eq(jsonb_array_length(:'rs'::jsonb->'by_seller'), 2, 'dos vendedores');
select tests.eq(:'rs'::jsonb#>>'{by_seller,0,name}', 'Admin Reportes', 'el que más vendió va primero');
select tests.throws(format($$select public.report_sales(%L, %L, %L)$$, :'st', :'today', (:'today'::date - 1)), '22023', 'rango invertido');
select tests.eq((public.report_sales(:'st', (:'today'::date - 800), :'today')#>>'{totals,count}')::int, (:'rs'::jsonb#>>'{totals,count}')::int, 'rango de más de un año permitido (2 años)');
select tests.eq((public.report_products(:'st', (:'today'::date - 3000), :'today', 5000)#>>'{product_count}')::int, 1, 'productos en un rango de varios años');
select tests.throws(format($$select public.report_sales(%L, %L, %L)$$, :'st', '1999-12-31', :'today'), '22023', 'fecha anterior al 2000 rechazada');
select tests.eq((public.report_sales(:'st', (:'today'::date - 30), (:'today'::date - 1))#>>'{totals,count}')::int, 0, 'días sin ventas');

-- Productos
select public.report_products(:'st', :'today', :'today') as rp \gset
select tests.eq((:'rp'::jsonb#>>'{products,0,quantity}')::numeric, 36::numeric, 'cantidad vendida 36 lb');
select tests.eq((:'rp'::jsonb#>>'{products,0,revenue}')::numeric, 648::numeric, 'ingreso del producto 648');
select tests.eq((:'rp'::jsonb#>>'{products,0,profit}')::numeric, 108::numeric, 'utilidad del producto 108');
select tests.eq(:'rp'::jsonb#>>'{categories,0,category}', 'Sin categoría', 'agrupado por categoría');

-- ---------------------------------------------------------------------
-- Compras e inventario
-- ---------------------------------------------------------------------
select public.create_purchase(:'st', gen_random_uuid(), jsonb_build_array(jsonb_build_object('product_unit_id', :'pu', 'quantity', 10, 'unit_cost', 12)), :'supl') \gset
select public.report_purchases(:'st', :'today', :'today') as rpu \gset
select tests.eq((:'rpu'::jsonb#>>'{totals,total}')::numeric, 120::numeric, 'compras del día 120');
select tests.eq(:'rpu'::jsonb#>>'{by_supplier,0,name}', 'Proveedor Reporte', 'compras por proveedor');
select tests.eq((:'rpu'::jsonb#>>'{by_product,0,quantity}')::numeric, 10::numeric, 'cantidad comprada');

select public.report_inventory(:'st') as ri \gset
select tests.eq((:'ri'::jsonb#>>'{rows,0,stock}')::numeric, 74::numeric, 'existencia 100 − 36 + 10');
select tests.eq((:'ri'::jsonb#>>'{totals,value}')::numeric, 1080::numeric, 'valor del inventario 64 × 15 + 10 × 12');

-- ---------------------------------------------------------------------
-- Cuentas por cobrar por antigüedad
-- ---------------------------------------------------------------------
reset role;
select set_config('app.allow_receivable_update', 'on', false);
update public.receivables set due_date = :'today'::date - 45 where sale_id = :'s_credit';
select set_config('app.allow_receivable_update', 'off', false);
set role authenticated;
select tests.login('71000000-0000-0000-0000-00000000000a');
select public.report_receivables(:'st') as rr \gset
select tests.eq((:'rr'::jsonb#>>'{totals,d60}')::numeric, 360::numeric, 'vencido 31 a 60 días');
select tests.eq((:'rr'::jsonb#>>'{totals,current}')::numeric, 0::numeric, 'nada al día');
select tests.eq((:'rr'::jsonb#>>'{rows,0,max_late}')::int, 45, 'días de atraso');

-- ---------------------------------------------------------------------
-- Cierres de caja
-- ---------------------------------------------------------------------
select public.close_cash_session(:'ses', 670, 'Faltan 10') \gset
select public.report_cash(:'st', :'today', :'today') as rc \gset
select tests.eq((:'rc'::jsonb#>>'{totals,sessions}')::int, 1, 'un cierre en el día');
select tests.eq((:'rc'::jsonb#>>'{totals,shortage}')::numeric, -10::numeric, 'faltante 500 + 180 + 36 − 36 − 670');
select tests.eq(:'rc'::jsonb#>>'{rows,0,cashier}', 'Admin Reportes', 'cajero del cierre');

-- ---------------------------------------------------------------------
-- Supervisor: reportes sin costos
-- ---------------------------------------------------------------------
select tests.login('71000000-0000-0000-0000-00000000000c');
select public.report_sales(:'st', :'today', :'today') as rs_sup \gset
select tests.eq(:'rs_sup'::jsonb->>'cost_visible', 'false', 'el supervisor no ve costos');
select tests.ok(:'rs_sup'::jsonb#>'{totals,profit}' = 'null'::jsonb, 'utilidad oculta');
select tests.ok(public.report_inventory(:'st')#>'{totals,value}' = 'null'::jsonb, 'valor de inventario oculto');
select tests.ok(public.report_products(:'st', :'today', :'today')#>'{products,0,cost}' = 'null'::jsonb, 'costo por producto oculto');
select tests.throws(format($$select public.report_cash(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'sin cash.manage no ve cierres');
select tests.throws(format($$select public.report_receivables(%L)$$, :'st'), '42501', 'sin customers.view no ve cartera');
select tests.throws(format($$select public.report_purchases(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'sin purchases.view no ve compras');

-- ---------------------------------------------------------------------
-- Auditoría
-- ---------------------------------------------------------------------
select tests.login('71000000-0000-0000-0000-00000000000a');
select public.get_audit_log(:'st', :'today', :'today') as al \gset
select tests.ok((:'al'::jsonb->>'total')::int >= 8, 'la bitácora registra las operaciones');
select tests.eq(jsonb_array_length(:'al'::jsonb->'users'), 3, 'usuarios de la tienda para filtrar');
select tests.eq((public.get_audit_log(:'st', :'today', :'today', null, null, 'sale.void')->>'total')::int, 1, 'búsqueda por acción');
select tests.eq((public.get_audit_log(:'st', :'today', :'today', '71000000-0000-0000-0000-00000000000b')->>'total')::int, 2, 'filtro por usuario: apertura de caja y venta del vendedor');
select tests.eq(public.get_audit_log(:'st', :'today', :'today', null, 'sales', null, 1)#>>'{rows,0,user_name}', 'Vendedor Reportes', 'nombre de usuario y orden reciente primero');
select tests.eq(jsonb_array_length(public.get_audit_log(:'st', :'today', :'today', null, null, null, 2, 0)->'rows'), 2, 'paginación');

-- ---------------------------------------------------------------------
-- Configuración del negocio
-- ---------------------------------------------------------------------
select tests.throws(format($$update public.stores set timezone = 'Marte/Olympus' where id = %L$$, :'st'), '23514', 'zona horaria inválida');
select tests.throws(format($$update public.stores set logo_path = 'otra-tienda/logo.png' where id = %L$$, :'st'), '23514', 'logo fuera de la carpeta de la tienda');
select tests.lives(format($$update public.stores set phone = '2222-1111', logo_path = %L where id = %L$$, :'st' || '/logo.png', :'st'), 'datos del negocio actualizados');
select tests.lives(format($$update public.business_settings set ticket_footer = 'Vuelva pronto', max_discount_percent = 15 where store_id = %L$$, :'st'), 'parámetros actualizados');
select tests.throws(format($$update public.business_settings set max_discount_percent = 150 where store_id = %L$$, :'st'), '23514', 'descuento máximo fuera de rango');
select tests.throws(format($$update public.stores set currency_code = 'USD' where id = %L$$, :'st'), '42501', 'la moneda no se cambia desde la app');
select tests.ok(exists (select 1 from public.audit_logs where store_id = :'st' and entity = 'business_settings' and action = 'update'), 'cambio de configuración auditado');

select tests.login('71000000-0000-0000-0000-00000000000b');
update public.stores set phone = '0000' where id = :'st';
update public.business_settings set max_discount_percent = 100 where store_id = :'st';
select tests.login('71000000-0000-0000-0000-00000000000a');
select tests.eq((select phone from public.stores where id = :'st'), '2222-1111', 'el vendedor no modifica los datos del negocio');
select tests.eq((select max_discount_percent from public.business_settings where store_id = :'st'), 15::numeric, 'el vendedor no modifica parámetros');

-- ---------------------------------------------------------------------
-- Aislamiento entre tiendas
-- ---------------------------------------------------------------------
select tests.login('81000000-0000-0000-0000-00000000000a');
select tests.throws(format($$select public.report_sales(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'otra tienda no ve reportes');
select tests.throws(format($$select public.sales_totals(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'otra tienda no ve el resumen');
select tests.throws(format($$select public.get_audit_log(%L, %L, %L)$$, :'st', :'today', :'today'), '42501', 'otra tienda no ve la auditoría');
select tests.eq((public.report_sales(:'st_s', :'today', :'today')#>>'{totals,count}')::int, 0, 'su propio reporte no incluye ventas ajenas');
reset role;
