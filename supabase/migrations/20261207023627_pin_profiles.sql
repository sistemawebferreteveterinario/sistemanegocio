-- =====================================================================
-- Multiusuario con código de 4 dígitos
--
-- * El dueño entra una vez con correo y contraseña en un equipo: ese equipo
--   queda autorizado (token aleatorio; aquí solo se guarda su hash).
-- * Desde ese equipo, cada persona elige su perfil y escribe su código.
--   La verificación ocurre en el servidor (función pin-auth), nunca en el
--   navegador. Cada perfil es un usuario real de Supabase Auth, así que los
--   permisos, RLS y la bitácora siguen funcionando exactamente igual.
-- * Los códigos se guardan con bcrypt. Bloqueo por intentos fallidos:
--   5 → 5 minutos, 10 → 30 minutos, 15 → hasta que el administrador lo
--   desbloquee.
-- * «Eliminar» un usuario = desactivarlo: su historial se conserva.
-- =====================================================================
create extension if not exists pgcrypto with schema extensions;

alter table public.store_members
  add column pin_hash text,
  add column pin_set_at timestamptz,
  add column pin_failed_attempts integer not null default 0 check (pin_failed_attempts >= 0),
  add column pin_locked_until timestamptz,
  add column login_kind text not null default 'email' check (login_kind in ('email', 'pin')),
  add column is_owner boolean not null default false,
  add column last_login_at timestamptz;

-- Bitácora automática sin datos del código
create or replace function private.tg_audit()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  -- El código cifrado y los contadores de ingreso no van a la bitácora (tienen sus propios registros).
  v_old jsonb := case when tg_op in ('UPDATE','DELETE') then to_jsonb(old) - array['pin_hash','pin_failed_attempts','pin_locked_until','last_login_at','pin_set_at'] end;
  v_new jsonb := case when tg_op in ('INSERT','UPDATE') then to_jsonb(new) - array['pin_hash','pin_failed_attempts','pin_locked_until','last_login_at','pin_set_at'] end;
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

-- El código (aunque cifrado) nunca se puede leer desde la aplicación.
revoke select on public.store_members from authenticated;
grant select (id, store_id, user_id, role_id, active, created_at, created_by, updated_at, updated_by,
              pin_set_at, pin_failed_attempts, pin_locked_until, login_kind, is_owner, last_login_at)
  on public.store_members to authenticated;

-- Dueño: el primer miembro de cada tienda (quien la creó).
update public.store_members m set is_owner = true
 where m.id = (select m2.id from public.store_members m2 where m2.store_id = m.store_id order by m2.created_at, m2.id limit 1);
create unique index store_members_one_owner on public.store_members (store_id) where is_owner;

create or replace function private.tg_member_owner()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.store_members m where m.store_id = new.store_id) then
    new.is_owner := true;
  else
    new.is_owner := false;
  end if;
  return new;
end;
$$;
revoke all on function private.tg_member_owner() from public, anon, authenticated;
create trigger store_members_owner before insert on public.store_members for each row execute function private.tg_member_owner();

-- Bloqueo automático a los 15 minutos sin uso (el administrador puede cambiarlo).
alter table public.business_settings alter column session_idle_minutes set default 15;
update public.business_settings set session_idle_minutes = 15 where session_idle_minutes = 480;

-- =====================================================================
-- Equipos autorizados
-- =====================================================================
create table public.pos_devices (
  id           uuid primary key default gen_random_uuid(),
  store_id     uuid not null references public.stores(id) on delete restrict,
  token_hash   text not null unique check (token_hash ~ '^[0-9a-f]{64}$'),
  name         text not null check (length(btrim(name)) between 1 and 60),
  created_by   uuid not null,
  created_at   timestamptz not null default now(),
  last_used_at timestamptz,
  revoked_at   timestamptz,
  revoked_by   uuid
);
create index pos_devices_store_idx on public.pos_devices (store_id) where revoked_at is null;
alter table public.pos_devices enable row level security;
grant select (id, store_id, name, created_by, created_at, last_used_at, revoked_at) on public.pos_devices to authenticated;
create policy pos_devices_select on public.pos_devices for select to authenticated
  using (store_id in (select private.stores_with_permission('users.manage')));

