-- =====================================================================
-- Teléfono como lector de la computadora (canal privado en vivo)
--
-- La computadora muestra un QR con un código de enlace; el teléfono lo lee y
-- ambos se unen al canal «scan:<negocio>:<código>». Por ese canal solo viajan
-- los códigos leídos y avisos de conexión: no se guarda nada.
--
-- Solo pueden escuchar y enviar en ese canal los usuarios activos del mismo
-- negocio (el negocio va en el nombre del canal y se verifica aquí). Cualquier
-- otro canal privado queda cerrado.
-- =====================================================================

create or replace function private.scan_link_allowed(p_topic text)
returns boolean
language plpgsql stable security definer set search_path = ''
as $$
begin
  if p_topic is null or p_topic !~ '^scan:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:[A-Z2-9]{6}$' then
    return false;
  end if;
  return private.is_member(split_part(p_topic, ':', 2)::uuid);
end;
$$;
revoke all on function private.scan_link_allowed(text) from public, anon;
grant execute on function private.scan_link_allowed(text) to authenticated;

-- Políticas del canal (solo existen en Supabase; la base local de pruebas no tiene «realtime»).
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute $p$create policy scan_link_receive on realtime.messages for select to authenticated
      using (realtime.messages.extension = 'broadcast' and (select private.scan_link_allowed((select realtime.topic()))))$p$;
    execute $p$create policy scan_link_send on realtime.messages for insert to authenticated
      with check (realtime.messages.extension = 'broadcast' and (select private.scan_link_allowed((select realtime.topic()))))$p$;
  end if;
end $$;
