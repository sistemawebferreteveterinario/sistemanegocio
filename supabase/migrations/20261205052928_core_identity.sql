-- =====================================================================
-- 0100 · Núcleo: tiendas, perfiles, roles, permisos, membresías,
--        auditoría, contadores y utilidades de seguridad.
-- Sistema POS · TechWorld Studio
-- =====================================================================
-- Convenciones:
--  * Todas las tablas comerciales llevan store_id (aislamiento multi-tienda).
--  * Las referencias dentro de una tienda usan FK compuestas (store_id, id)
--    para impedir enlazar filas de otra tienda adivinando un UUID.
--  * Dinero: numeric(14,2). Cantidades: numeric(16,4). Costos unitarios: numeric(16,6).
--  * Funciones internas en el esquema "private" (no expuesto por la API).
-- =====================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- ---------------------------------------------------------------------
-- Tiendas
-- ---------------------------------------------------------------------
create table public.stores (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(btrim(name)) between 2 and 120),
  legal_name    text check (legal_name is null or length(legal_name) <= 160),
  tax_id        text check (tax_id is null or length(tax_id) <= 40),
  address       text check (address is null or length(address) <= 300),
  phone         text check (phone is null or length(phone) <= 40),
  email         text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  logo_path     text check (logo_path is null or length(logo_path) <= 300),
  currency_code text not null default 'NIO' check (currency_code ~ '^[A-Z]{3}$'),
  currency_symbol text not null default 'C$' check (length(currency_symbol) between 1 and 5),
  timezone      text not null default 'America/Managua',
  active        boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    uuid
);
comment on table public.stores is 'Establecimientos (tenants). Toda la información comercial se aísla por store_id.';

create table public.business_settings (
  store_id                 uuid primary key references public.stores(id) on delete restrict,
  allow_negative_stock     boolean not null default false,
  default_credit_limit     numeric(14,2) not null default 0 check (default_credit_limit >= 0),
  default_credit_days      integer check (default_credit_days is null or default_credit_days between 1 and 365),
  max_discount_percent     numeric(5,2) not null default 10 check (max_discount_percent between 0 and 100),
  ticket_paper_width       text not null default '80mm' check (ticket_paper_width in ('58mm','80mm','letter')),
  ticket_header            text check (ticket_header is null or length(ticket_header) <= 500),
  ticket_footer            text default 'Gracias por su compra' check (ticket_footer is null or length(ticket_footer) <= 500),
  ticket_show_logo         boolean not null default true,
  invoice_prefix           text not null default 'F' check (invoice_prefix ~ '^[A-Z0-9-]{0,8}$'),
  session_idle_minutes     integer not null default 480 check (session_idle_minutes between 5 and 1440),
  require_open_cash_for_sales boolean not null default true,
  updated_at               timestamptz not null default now(),
  updated_by               uuid
);
comment on table public.business_settings is 'Parámetros configurables por establecimiento.';

-- ---------------------------------------------------------------------
-- Perfiles (1:1 con auth.users)
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users(id) on delete cascade,
  email       text,
  full_name   text not null default '' check (length(full_name) <= 120),
  phone       text check (phone is null or length(phone) <= 40),
  avatar_path text check (avatar_path is null or length(avatar_path) <= 300),
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Permisos (catálogo global), roles (por tienda) y membresías
-- ---------------------------------------------------------------------
create table public.permissions (
  code        text primary key check (code ~ '^[a-z_]+\.[a-z_]+$'),
  module      text not null,
  description text not null,
  sort_order  integer not null default 0
);

create table public.roles (
  id          uuid primary key default gen_random_uuid(),
  store_id    uuid not null references public.stores(id) on delete restrict,
  code        text not null check (code ~ '^[a-z][a-z0-9_]{1,39}$'),
  name        text not null check (length(btrim(name)) between 2 and 60),
  description text check (description is null or length(description) <= 300),
  is_system   boolean not null default false,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (store_id, code),
  unique (store_id, id)
);

create table public.role_permissions (
  store_id        uuid not null,
  role_id         uuid not null,
  permission_code text not null references public.permissions(code) on delete cascade,
  primary key (role_id, permission_code),
  foreign key (store_id, role_id) references public.roles(store_id, id) on delete cascade
);
create index role_permissions_store_idx on public.role_permissions(store_id);

