-- =====================================================================
-- Solo el administrador cambia códigos, nombres y teléfonos
--
-- Antes cualquier usuario podía cambiar su propio código de 4 números, su
-- nombre y su teléfono desde «Mi perfil». Ahora:
--   · Código: solo quien gestiona usuarios (administrador). Un administrador
--     puede cambiar el suyo; el del administrador principal solo él mismo.
--   · Nombre y teléfono: solo por la función save_member_profile, que exige
--     gestionar usuarios. Se quita el permiso de editar la tabla directamente.
-- =====================================================================

create or replace function public.set_member_pin(p_store_id uuid, p_member_id uuid, p_pin text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare m public.store_members;
begin
  select * into m from public.store_members where id = p_member_id and store_id = p_store_id;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  if not private.has_permission(p_store_id, 'users.manage') then
    raise exception 'Solo el administrador puede cambiar los códigos de acceso' using errcode = '42501';
  end if;
  if m.user_id <> (select auth.uid()) and m.is_owner then
    raise exception 'Solo el administrador principal puede cambiar su propio código' using errcode = '42501';
  end if;
  perform private.member_set_pin(m.id, p_pin, (select auth.uid()));
end;
$$;

-- Nombre y teléfono de un usuario del negocio (incluido uno mismo, si es administrador).
create or replace function public.save_member_profile(p_store_id uuid, p_member_id uuid, p_full_name text, p_phone text)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
declare
  m public.store_members;
  v_name text := btrim(coalesce(p_full_name, ''));
  v_phone text := nullif(btrim(coalesce(p_phone, '')), '');
begin
  perform private.require_permission(p_store_id, 'users.manage');
  select * into m from public.store_members where id = p_member_id and store_id = p_store_id;
  if not found then raise exception 'Usuario no encontrado' using errcode = 'P0002'; end if;
  if m.user_id <> (select auth.uid()) and m.is_owner then
    raise exception 'Solo el administrador principal puede cambiar sus propios datos' using errcode = '42501';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Escriba el nombre (2 a 120 letras)' using errcode = '23514';
  end if;
  if v_phone is not null and (length(v_phone) > 40 or v_phone !~ '^[0-9+()\s-]+$') then
    raise exception 'Teléfono no válido: use solo números y símbolos telefónicos' using errcode = '23514';
  end if;
  update public.profiles set full_name = v_name, phone = v_phone where id = m.user_id;
  perform private.log_audit(p_store_id, 'member.profile', 'store_members', m.id::text, jsonb_build_object('user_id', m.user_id));
end;
$$;

revoke all on function public.save_member_profile(uuid, uuid, text, text) from public, anon;
grant execute on function public.save_member_profile(uuid, uuid, text, text) to authenticated;

-- Nadie edita su perfil directamente desde la aplicación.
drop policy if exists profiles_update_own on public.profiles;
revoke update on public.profiles from authenticated;

-- La lista de usuarios incluye el teléfono para que el administrador lo edite.
create or replace function public.list_store_users(p_store_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_permission(p_store_id, 'users.manage');
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'member_id', m.id, 'user_id', m.user_id, 'full_name', coalesce(nullif(p.full_name, ''), 'Sin nombre'),
      'email', case when m.login_kind = 'email' then p.email end, 'phone', p.phone,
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
