-- =====================================================================
-- 0500 · RPC de identidad, aprovisionamiento, usuarios, roles y panel
-- =====================================================================

-- ---------------------------------------------------------------------
-- Contexto del usuario autenticado (perfil + tiendas + permisos)
-- ---------------------------------------------------------------------
create or replace function public.get_my_context()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'user_id', (select auth.uid()),
    'profile', (select jsonb_build_object('id', p.id, 'email', p.email, 'full_name', p.full_name,
                                          'phone', p.phone, 'avatar_path', p.avatar_path)
                from public.profiles p where p.id = (select auth.uid())),
    'stores', coalesce((
      select jsonb_agg(jsonb_build_object(
        'store_id', s.id,
        'store_name', s.name,
        'currency_symbol', s.currency_symbol,
        'currency_code', s.currency_code,
        'timezone', s.timezone,
        'logo_path', s.logo_path,
        'member_id', m.id,
        'role_id', r.id,
        'role_code', r.code,
        'role_name', r.name,
        'session_idle_minutes', coalesce(bs.session_idle_minutes, 480),
        'permissions', coalesce((select jsonb_agg(rp.permission_code order by rp.permission_code)
                                 from public.role_permissions rp where rp.role_id = r.id), '[]'::jsonb)
      ) order by s.name)
      from public.store_members m
      join public.stores s on s.id = m.store_id and s.active
      join public.roles r on r.id = m.role_id
      left join public.business_settings bs on bs.store_id = s.id
      where m.user_id = (select auth.uid()) and m.active
    ), '[]'::jsonb)
  )
$$;