-- =====================================================================
-- Ayudantes
-- =====================================================================
create or replace function private.pin_is_valid(p_pin text)
returns text
language plpgsql immutable set search_path = ''
as $$
begin
  if p_pin is null or p_pin !~ '^[0-9]{4}$' then return 'El código debe tener exactamente 4 números'; end if;
  if p_pin ~ '^(.)\1{3}$' then return 'Elija un código menos obvio (no repita el mismo número)'; end if;
  if p_pin in ('0123','1234','2345','3456','4567','5678','6789','9876','8765','7654','6543','5432','4321','3210') then
    return 'Elija un código menos obvio (no use números seguidos)';
  end if;
  return null;
end;
$$;

-- Aplica un código nuevo (ya autorizado) y limpia bloqueos.
create or replace function private.member_set_pin(p_member_id uuid, p_pin text, p_actor uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_err text := private.pin_is_valid(p_pin);
  m public.store_members;
begin
  if v_err is not null then raise exception '%', v_err using errcode = '23514', hint = 'PIN_INVALID'; end if;
  update public.store_members
     set pin_hash = extensions.crypt(p_pin, extensions.gen_salt('bf', 8)), pin_set_at = now(),
         pin_failed_attempts = 0, pin_locked_until = null, updated_by = p_actor
   where id = p_member_id
  returning * into m;
  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (m.store_id, p_actor, case when m.user_id = p_actor then 'member.pin_change_own' else 'member.pin_set' end,
          'store_members', m.id::text, jsonb_build_object('user_id', m.user_id));
end;
$$;

-- Personal role: cada usuario (no administrador) tiene sus propios permisos.
create or replace function private.member_apply_access(
  p_store uuid, p_member_id uuid, p_actor uuid, p_full_name text, p_admin boolean, p_permissions text[])
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  m public.store_members;
  v_admin_role uuid;
  v_old_role public.roles;
  v_role uuid;
  v_perms text[] := array(select distinct c from unnest(coalesce(p_permissions, '{}')) c order by 1);
  v_before text[];
  v_name text := btrim(coalesce(p_full_name, ''));
begin
  select * into m from public.store_members where id = p_member_id and store_id = p_store for update;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  if length(v_name) < 2 or length(v_name) > 60 then
    raise exception 'Escriba el nombre del usuario (2 a 60 letras)' using errcode = '23514';
  end if;
  if exists (select 1 from unnest(v_perms) c where c not in (select code from public.permissions)) then
    raise exception 'Hay permisos desconocidos en la lista' using errcode = '23503';
  end if;
  select * into v_old_role from public.roles where id = m.role_id;
  select array_agg(rp.permission_code order by rp.permission_code) into v_before from public.role_permissions rp where rp.role_id = m.role_id;
  select r.id into v_admin_role from public.roles r where r.store_id = p_store and r.code = 'admin' and r.is_system;

  -- Nombre visible
  update public.profiles set full_name = left(v_name, 120) where id = m.user_id and full_name is distinct from v_name;

  if m.user_id = p_actor and (coalesce(p_admin, false) <> (m.role_id = v_admin_role)
                              or (not coalesce(p_admin, false) and v_perms is distinct from coalesce(v_before, '{}'))) then
    raise exception 'No puede cambiar sus propios permisos' using errcode = '42501';
  end if;
  if m.is_owner and not coalesce(p_admin, false) then
    raise exception 'El administrador principal siempre tiene control total' using errcode = '42501';
  end if;

  if coalesce(p_admin, false) then
    v_role := v_admin_role;
  else
    if cardinality(v_perms) = 0 then
      raise exception 'Marque al menos un permiso' using errcode = '23514';
    end if;
    if m.role_id = v_admin_role and m.active and private.active_admin_count(p_store) <= 1 then
      raise exception 'Debe existir al menos un administrador activo' using errcode = 'P0001';
    end if;
    -- Reutiliza su rol personal; si comparte un rol, se le crea uno propio.
    if not v_old_role.is_system and v_old_role.code like 'u\_%'
       and not exists (select 1 from public.store_members o where o.role_id = v_old_role.id and o.id <> m.id) then
      v_role := v_old_role.id;
      update public.roles set name = left('Permisos de ' || v_name, 60) where id = v_role;
    else
      insert into public.roles (store_id, code, name, description)
      values (p_store, 'u_' || left(replace(m.id::text, '-', ''), 20), left('Permisos de ' || v_name, 60), 'Permisos personales')
      on conflict (store_id, code) do update set name = excluded.name
      returning id into v_role;
    end if;
    delete from public.role_permissions rp where rp.role_id = v_role and rp.permission_code <> all (v_perms);
    insert into public.role_permissions (store_id, role_id, permission_code)
    select p_store, v_role, c from unnest(v_perms) c
    on conflict do nothing;
  end if;

  if v_role <> m.role_id then
    update public.store_members set role_id = v_role, updated_by = p_actor where id = m.id;
    -- Rol personal anterior sin uso: se elimina.
    if not v_old_role.is_system and v_old_role.code like 'u\_%'
       and not exists (select 1 from public.store_members o where o.role_id = v_old_role.id) then
      delete from public.roles where id = v_old_role.id;
    end if;
  end if;

  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (p_store, p_actor, 'member.access', 'store_members', m.id::text,
          jsonb_build_object('name', v_name, 'admin', coalesce(p_admin, false),
                             'before', to_jsonb(coalesce(v_before, '{}')),
                             'after', case when coalesce(p_admin, false) then '"todo"'::jsonb else to_jsonb(v_perms) end));
end;
$$;

-- =====================================================================
-- RPC para la aplicación (usuario autenticado)
-- =====================================================================

-- Lista de usuarios para «Gestionar usuarios».
create or replace function public.list_store_users(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_permission(p_store_id, 'users.manage');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'member_id', m.id, 'user_id', m.user_id, 'full_name', coalesce(nullif(p.full_name, ''), 'Sin nombre'),
      'email', case when m.login_kind = 'email' then p.email end,
      'active', m.active, 'is_owner', m.is_owner, 'login_kind', m.login_kind,
      'is_admin', (r.code = 'admin' and r.is_system), 'role_name', r.name,
      'has_pin', m.pin_hash is not null, 'pin_failed_attempts', m.pin_failed_attempts,
      'locked', m.pin_locked_until is not null and m.pin_locked_until > now(),
      'locked_until', m.pin_locked_until, 'last_login_at', m.last_login_at, 'created_at', m.created_at,
      'permissions', coalesce((select jsonb_agg(rp.permission_code order by rp.permission_code)
                               from public.role_permissions rp where rp.role_id = m.role_id), '[]'::jsonb))
      order by m.is_owner desc, m.active desc, p.full_name)
    from public.store_members m
    join public.profiles p on p.id = m.user_id
    join public.roles r on r.id = m.role_id
    where m.store_id = p_store_id), '[]'::jsonb);
