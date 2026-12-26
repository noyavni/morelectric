-- "רווח לכל עבודה": the material costs of each job, from supplier invoices or typed in: [{inv, name, date, amount}]
alter table public.jobs
  add column if not exists costs jsonb not null default '[]';
notify pgrst, 'reload schema';