-- ---------------------------------------------------------------------
-- Aprovisionamiento de un establecimiento (SOLO service_role / SQL editor)
-- ---------------------------------------------------------------------
create or replace function public.provision_store(
  p_store_name text,
  p_admin_user_id uuid,
  p_admin_full_name text default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_store uuid;
  v_admin_role uuid;
  v_seller_role uuid;
  v_lb uuid; v_kg uuid; v_l uuid;
  v_cat uuid;
begin
  if not exists (select 1 from auth.users u where u.id = p_admin_user_id) then
    raise exception 'El usuario administrador % no existe en Supabase Auth', p_admin_user_id;
  end if;
  insert into public.profiles (id, email, full_name)
  select u.id, u.email, coalesce(p_admin_full_name, '') from auth.users u where u.id = p_admin_user_id
  on conflict (id) do nothing;
  if p_admin_full_name is not null then
    update public.profiles set full_name = left(p_admin_full_name, 120) where id = p_admin_user_id;
  end if;

  insert into public.stores (name) values (btrim(p_store_name)) returning id into v_store;
  insert into public.business_settings (store_id) values (v_store);

  insert into public.roles (store_id, code, name, description, is_system)
  values (v_store, 'admin', 'Administrador', 'Acceso total al sistema', true) returning id into v_admin_role;
  insert into public.roles (store_id, code, name, description, is_system)
  values (v_store, 'seller', 'Vendedor', 'Ventas, consultas y abonos', true) returning id into v_seller_role;

  insert into public.role_permissions (store_id, role_id, permission_code)
  select v_store, v_admin_role, code from public.permissions;
  insert into public.role_permissions (store_id, role_id, permission_code)
  select v_store, v_seller_role, code from public.permissions
  where code in ('dashboard.view','products.view','customers.view','sales.create','sales.discount',
                 'credit.sell','payments.create','cash.operate');

  insert into public.store_members (store_id, user_id, role_id) values (v_store, p_admin_user_id, v_admin_role);

  -- Unidades base (equivalencias estándar; el quintal se configura a 100 lb,
  -- editable por el administrador antes de usarse en productos).
  insert into public.units (store_id, code, name, symbol, allows_fraction, is_system, sort_order)
  values (v_store, 'und', 'Unidad', 'und', false, true, 10);
  insert into public.units (store_id, code, name, symbol, allows_fraction, is_system, sort_order)
  values (v_store, 'lb', 'Libra', 'lb', true, true, 20) returning id into v_lb;
  insert into public.units (store_id, code, name, symbol, allows_fraction, ref_unit_id, ref_factor, is_system, sort_order)
  values (v_store, 'media_lb', 'Media libra', '½ lb', false, v_lb, 0.5, false, 21),
         (v_store, 'qq', 'Quintal', 'qq', true, v_lb, 100, false, 22);
  insert into public.units (store_id, code, name, symbol, allows_fraction, is_system, sort_order)
  values (v_store, 'saco', 'Saco', 'saco', false, false, 23);
  insert into public.units (store_id, code, name, symbol, allows_fraction, is_system, sort_order)
  values (v_store, 'kg', 'Kilogramo', 'kg', true, true, 30) returning id into v_kg;
  insert into public.units (store_id, code, name, symbol, allows_fraction, ref_unit_id, ref_factor, is_system, sort_order)
  values (v_store, 'g', 'Gramo', 'g', true, v_kg, 0.001, true, 31);
  insert into public.units (store_id, code, name, symbol, allows_fraction, is_system, sort_order)
  values (v_store, 'l', 'Litro', 'L', true, true, 40) returning id into v_l;
  insert into public.units (store_id, code, name, symbol, allows_fraction, ref_unit_id, ref_factor, is_system, sort_order)
  values (v_store, 'ml', 'Mililitro', 'ml', true, v_l, 0.001, true, 41),
         (v_store, 'gal', 'Galón', 'gal', true, v_l, 3.785412, false, 42);

  -- Categorías iniciales (editables)
  insert into public.categories (store_id, name, sort_order) values
    (v_store, 'Alimentos para perros', 10),
    (v_store, 'Alimentos para gatos', 20),
    (v_store, 'Alimentos para aves', 30),
    (v_store, 'Alimentos para ganado', 40),
    (v_store, 'Productos veterinarios', 50),
    (v_store, 'Herramientas y accesorios', 60),
    (v_store, 'Otros', 90);

  insert into public.cash_registers (store_id, name) values (v_store, 'Caja principal');

  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (v_store, p_admin_user_id, 'provision', 'stores', v_store::text,
          jsonb_build_object('store_name', p_store_name));
  return v_store;
end;
$$;
comment on function public.provision_store is 'Crea un establecimiento con roles, unidades, categorías y caja. Solo service_role.';

-- ---------------------------------------------------------------------
-- Gestión de miembros y roles (requiere users.manage)
-- ---------------------------------------------------------------------
create or replace function private.active_admin_count(p_store uuid)
returns integer
language sql stable security definer set search_path = ''
as $$
  select count(*)::int from public.store_members m
  join public.roles r on r.id = m.role_id
  where m.store_id = p_store and m.active and r.code = 'admin' and r.is_system
$$;

create or replace function public.update_store_member(p_member_id uuid, p_role_id uuid, p_active boolean)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  m public.store_members;
  v_was_admin boolean;
  v_will_be_admin boolean;
begin
  select * into m from public.store_members where id = p_member_id for update;
  if not found then raise exception 'Miembro no encontrado' using errcode = 'P0002'; end if;
  perform private.require_permission(m.store_id, 'users.manage');

  if m.user_id = (select auth.uid()) and (p_role_id <> m.role_id or not p_active) then
    raise exception 'No puede cambiar su propio rol ni desactivarse' using errcode = '42501';
  end if;
  if not exists (select 1 from public.roles r where r.id = p_role_id and r.store_id = m.store_id) then
    raise exception 'Rol inválido para este establecimiento' using errcode = '23503';
  end if;

  select (r.code = 'admin' and r.is_system) into v_was_admin from public.roles r where r.id = m.role_id;
  select (r.code = 'admin' and r.is_system) into v_will_be_admin from public.roles r where r.id = p_role_id;
  if m.active and v_was_admin and (not p_active or not v_will_be_admin)
     and private.active_admin_count(m.store_id) <= 1 then
    raise exception 'Debe existir al menos un administrador activo' using errcode = 'P0001';
  end if;

  update public.store_members set role_id = p_role_id, active = p_active where id = p_member_id;
end;
$$;

create or replace function public.save_role(
  p_store_id uuid, p_role_id uuid, p_code text, p_name text, p_description text, p_permissions text[])
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_role public.roles;
  v_id uuid;
begin
  perform private.require_permission(p_store_id, 'users.manage');
  if exists (select 1 from unnest(coalesce(p_permissions, '{}')) c
             where c not in (select code from public.permissions)) then
    raise exception 'Hay permisos desconocidos en la lista' using errcode = '23503';
  end if;

  if p_role_id is null then
    insert into public.roles (store_id, code, name, description)
    values (p_store_id, lower(btrim(p_code)), btrim(p_name), nullif(btrim(coalesce(p_description,'')), ''))
    returning id into v_id;
  else
    select * into v_role from public.roles where id = p_role_id and store_id = p_store_id for update;
    if not found then raise exception 'Rol no encontrado' using errcode = 'P0002'; end if;
    if v_role.code = 'admin' and v_role.is_system then
      raise exception 'El rol Administrador no se puede modificar' using errcode = '42501';
    end if;
    update public.roles set name = btrim(p_name), description = nullif(btrim(coalesce(p_description,'')), '')
    where id = p_role_id;
    v_id := p_role_id;
  end if;

  delete from public.role_permissions rp
  where rp.role_id = v_id and rp.permission_code <> all (coalesce(p_permissions, '{}'));
  insert into public.role_permissions (store_id, role_id, permission_code)
  select p_store_id, v_id, c from unnest(coalesce(p_permissions, '{}')) c
  on conflict do nothing;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Funciones solo para la Edge Function admin-users (service_role)
-- ---------------------------------------------------------------------
create or replace function public.svc_user_has_permission(p_user uuid, p_store uuid, p_perm text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.store_members m
    join public.stores s on s.id = m.store_id and s.active
    join public.role_permissions rp on rp.role_id = m.role_id and rp.permission_code = p_perm
    where m.store_id = p_store and m.user_id = p_user and m.active)
$$;

create or replace function public.svc_find_user_by_email(p_email text)
returns uuid
language sql stable security definer set search_path = ''
as $$
  select u.id from auth.users u where lower(u.email) = lower(btrim(p_email)) limit 1
$$;

create or replace function public.svc_add_store_member(
  p_store uuid, p_user uuid, p_role uuid, p_actor uuid, p_full_name text default null)
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.svc_user_has_permission(p_actor, p_store, 'users.manage') then
    raise exception 'El solicitante no tiene permiso users.manage' using errcode = '42501';
  end if;
  if not exists (select 1 from public.roles r where r.id = p_role and r.store_id = p_store) then
    raise exception 'Rol inválido para este establecimiento' using errcode = '23503';
  end if;
  if p_full_name is not null and length(btrim(p_full_name)) > 0 then
    update public.profiles set full_name = left(btrim(p_full_name), 120)
    where id = p_user and coalesce(full_name, '') = '';
  end if;
  insert into public.store_members (store_id, user_id, role_id, created_by)
  values (p_store, p_user, p_role, p_actor)
  returning id into v_id;
  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (p_store, p_actor, 'member.create', 'store_members', v_id::text,
          jsonb_build_object('user_id', p_user, 'role_id', p_role));
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Panel principal (cifras reales; las financieras requieren reports.view)
-- ---------------------------------------------------------------------
create or replace function public.dashboard_summary(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_tz text;
  v_today_start timestamptz;
  v_month_start timestamptz;
  v_fin boolean;
  v_all_sales boolean;
  v_uid uuid := (select auth.uid());
  r jsonb;
begin
  perform private.require_permission(p_store_id, 'dashboard.view');
  select timezone into v_tz from public.stores where id = p_store_id;
  v_today_start := date_trunc('day', now() at time zone v_tz) at time zone v_tz;
  v_month_start := date_trunc('month', now() at time zone v_tz) at time zone v_tz;
  v_fin := private.has_permission(p_store_id, 'reports.view');
  v_all_sales := private.has_permission(p_store_id, 'sales.view_all');

  select jsonb_build_object(
    'scope', case when v_all_sales then 'store' else 'own' end,
    'financials_visible', v_fin,
    'sales_today_total', coalesce((select sum(s.total) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_today_start
          and (v_all_sales or s.created_by = v_uid)), 0),
    'sales_today_count', (select count(*) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_today_start
          and (v_all_sales or s.created_by = v_uid)),
    'sales_month_total', case when v_fin then coalesce((select sum(s.total) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_month_start), 0) end,
    'profit_month_estimate', case when v_fin then coalesce((select sum(s.total - s.cost_total) from public.sales s
        where s.store_id = p_store_id and s.status = 'completed' and s.created_at >= v_month_start), 0) end,
    'purchases_month_total', case when v_fin then coalesce((select sum(p.total) from public.purchases p
        where p.store_id = p_store_id and p.status = 'confirmed'
          and p.purchase_date >= date_trunc('month', now() at time zone v_tz)::date), 0) end,
    'receivables_total', case when private.has_permission(p_store_id, 'customers.view') then
        coalesce((select sum(a.balance) from public.customer_accounts a where a.store_id = p_store_id), 0) end,
    'customers_count', (select count(*) from public.customers c where c.store_id = p_store_id and c.active),
    'products_count', (select count(*) from public.products p where p.store_id = p_store_id and p.active),
    'low_stock_count', (select count(*) from public.products p
        left join public.inventory_balances b on b.product_id = p.id
        where p.store_id = p_store_id and p.active and p.track_inventory and coalesce(b.quantity, 0) <= p.min_stock)
  ) into r;
  return r;
end;
$$;

-- ---------------------------------------------------------------------
-- Privilegios de ejecución
-- ---------------------------------------------------------------------
revoke all on function public.get_my_context() from public, anon;
revoke all on function public.provision_store(text, uuid, text) from public, anon, authenticated;
revoke all on function public.update_store_member(uuid, uuid, boolean) from public, anon;
revoke all on function public.save_role(uuid, uuid, text, text, text, text[]) from public, anon;
revoke all on function public.svc_user_has_permission(uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.svc_find_user_by_email(text) from public, anon, authenticated;
revoke all on function public.svc_add_store_member(uuid, uuid, uuid, uuid, text) from public, anon, authenticated;
revoke all on function public.dashboard_summary(uuid) from public, anon;
revoke all on function public.unit_conversion_factor(uuid, uuid) from public, anon;

grant execute on function public.get_my_context() to authenticated;
grant execute on function public.update_store_member(uuid, uuid, boolean) to authenticated;
grant execute on function public.save_role(uuid, uuid, text, text, text, text[]) to authenticated;
grant execute on function public.dashboard_summary(uuid) to authenticated;
grant execute on function public.unit_conversion_factor(uuid, uuid) to authenticated;
grant execute on function public.provision_store(text, uuid, text) to service_role;
grant execute on function public.svc_user_has_permission(uuid, uuid, text) to service_role;
grant execute on function public.svc_find_user_by_email(text) to service_role;
grant execute on function public.svc_add_store_member(uuid, uuid, uuid, uuid, text) to service_role;