end;
$$;

-- Crear o cambiar el código: el propio usuario, o el administrador para otros.
create or replace function public.set_member_pin(p_store_id uuid, p_member_id uuid, p_pin text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.store_members;
begin
  select * into m from public.store_members where id = p_member_id and store_id = p_store_id;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  if m.user_id = (select auth.uid()) then
    if not m.active then raise exception 'Usuario inactivo' using errcode = '42501'; end if;
  else
    perform private.require_permission(p_store_id, 'users.manage');
    if m.is_owner then
      raise exception 'Solo el administrador principal puede cambiar su propio código' using errcode = '42501';
    end if;
  end if;
  perform private.member_set_pin(m.id, p_pin, (select auth.uid()));
end;
$$;

create or replace function public.unlock_member_pin(p_store_id uuid, p_member_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.store_members;
begin
  perform private.require_permission(p_store_id, 'users.manage');
  update public.store_members set pin_failed_attempts = 0, pin_locked_until = null, updated_by = (select auth.uid())
   where id = p_member_id and store_id = p_store_id
  returning * into m;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  perform private.log_audit(p_store_id, 'member.pin_unlock', 'store_members', m.id::text, jsonb_build_object('user_id', m.user_id));
end;
$$;

create or replace function public.save_member_access(
  p_store_id uuid, p_member_id uuid, p_full_name text, p_admin boolean, p_permissions text[])
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.require_permission(p_store_id, 'users.manage');
  perform private.member_apply_access(p_store_id, p_member_id, (select auth.uid()), p_full_name, p_admin, p_permissions);
end;
$$;

-- Desactivar (conserva todo su historial) o reactivar.
create or replace function public.set_member_active(p_store_id uuid, p_member_id uuid, p_active boolean)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  m public.store_members;
  v_is_admin boolean;
begin
  perform private.require_permission(p_store_id, 'users.manage');
  select * into m from public.store_members where id = p_member_id and store_id = p_store_id for update;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  if m.user_id = (select auth.uid()) then raise exception 'No puede desactivarse a sí mismo' using errcode = '42501'; end if;
  if m.is_owner then raise exception 'El administrador principal no se puede desactivar' using errcode = '42501'; end if;
  select (r.code = 'admin' and r.is_system) into v_is_admin from public.roles r where r.id = m.role_id;
  if m.active and not p_active and v_is_admin and private.active_admin_count(p_store_id) <= 1 then
    raise exception 'Debe existir al menos un administrador activo' using errcode = 'P0001';
  end if;
  update public.store_members set active = p_active, updated_by = (select auth.uid()),
         pin_failed_attempts = case when p_active then 0 else pin_failed_attempts end,
         pin_locked_until = case when p_active then null else pin_locked_until end
   where id = m.id;
  perform private.log_audit(p_store_id, case when p_active then 'member.activate' else 'member.deactivate' end,
    'store_members', m.id::text, jsonb_build_object('user_id', m.user_id));
end;
$$;

create or replace function public.revoke_pos_device(p_store_id uuid, p_device_id uuid)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  perform private.require_permission(p_store_id, 'users.manage');
  update public.pos_devices set revoked_at = now(), revoked_by = (select auth.uid())
   where id = p_device_id and store_id = p_store_id and revoked_at is null;
  if not found then raise exception 'Equipo no encontrado o ya retirado' using errcode = 'P0002'; end if;
  perform private.log_audit(p_store_id, 'device.revoke', 'pos_devices', p_device_id::text);
end;
$$;

-- Contexto: cómo ingresó el usuario y si ya tiene código.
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
        'role_name', case when r.code = 'admin' and r.is_system then r.name when r.code like 'u\_%' then 'Usuario' else r.name end,
        'session_idle_minutes', coalesce(bs.session_idle_minutes, 15),
        'login_kind', m.login_kind,
        'is_owner', m.is_owner,
        'has_pin', m.pin_hash is not null,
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

-- =====================================================================
-- Funciones de servicio (solo la función pin-auth / admin-users, con service_role)
-- =====================================================================
create or replace function public.svc_register_device(p_user uuid, p_store uuid, p_token_hash text, p_name text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.svc_user_has_permission(p_user, p_store, 'users.manage') then
    raise exception 'Solo un administrador puede autorizar este equipo' using errcode = '42501';
  end if;
  insert into public.pos_devices (store_id, token_hash, name, created_by)
  values (p_store, p_token_hash, left(coalesce(nullif(btrim(p_name), ''), 'Equipo'), 60), p_user)
  returning id into v_id;
  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (p_store, p_user, 'device.register', 'pos_devices', v_id::text, jsonb_build_object('name', p_name));
  return jsonb_build_object('device_id', v_id, 'store_name', (select s.name from public.stores s where s.id = p_store));
end;
$$;

-- Perfiles que se muestran en el panel de un equipo autorizado.
create or replace function public.svc_device_profiles(p_token_hash text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare d public.pos_devices;
begin
  select * into d from public.pos_devices x where x.token_hash = p_token_hash and x.revoked_at is null;
  if not found then return null; end if;
  if not exists (select 1 from public.stores s where s.id = d.store_id and s.active) then return null; end if;
  update public.pos_devices set last_used_at = now() where id = d.id and (last_used_at is null or last_used_at < now() - interval '5 minutes');
  return jsonb_build_object(
    'store_id', d.store_id,
    'store_name', (select s.name from public.stores s where s.id = d.store_id),
    'logo_path', (select s.logo_path from public.stores s where s.id = d.store_id),
    'profiles', coalesce((
      select jsonb_agg(jsonb_build_object(
        'member_id', m.id, 'full_name', coalesce(nullif(p.full_name, ''), 'Usuario'),
        'is_admin', (r.code = 'admin' and r.is_system), 'is_owner', m.is_owner,
        'has_pin', m.pin_hash is not null,
        'locked_until', case when m.pin_locked_until > now() then m.pin_locked_until end)
        order by m.is_owner desc, (r.code = 'admin' and r.is_system) desc, p.full_name)
      from public.store_members m
      join public.profiles p on p.id = m.user_id
      join public.roles r on r.id = m.role_id
      where m.store_id = d.store_id and m.active), '[]'::jsonb));
end;
$$;

-- Verifica el código. No lanza error en código incorrecto: así el contador de
-- intentos se guarda (un error desharía el incremento).
create or replace function public.svc_pin_check(p_token_hash text, p_member_id uuid, p_pin text)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  d public.pos_devices;
  m public.store_members;
  v_email text;
  v_n integer;
  v_until timestamptz;
begin
  select * into d from public.pos_devices x where x.token_hash = p_token_hash and x.revoked_at is null;
  if not found then return jsonb_build_object('ok', false, 'reason', 'device'); end if;
  select * into m from public.store_members x where x.id = p_member_id and x.store_id = d.store_id for update;
  if not found or not m.active
     or not exists (select 1 from public.stores s where s.id = d.store_id and s.active) then
    return jsonb_build_object('ok', false, 'reason', 'member');
  end if;
  if m.pin_hash is null then return jsonb_build_object('ok', false, 'reason', 'no_pin'); end if;
  if m.pin_locked_until is not null and m.pin_locked_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', m.pin_locked_until,
                              'permanent', m.pin_locked_until = 'infinity'::timestamptz);
  end if;

  if p_pin ~ '^[0-9]{4}$' and extensions.crypt(p_pin, m.pin_hash) = m.pin_hash then
    update public.store_members set pin_failed_attempts = 0, pin_locked_until = null, last_login_at = now() where id = m.id;
    update public.pos_devices set last_used_at = now() where id = d.id;
    select u.email into v_email from auth.users u where u.id = m.user_id;
    insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
    values (d.store_id, m.user_id, 'member.pin_login', 'pos_devices', d.id::text, jsonb_build_object('device', d.name));
    return jsonb_build_object('ok', true, 'user_id', m.user_id, 'email', v_email);
  end if;

  v_n := m.pin_failed_attempts + 1;
  v_until := case when v_n >= 15 then 'infinity'::timestamptz
                  when v_n = 10 then now() + interval '30 minutes'
                  when v_n = 5 then now() + interval '5 minutes' end;
  update public.store_members set pin_failed_attempts = v_n, pin_locked_until = coalesce(v_until, pin_locked_until) where id = m.id;
  if v_until is not null then
    insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
    values (d.store_id, m.user_id, 'member.pin_locked', 'store_members', m.id::text,
            jsonb_build_object('attempts', v_n, 'device', d.name));
    return jsonb_build_object('ok', false, 'reason', 'locked', 'locked_until', v_until, 'permanent', v_until = 'infinity'::timestamptz);
  end if;
  return jsonb_build_object('ok', false, 'reason', 'wrong_pin', 'attempts_left', 5 - (v_n % 5));
end;
$$;

-- Alta de un usuario con código (la función admin-users crea antes su usuario de Auth).
create or replace function public.svc_create_pin_member(
  p_store uuid, p_user uuid, p_actor uuid, p_full_name text, p_pin text, p_admin boolean, p_permissions text[])
returns uuid
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_id uuid;
  v_err text := private.pin_is_valid(p_pin);
  v_seller uuid;
begin
  if not public.svc_user_has_permission(p_actor, p_store, 'users.manage') then
    raise exception 'El solicitante no tiene permiso users.manage' using errcode = '42501';
  end if;
  if v_err is not null then raise exception '%', v_err using errcode = '23514', hint = 'PIN_INVALID'; end if;
  -- Rol provisional; enseguida se le asignan sus permisos.
  select r.id into v_seller from public.roles r where r.store_id = p_store and r.code = 'seller' and r.is_system;
  if v_seller is null then
    select r.id into v_seller from public.roles r where r.store_id = p_store and r.code = 'admin' and r.is_system;
  end if;
  insert into public.store_members (store_id, user_id, role_id, created_by, login_kind)
  values (p_store, p_user, v_seller, p_actor, 'pin')
  returning id into v_id;
  insert into public.audit_logs (store_id, user_id, action, entity, entity_id, details)
  values (p_store, p_actor, 'member.create', 'store_members', v_id::text, jsonb_build_object('user_id', p_user, 'login', 'pin'));
  perform private.member_apply_access(p_store, v_id, p_actor, p_full_name, p_admin, p_permissions);
  perform private.member_set_pin(v_id, p_pin, p_actor);
  return v_id;
end;
$$;

-- Privilegios -------------------------------------------------------------
revoke all on function private.pin_is_valid(text) from public, anon, authenticated;
revoke all on function private.member_set_pin(uuid, text, uuid) from public, anon, authenticated;
revoke all on function private.member_apply_access(uuid, uuid, uuid, text, boolean, text[]) from public, anon, authenticated;
revoke all on function public.list_store_users(uuid) from public, anon;
revoke all on function public.set_member_pin(uuid, uuid, text) from public, anon;
revoke all on function public.unlock_member_pin(uuid, uuid) from public, anon;
revoke all on function public.save_member_access(uuid, uuid, text, boolean, text[]) from public, anon;
revoke all on function public.set_member_active(uuid, uuid, boolean) from public, anon;
revoke all on function public.revoke_pos_device(uuid, uuid) from public, anon;
grant execute on function public.list_store_users(uuid) to authenticated;
grant execute on function public.set_member_pin(uuid, uuid, text) to authenticated;
grant execute on function public.unlock_member_pin(uuid, uuid) to authenticated;
grant execute on function public.save_member_access(uuid, uuid, text, boolean, text[]) to authenticated;
grant execute on function public.set_member_active(uuid, uuid, boolean) to authenticated;
grant execute on function public.revoke_pos_device(uuid, uuid) to authenticated;
revoke all on function public.svc_register_device(uuid, uuid, text, text) from public, anon, authenticated;
revoke all on function public.svc_device_profiles(text) from public, anon, authenticated;
revoke all on function public.svc_pin_check(text, uuid, text) from public, anon, authenticated;
revoke all on function public.svc_create_pin_member(uuid, uuid, uuid, text, text, boolean, text[]) from public, anon, authenticated;
grant execute on function public.svc_register_device(uuid, uuid, text, text) to service_role;
grant execute on function public.svc_device_profiles(text) to service_role;
grant execute on function public.svc_pin_check(text, uuid, text) to service_role;
grant execute on function public.svc_create_pin_member(uuid, uuid, uuid, text, text, boolean, text[]) to service_role;