create table public.store_members (
  id         uuid primary key default gen_random_uuid(),
  store_id   uuid not null references public.stores(id) on delete restrict,
  user_id    uuid not null references public.profiles(id) on delete restrict,
  role_id    uuid not null,
  active     boolean not null default true,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  unique (store_id, user_id),
  foreign key (store_id, role_id) references public.roles(store_id, id)
);
create index store_members_user_idx on public.store_members(user_id) where active;
create index store_members_role_idx on public.store_members(role_id);

-- ---------------------------------------------------------------------
-- Contadores consecutivos por tienda (facturas, compras, abonos…)
-- ---------------------------------------------------------------------
create table public.store_counters (
  store_id uuid not null references public.stores(id) on delete restrict,
  key      text not null,
  value    bigint not null default 0 check (value >= 0),
  primary key (store_id, key)
);

-- ---------------------------------------------------------------------
-- Auditoría (inmutable)
-- ---------------------------------------------------------------------
create table public.audit_logs (
  id         bigint generated always as identity primary key,
  store_id   uuid references public.stores(id) on delete restrict,
  user_id    uuid,
  action     text not null,
  entity     text not null,
  entity_id  text,
  reason     text,
  details    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_store_created_idx on public.audit_logs(store_id, created_at desc);
create index audit_logs_entity_idx on public.audit_logs(store_id, entity, entity_id);
create index audit_logs_user_idx on public.audit_logs(store_id, user_id, created_at desc);

-- =====================================================================
-- Funciones de seguridad (SECURITY DEFINER, search_path vacío)
-- =====================================================================

-- Tiendas activas en las que el usuario actual tiene el permiso indicado.
create or replace function private.stores_with_permission(p_perm text)
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select m.store_id
  from public.store_members m
  join public.stores s on s.id = m.store_id and s.active
  join public.role_permissions rp on rp.role_id = m.role_id and rp.permission_code = p_perm
  where m.user_id = (select auth.uid()) and m.active
$$;

-- Tiendas activas de las que el usuario actual es miembro activo.
create or replace function private.member_store_ids()
returns setof uuid
language sql stable security definer set search_path = ''
as $$
  select m.store_id
  from public.store_members m
  join public.stores s on s.id = m.store_id and s.active
  where m.user_id = (select auth.uid()) and m.active
$$;

create or replace function private.has_permission(p_store uuid, p_perm text)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.store_members m
    join public.stores s on s.id = m.store_id and s.active
    join public.role_permissions rp on rp.role_id = m.role_id and rp.permission_code = p_perm
    where m.store_id = p_store and m.user_id = (select auth.uid()) and m.active
  )
$$;

create or replace function private.is_member(p_store uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.store_members m
    join public.stores s on s.id = m.store_id and s.active
    where m.store_id = p_store and m.user_id = (select auth.uid()) and m.active
  )
$$;

-- Lanza error 42501 si el usuario no tiene el permiso.
create or replace function private.require_permission(p_store uuid, p_perm text)
returns void
language plpgsql stable security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    raise exception 'Sesión no válida' using errcode = '42501';
  end if;
  if not private.has_permission(p_store, p_perm) then
    raise exception 'No tiene permiso para realizar esta operación (%)', p_perm using errcode = '42501';
  end if;
end;
$$;

-- Siguiente número consecutivo atómico (bloquea la fila del contador).
create or replace function private.next_number(p_store uuid, p_key text)
returns bigint
language sql volatile security definer set search_path = ''
as $$
  insert into public.store_counters as c (store_id, key, value)
  values (p_store, p_key, 1)
  on conflict (store_id, key) do update set value = c.value + 1
  returning c.value
$$;

create or replace function private.log_audit(
  p_store uuid, p_action text, p_entity text, p_entity_id text,
  p_details jsonb default '{}'::jsonb, p_reason text default null)
returns void
language sql volatile security definer set search_path = ''
as $$
  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, reason, details)
  values (p_store, (select auth.uid()), p_action, p_entity, p_entity_id, p_reason, coalesce(p_details, '{}'::jsonb))
$$;

-- =====================================================================
-- Triggers genéricos
-- =====================================================================

