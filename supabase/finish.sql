-- "סיימתי": when a job was finished, its final price and added materials, whether it was billed and whether it was paid.
alter table public.jobs
  add column if not exists finished_at timestamptz,
  add column if not exists final_price numeric(10,2),
  add column if not exists extras jsonb not null default '[]',
  add column if not exists billed_at timestamptz,
  add column if not exists paid_at date;
notify pgrst, 'reload schema';
