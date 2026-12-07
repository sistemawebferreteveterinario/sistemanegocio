-- =====================================================================
-- Mantener activo el proyecto en el plan gratuito de Supabase.
-- Supabase pausa los proyectos gratuitos tras 7 días sin actividad. Una acción
-- programada de GitHub llama a public.keepalive() varias veces por semana: hace
-- una consulta y una escritura real en la base de datos (no solo «ping» HTTP).
--  * Se puede llamar sin sesión (con la clave publicable) y no devuelve datos
--    del negocio: solo la hora del último latido.
--  * Escribe como mucho una vez cada 10 minutos, aunque la llamen muchas veces.
-- =====================================================================

create table private.heartbeat (
  id        smallint primary key default 1 check (id = 1),
  last_ping timestamptz not null default now(),
  pings     bigint not null default 0
);
insert into private.heartbeat (id) values (1);

create or replace function public.keepalive()
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  v_last timestamptz;
begin
  update private.heartbeat set last_ping = now(), pings = pings + 1
   where id = 1 and last_ping < now() - interval '10 minutes'
  returning last_ping into v_last;
  if v_last is null then select h.last_ping into v_last from private.heartbeat h where h.id = 1; end if;
  return jsonb_build_object('ok', true, 'last_ping', v_last);
end;
$$;

revoke all on function public.keepalive() from public;
grant execute on function public.keepalive() to anon, authenticated;