-- Sella created_by / updated_at / updated_by e impide mover filas de tienda.
create or replace function private.tg_stamp()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_has_created_by boolean := to_jsonb(new) ? 'created_by';
  v_has_updated_by boolean := to_jsonb(new) ? 'updated_by';
  v_has_updated_at boolean := to_jsonb(new) ? 'updated_at';
  v_has_store      boolean := to_jsonb(new) ? 'store_id';
  v_uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if v_has_created_by and v_uid is not null then
      new := jsonb_populate_record(new, jsonb_build_object('created_by', v_uid));
    end if;
  elsif tg_op = 'UPDATE' then
    if v_has_store and (to_jsonb(new)->>'store_id') is distinct from (to_jsonb(old)->>'store_id') then
      raise exception 'No se permite cambiar el establecimiento de un registro' using errcode = '42501';
    end if;
    if v_has_created_by and (to_jsonb(new)->>'created_by') is distinct from (to_jsonb(old)->>'created_by') then
      raise exception 'No se permite cambiar el autor de un registro' using errcode = '42501';
    end if;
    if (to_jsonb(new) ? 'created_at') and (to_jsonb(new)->>'created_at') is distinct from (to_jsonb(old)->>'created_at') then
      raise exception 'No se permite cambiar la fecha de creación' using errcode = '42501';
    end if;
    if v_has_updated_at then
      new := jsonb_populate_record(new, jsonb_build_object('updated_at', now()));
    end if;
    if v_has_updated_by then
      new := jsonb_populate_record(new, jsonb_build_object('updated_by', v_uid));
    end if;
  end if;
  return new;
end;
$$;

-- Registros inmutables (ventas, abonos, movimientos…): sin UPDATE/DELETE
-- salvo las columnas explícitamente permitidas por cada tabla vía funciones.
create or replace function private.tg_forbid_delete()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'No se permite eliminar registros de %; use anulación', tg_table_name using errcode = '42501';
end;
$$;

create or replace function private.tg_forbid_update()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  raise exception 'Los registros de % son inmutables', tg_table_name using errcode = '42501';
end;
$$;

-- Auditoría genérica de cambios en tablas maestras.
create or replace function private.tg_audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) end;
  v_row jsonb := coalesce(v_new, v_old);
  v_store uuid;
  v_diff jsonb := '{}'::jsonb;
  k text;
begin
  v_store := case
    when tg_table_name = 'stores' then (v_row->>'id')::uuid
    else nullif(v_row->>'store_id','')::uuid end;
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_new) loop
      if k not in ('updated_at','updated_by') and (v_new->k) is distinct from (v_old->k) then
        v_diff := v_diff || jsonb_build_object(k, jsonb_build_object('old', v_old->k, 'new', v_new->k));
      end if;
    end loop;
    if v_diff = '{}'::jsonb then return new; end if;
  elsif tg_op = 'INSERT' then
    v_diff := v_new;
  else
    v_diff := v_old;
  end if;
  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (v_store, (select auth.uid()), lower(tg_op), tg_table_name,
          coalesce(v_row->>'id', v_row->>'store_id', v_row->>'role_id'), v_diff);
  return coalesce(new, old);
end;
$$;

-- =====================================================================
-- Perfil automático al crear usuarios en Supabase Auth
-- =====================================================================
create or replace function private.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name)
  values (new.id, new.email, left(coalesce(new.raw_user_meta_data->>'full_name', ''), 120))
  on conflict (id) do update set email = excluded.email;
  return new;
end;
$$;

create or replace function private.handle_user_email_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles set email = new.email where id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();
drop trigger if exists on_auth_user_email_changed on auth.users;
create trigger on_auth_user_email_changed after update of email on auth.users
  for each row when (old.email is distinct from new.email)
  execute function private.handle_user_email_change();

-- Perfiles para usuarios que existieran antes de esta migración.
insert into public.profiles (id, email, full_name)
select u.id, u.email, left(coalesce(u.raw_user_meta_data->>'full_name',''),120) from auth.users u
on conflict (id) do nothing;

