-- =====================================================================
-- Unidad de medida abreviada en el ticket (lb, kg, L, gal, saco…).
-- Pedido del cliente: que cada línea del ticket diga la unidad abreviada.
--  * Cada línea de venta guarda el símbolo de la unidad al momento de vender
--    (igual que ya guarda el nombre de la presentación), para que un cambio
--    posterior en «Unidades» no altere tickets ya emitidos.
--  * Lo llena un disparador: sirve para ventas en línea, editadas y las que
--    llegan del programa sin internet.
--  * Las líneas ya existentes no se modifican (son inmutables): su ticket
--    sigue mostrando el nombre de la presentación.
--  * La descarga para trabajar sin internet trae el símbolo de cada presentación.
-- =====================================================================

alter table public.sale_items add column unit_symbol text check (unit_symbol is null or length(btrim(unit_symbol)) between 1 and 12);
grant select (unit_symbol) on public.sale_items to authenticated;

create or replace function private.tg_sale_item_unit_symbol()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.unit_symbol is null then
    select u.symbol into new.unit_symbol
      from public.product_units pu join public.units u on u.id = pu.unit_id
     where pu.id = new.product_unit_id and pu.store_id = new.store_id;
  end if;
  return new;
end;
$$;
revoke all on function private.tg_sale_item_unit_symbol() from public, anon, authenticated;
create trigger sale_items_unit_symbol before insert on public.sale_items
  for each row execute function private.tg_sale_item_unit_symbol();

-- Descarga para el programa sin internet: + símbolo y nombre de la unidad de cada presentación.
create or replace function public.device_snapshot(p_store_id uuid, p_device_token text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  d public.pos_devices;
  v_uid uuid := (select auth.uid());
begin
  -- Quien descarga debe ser miembro activo de la tienda, desde un equipo autorizado.
  if not exists (select 1 from public.store_members m where m.store_id = p_store_id and m.user_id = v_uid and m.active) then
    raise exception 'Sin acceso a este establecimiento' using errcode = '42501';
  end if;
  d := private.device_by_token(p_store_id, p_device_token);
  update public.pos_devices set last_used_at = now()
   where id = d.id and (last_used_at is null or last_used_at < now() - interval '5 minutes');

  return jsonb_build_object(
    'generated_at', now(),
    'device', jsonb_build_object('id', d.id, 'name', d.name, 'invoice_series', d.invoice_series, 'register_id', d.register_id,
                                 'last_number', private.series_last_number(p_store_id, d.invoice_series),
                                 'last_receipt', private.series_last_receipt(p_store_id, d.invoice_series)),
    'store', (select jsonb_build_object('id', s.id, 'name', s.name, 'legal_name', s.legal_name, 'tax_id', s.tax_id, 'address', s.address,
                                        'phone', s.phone, 'currency_symbol', s.currency_symbol, 'currency_code', s.currency_code, 'timezone', s.timezone)
                from public.stores s where s.id = p_store_id),
    'settings', (select jsonb_build_object('allow_negative_stock', b.allow_negative_stock, 'max_discount_percent', b.max_discount_percent,
                                           'require_open_cash_for_sales', b.require_open_cash_for_sales, 'default_credit_days', b.default_credit_days,
                                           'ticket_paper_width', b.ticket_paper_width, 'ticket_header', b.ticket_header, 'ticket_footer', b.ticket_footer,
                                           'invoice_prefix', b.invoice_prefix, 'session_idle_minutes', b.session_idle_minutes,
                                           'default_card_account_id', b.default_card_account_id, 'default_transfer_account_id', b.default_transfer_account_id)
                   from public.business_settings b where b.store_id = p_store_id),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', p.id, 'name', p.name, 'sku', p.sku, 'barcode', p.barcode, 'track_inventory', p.track_inventory,
                    'min_stock', p.min_stock, 'base_unit_symbol', u.symbol, 'category_name', c.name, 'image_path', p.image_path,
                    'quantity', coalesce(ib.quantity, 0)) order by p.name)
                  from public.products p
                  join public.units u on u.id = p.base_unit_id
                  left join public.categories c on c.id = p.category_id
                  left join public.inventory_balances ib on ib.product_id = p.id
                 where p.store_id = p_store_id and p.active), '[]'::jsonb),
    'presentations', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', pu.id, 'product_id', pu.product_id, 'name', pu.name, 'factor', pu.factor, 'price', pu.price,
                    'allows_fraction', pu.allows_fraction, 'is_base', pu.is_base, 'barcode', pu.barcode, 'sort_order', pu.sort_order,
                    'unit_symbol', un.symbol, 'unit_name', un.name)
                    order by pu.product_id, pu.is_base desc, pu.sort_order)
                  from public.product_units pu join public.products p on p.id = pu.product_id join public.units un on un.id = pu.unit_id
                 where pu.store_id = p_store_id and pu.active and p.active), '[]'::jsonb),
    'customers', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', c.id, 'full_name', c.full_name, 'phone', c.phone, 'id_number', c.id_number, 'credit_limit', c.credit_limit,
                    'credit_days', c.credit_days, 'credit_blocked', c.credit_blocked, 'balance', coalesce(a.balance, 0)) order by c.full_name)
                  from public.customers c left join public.customer_accounts a on a.customer_id = c.id
                 where c.store_id = p_store_id and c.active), '[]'::jsonb),
    'receivables', coalesce((select jsonb_agg(jsonb_build_object(
                    'id', r.id, 'customer_id', r.customer_id, 'sale_id', r.sale_id, 'invoice_code', s.invoice_code,
                    'original_amount', r.original_amount, 'balance', r.balance, 'due_date', r.due_date, 'created_at', r.created_at)
                    order by r.customer_id, r.created_at)
                  from public.receivables r join public.sales s on s.id = r.sale_id
                 where r.store_id = p_store_id and r.status = 'open' and r.balance > 0), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
                    'member_id', m.id, 'user_id', m.user_id, 'full_name', coalesce(nullif(pr.full_name, ''), 'Sin nombre'),
                    'is_admin', (r.code = 'admin' and r.is_system), 'is_owner', m.is_owner,
                    'permissions', coalesce((select jsonb_agg(rp.permission_code order by rp.permission_code)
                                             from public.role_permissions rp where rp.role_id = m.role_id), '[]'::jsonb))
                    order by m.is_owner desc, pr.full_name)
                  from public.store_members m join public.profiles pr on pr.id = m.user_id join public.roles r on r.id = m.role_id
                 where m.store_id = p_store_id and m.active), '[]'::jsonb),
    -- Cajas abiertas ahora (para seguir vendiendo en la misma caja si se va el internet).
    'open_sessions', coalesce((select jsonb_agg(jsonb_build_object('id', cs.id, 'register_id', cs.register_id, 'opened_by', cs.opened_by,
                    'opened_at', cs.opened_at, 'opening_amount', cs.opening_amount))
                  from public.cash_sessions cs where cs.store_id = p_store_id and cs.status = 'open'), '[]'::jsonb),
    'registers', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
                  from public.cash_registers r where r.store_id = p_store_id and r.active), '[]'::jsonb),
    'bank_accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'bank_name', a.bank_name,
                    'accepts_card', a.accepts_card, 'accepts_transfer', a.accepts_transfer) order by a.name)
                  from public.bank_accounts a where a.store_id = p_store_id and a.active), '[]'::jsonb)
  );
end;
$$;
