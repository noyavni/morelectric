-- When the owner paid an invoice (empty = not paid yet). Safe to run more than once.
alter table public.invoices add column if not exists paid_at date;
notify pgrst, 'reload schema';