-- =====================================================================
-- Triggers de tablas núcleo
-- =====================================================================
create trigger stores_stamp before update on public.stores for each row execute function private.tg_stamp();
create trigger stores_audit after insert or update on public.stores for each row execute function private.tg_audit();
create trigger business_settings_stamp before update on public.business_settings for each row execute function private.tg_stamp();
create trigger business_settings_audit after insert or update on public.business_settings for each row execute function private.tg_audit();
create trigger profiles_stamp before update on public.profiles for each row execute function private.tg_stamp();
create trigger roles_stamp before insert or update on public.roles for each row execute function private.tg_stamp();
create trigger roles_audit after insert or update or delete on public.roles for each row execute function private.tg_audit();
create trigger role_permissions_audit after insert or delete on public.role_permissions for each row execute function private.tg_audit();
create trigger store_members_stamp before insert or update on public.store_members for each row execute function private.tg_stamp();
create trigger store_members_audit after insert or update on public.store_members for each row execute function private.tg_audit();
create trigger audit_logs_no_update before update on public.audit_logs for each row execute function private.tg_forbid_update();
create trigger audit_logs_no_delete before delete on public.audit_logs for each row execute function private.tg_forbid_delete();

-- El rol de sistema "admin" debe conservar siempre todos los permisos.
create or replace function private.tg_protect_admin_role_permissions()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if exists (select 1 from public.roles r where r.id = old.role_id and r.code = 'admin' and r.is_system)
     and exists (select 1 from public.roles r where r.id = old.role_id) then
    raise exception 'No se pueden quitar permisos al rol Administrador' using errcode = '42501';
  end if;
  return old;
end;
$$;
create trigger role_permissions_protect_admin before delete on public.role_permissions
  for each row execute function private.tg_protect_admin_role_permissions();

-- =====================================================================
-- Catálogo de permisos
-- =====================================================================
insert into public.permissions (code, module, description, sort_order) values
  ('dashboard.view',          'Panel',       'Ver el panel principal e indicadores', 10),
  ('products.view',           'Productos',   'Consultar productos, precios y existencias', 20),
  ('products.manage',         'Productos',   'Crear y editar productos, categorías, presentaciones y precios', 21),
  ('products.view_cost',      'Productos',   'Ver costos de adquisición y márgenes', 22),
  ('units.manage',            'Productos',   'Configurar unidades de medida y equivalencias', 23),
  ('inventory.view',          'Inventario',  'Consultar movimientos de inventario (kardex)', 30),
  ('inventory.adjust',        'Inventario',  'Registrar ajustes, entradas y salidas manuales de inventario', 31),
  ('sales.create',            'Ventas',      'Registrar ventas en el punto de venta', 40),
  ('sales.view_all',          'Ventas',      'Consultar ventas de todos los empleados', 41),
  ('sales.discount',          'Ventas',      'Aplicar descuentos hasta el máximo configurado', 42),
  ('sales.discount_override', 'Ventas',      'Autorizar descuentos superiores al máximo configurado', 43),
  ('sales.void',              'Ventas',      'Anular ventas', 44),
  ('customers.view',          'Clientes',    'Consultar clientes y estados de cuenta', 50),
  ('customers.manage',        'Clientes',    'Crear y editar clientes', 51),
  ('credit.sell',             'Créditos',    'Vender al crédito dentro del límite del cliente', 60),
  ('credit.manage',           'Créditos',    'Definir límites de crédito y bloquear créditos', 61),
  ('credit.override_limit',   'Créditos',    'Autorizar ventas que superan el límite de crédito', 62),
  ('payments.create',         'Créditos',    'Registrar abonos de clientes', 63),
  ('payments.void',           'Créditos',    'Anular abonos', 64),
  ('suppliers.view',          'Compras',     'Consultar proveedores', 70),
  ('suppliers.manage',        'Compras',     'Crear y editar proveedores', 71),
  ('purchases.view',          'Compras',     'Consultar compras', 72),
  ('purchases.manage',        'Compras',     'Registrar y anular compras', 73),
  ('cash.operate',            'Caja',        'Abrir y cerrar su propia caja, registrar ingresos y egresos', 80),
  ('cash.manage',             'Caja',        'Consultar todas las cajas y cierres; administrar cajas', 81),
  ('reports.view',            'Reportes',    'Consultar reportes', 90),
  ('audit.view',              'Auditoría',   'Consultar la bitácora de auditoría', 95),
  ('users.manage',            'Usuarios',    'Gestionar usuarios, roles y permisos', 100),
  ('settings.manage',         'Configuración','Configurar datos del negocio y parámetros', 110)
on conflict (code) do update set module = excluded.module, description = excluded.description, sort_order = excluded.sort_order;
