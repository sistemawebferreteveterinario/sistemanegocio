-- =====================================================================
-- Programa de escritorio sin internet — Fase 2
--  * Cada equipo autorizado tiene su caja y su SERIE de factura (F1, F2, F3…).
--  * device_snapshot: todo lo que el equipo necesita para trabajar sin
--    internet (productos, precios, existencias, clientes, saldos, usuarios,
--    cajas, bancos, configuración). Sin costos, sin códigos cifrados.
-- =====================================================================

alter table public.pos_devices
  add column invoice_series text check (invoice_series ~ '^[A-Z][A-Z0-9]{0,5}$'),
  add column register_id    uuid;
alter table public.pos_devices
  add constraint pos_devices_register_fk foreign key (store_id, register_id) references public.cash_registers(store_id, id);
-- Una serie no se repite entre los equipos vigentes de la tienda.
create unique index pos_devices_series_uq on public.pos_devices (store_id, invoice_series)
  where revoked_at is null and invoice_series is not null;
grant select (invoice_series, register_id) on public.pos_devices to authenticated;

-- Equipo por su token (el token llega en claro por TLS; en la base solo existe su hash).
create or replace function private.device_by_token(p_store uuid, p_token text)
returns public.pos_devices
language plpgsql stable security definer set search_path = ''
as $$
declare d public.pos_devices;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'Equipo no autorizado' using errcode = '42501', hint = 'DEVICE';
  end if;
  select * into d from public.pos_devices x
   where x.token_hash = encode(extensions.digest(p_token, 'sha256'), 'hex')
     and x.store_id = p_store and x.revoked_at is null;
  if not found then raise exception 'Equipo no autorizado' using errcode = '42501', hint = 'DEVICE'; end if;
  return d;
end;
$$;

-- Configurar un equipo: nombre, caja asignada y serie de factura.
create or replace function public.configure_pos_device(
  p_store_id uuid, p_device_id uuid, p_name text, p_register_id uuid, p_series text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  d public.pos_devices;
  v_series text := nullif(upper(btrim(coalesce(p_series, ''))), '');
  v_prefix text;
begin
  perform private.require_permission(p_store_id, 'users.manage');
  select * into d from public.pos_devices where id = p_device_id and store_id = p_store_id and revoked_at is null for update;
  if not found then raise exception 'Equipo no encontrado' using errcode = 'P0002'; end if;
  if length(btrim(coalesce(p_name, ''))) not between 1 and 60 then
    raise exception 'Escriba el nombre del equipo' using errcode = '23514';
  end if;
  if v_series is not null and v_series !~ '^[A-Z][A-Z0-9]{0,5}$' then
    raise exception 'La serie debe empezar con una letra y tener hasta 6 letras o números (ej.: F1)' using errcode = '23514';
  end if;
  select upper(coalesce(invoice_prefix, '')) into v_prefix from public.business_settings where store_id = p_store_id;
  if v_series is not null and v_series = v_prefix then
    raise exception 'La serie % ya la usan las ventas en línea; elija otra (ej.: %1)', v_series, v_series using errcode = '23514';
  end if;
  if v_series is not null and exists (select 1 from public.pos_devices x where x.store_id = p_store_id and x.id <> d.id
                                        and x.revoked_at is null and x.invoice_series = v_series) then
    raise exception 'Otro equipo ya usa la serie %', v_series using errcode = '23505';
  end if;
  -- Una serie con facturas ya emitidas no se cambia (la numeración debe seguir).
  if d.invoice_series is not null and d.invoice_series is distinct from v_series
     and exists (select 1 from public.sales s where s.store_id = p_store_id and s.invoice_code like d.invoice_series || '-%') then
    raise exception 'La serie % ya tiene facturas; no se puede cambiar', d.invoice_series using errcode = 'P0001';
  end if;
  if p_register_id is not null and not exists (select 1 from public.cash_registers r where r.id = p_register_id and r.store_id = p_store_id and r.active) then
    raise exception 'Caja no válida' using errcode = '23514';
  end if;
  update public.pos_devices set name = btrim(p_name), register_id = p_register_id, invoice_series = v_series where id = d.id;
  perform private.log_audit(p_store_id, 'device.configure', 'pos_devices', d.id::text,
    jsonb_build_object('name', btrim(p_name), 'series', v_series, 'register_id', p_register_id));
end;
$$;

-- Último número emitido en una serie (para continuar la numeración en el equipo).
create or replace function private.series_last_number(p_store uuid, p_series text)
returns bigint
language sql stable security definer set search_path = ''
as $$
  select coalesce(max(substring(s.invoice_code from length(p_series) + 2)::bigint), 0)
    from public.sales s
   where s.store_id = p_store and p_series is not null
     and s.invoice_code ~ ('^' || p_series || '-[0-9]+$')
$$;

-- Todo lo que el equipo necesita para trabajar sin internet.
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
                                 'last_number', private.series_last_number(p_store_id, d.invoice_series)),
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
                    'allows_fraction', pu.allows_fraction, 'is_base', pu.is_base, 'barcode', pu.barcode, 'sort_order', pu.sort_order)
                    order by pu.product_id, pu.is_base desc, pu.sort_order)
                  from public.product_units pu join public.products p on p.id = pu.product_id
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
    'registers', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'name', r.name) order by r.name)
                  from public.cash_registers r where r.store_id = p_store_id and r.active), '[]'::jsonb),
    'bank_accounts', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'bank_name', a.bank_name,
                    'accepts_card', a.accepts_card, 'accepts_transfer', a.accepts_transfer) order by a.name)
                  from public.bank_accounts a where a.store_id = p_store_id and a.active), '[]'::jsonb)
  );
end;
$$;

revoke all on function private.device_by_token(uuid, text) from public, anon, authenticated;
revoke all on function private.series_last_number(uuid, text) from public, anon, authenticated;
revoke all on function public.configure_pos_device(uuid, uuid, text, uuid, text) from public, anon;
revoke all on function public.device_snapshot(uuid, text) from public, anon;
grant execute on function public.configure_pos_device(uuid, uuid, text, uuid, text) to authenticated;
grant execute on function public.device_snapshot(uuid, text) to authenticated;
