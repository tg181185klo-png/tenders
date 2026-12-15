create extension if not exists pg_trgm;

create table if not exists public.tenders (
  id text primary key,
  ongoing boolean not null,
  themes text[] not null default '{}',
  source text not null,
  number text not null default '',
  buyer text not null default '',
  status text not null default '',
  theme text not null default '',
  winner_name text not null default '',
  announced_on date,
  amount_value numeric,
  haystack text not null default '',
  payload jsonb not null,
  synced_at timestamptz not null default now()
);

create index if not exists tenders_ongoing_idx on public.tenders (ongoing);
create index if not exists tenders_announced_idx on public.tenders (announced_on desc);
create index if not exists tenders_amount_idx on public.tenders (amount_value);
create index if not exists tenders_haystack_trgm_idx on public.tenders using gin (haystack gin_trgm_ops);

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
