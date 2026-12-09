-- Parte del dueño: un % de la ganancia del día que se aparta primero,
-- antes de restar lo sacado de caja y los salarios. Solo lo ve el administrador.
alter table public.business_settings
  add column if not exists owner_cut_percent numeric(5,2) not null default 15
  check (owner_cut_percent >= 0 and owner_cut_percent <= 100);
grant update (owner_cut_percent) on public.business_settings to authenticated;
