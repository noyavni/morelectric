-- Store prices for comparing supplier invoices by catalogue number (מק"ט). Run once; safe to run again.
create table if not exists price_points (
  id text primary key,
  owner uuid not null references profiles on delete cascade,
  sku text not null,                                   -- catalogue number, upper case, no spaces or dashes
  store text not null,
  title text,
  price numeric(10,2) not null check (price > 0),      -- a real price only
  vat text not null check (vat in ('incl','excl')),    -- the price as published: including VAT or before VAT
  url text,
  checked_at timestamptz not null default now()
);
create index if not exists price_points_owner_sku on price_points (owner, sku);
alter table price_points enable row level security;
drop policy if exists price_points_own on price_points;
create policy price_points_own on price_points for all using (owner = auth.uid()) with check (owner = auth.uid());
