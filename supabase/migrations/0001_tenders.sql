create table if not exists public.tenders (
  id text primary key,
  ongoing boolean not null,
  themes text[] not null default '{}',
  source text not null,
  payload jsonb not null,
  synced_at timestamptz not null default now()
);

create index if not exists tenders_ongoing_idx on public.tenders (ongoing);
create index if not exists tenders_themes_idx on public.tenders using gin (themes);

alter table public.tenders enable row level security;

revoke all on table public.tenders from public, anon, authenticated;
grant usage on schema public to anon, authenticated, service_role;
grant select on table public.tenders to anon, authenticated;
grant all on table public.tenders to service_role;

drop policy if exists "Public can read tenders" on public.tenders;
create policy "Public can read tenders"
  on public.tenders
  for select
  to anon, authenticated
  using (true);
