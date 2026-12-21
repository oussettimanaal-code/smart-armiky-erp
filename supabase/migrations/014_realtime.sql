-- =====================================================================
-- Smart Armiky ERP v2 — 014 : notifications en temps réel
-- Ajoute la table notifications à la publication Realtime de Supabase
-- (la cloche se met à jour instantanément). Sans effet hors Supabase.
-- =====================================================================
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (select 1 from pg_publication_tables
                     where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications') then
    alter publication supabase_realtime add table public.notifications;
  end if;
end $$;
