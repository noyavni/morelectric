-- Run once in Supabase: SQL Editor -> New query -> paste -> Run.

create table if not exists profiles (
  id uuid primary key references auth.users on delete cascade,
  name text not null,
  trade text,
  phone text,
  slug text unique not null,
  hours jsonb not null default '{"0":[8,18],"1":[8,18],"2":[8,18],"3":[8,18],"4":[8,18],"5":[8,13],"6":null}',
  colleagues jsonb not null default '[]',  -- [{id, name, trade, phone}] to hand jobs over to
  created_at timestamptz default now()
);

create table if not exists jobs (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references profiles on delete cascade,
  day date not null,
  start_time time not null,
  end_time time not null check (end_time > start_time),
  kind text not null check (kind in ('job','block','request')),
  status text not null check (status in ('pending','approved','declined','transferred')),
  all_day boolean not null default false,  -- part of a whole-day block (vacation, sick day)
  title text, client_name text, phone text, address text, note text,
  transferred_to jsonb,  -- {name, trade, phone} of the colleague who took the job
  price numeric(10,2), price_note text,  -- quote for the client
  quote_status text check (quote_status in ('sent','accepted','declined')),
  quote_token uuid not null default gen_random_uuid() unique,  -- the client's private link to the quote
  attachments jsonb not null default '[]',  -- [{path, type, name}] photos and videos the client uploaded
  category text check (category in ('fault','install','meeting')),  -- type of request: fault, installation, meeting
  morning jsonb,  -- the quote made in Morning: {id, number, url}
  created_at timestamptz default now()
);
create index if not exists jobs_owner_day on jobs (owner, day);

-- Upgrading a database made before colleagues existed (safe to run again).
alter table profiles add column if not exists colleagues jsonb not null default '[]';
alter table jobs add column if not exists transferred_to jsonb;
alter table jobs drop constraint if exists jobs_status_check;
alter table jobs add constraint jobs_status_check check (status in ('pending','approved','declined','transferred'));
alter table jobs add column if not exists price numeric(10,2);
alter table jobs add column if not exists price_note text;
alter table jobs add column if not exists quote_status text check (quote_status in ('sent','accepted','declined'));
alter table jobs add column if not exists quote_token uuid not null default gen_random_uuid() unique;
alter table jobs add column if not exists attachments jsonb not null default '[]';
alter table jobs add column if not exists category text check (category in ('fault','install','meeting'));
alter table jobs add column if not exists morning jsonb;
-- "סיימתי": when the job was finished, its final price (VAT included) and added materials [{name, qty, price}], when it was billed and paid
alter table jobs add column if not exists finished_at timestamptz, add column if not exists final_price numeric(10,2),
  add column if not exists extras jsonb not null default '[]', add column if not exists billed_at timestamptz, add column if not exists paid_at date;
-- material costs of the job, from supplier invoices or typed in: [{inv, name, date, amount}], VAT included
alter table jobs add column if not exists costs jsonb not null default '[]';

-- What the professional keeps about a client, keyed by phone digits: edited details, returning, favorite.
create table if not exists clients (
  owner uuid not null references profiles on delete cascade,
  phone_key text not null,
  name text, phone text, email text, city text, address text, note text,
  is_returning boolean not null default false,
  favorite boolean not null default false,  -- gets priority
  updated_at timestamptz default now(),
  primary key (owner, phone_key)
);
alter table clients add column if not exists email text;  -- for databases made before it existed
alter table clients enable row level security;
drop policy if exists own_clients on clients;
create policy own_clients on clients for all using (owner = auth.uid()) with check (owner = auth.uid());

-- Morning (Green Invoice) API keys. Row security is on with no policies, so the app in the browser can neither
-- read nor write them; only the 'morning' Edge Function (service role) does.
create table if not exists morning_keys (
  owner uuid primary key references profiles on delete cascade,
  key_id text not null, key_secret text not null, sandbox boolean not null default false,
  updated_at timestamptz default now()
);
alter table morning_keys enable row level security;

-- WhatsApp Business Platform (Meta Cloud API) access for automatic messages. Like morning_keys: row security on,
-- no policies, so only the 'whatsapp' Edge Function (service role) can read or write it.
create table if not exists whatsapp_keys (
  owner uuid primary key references profiles on delete cascade,
  phone_id text not null, token text not null, template text not null default 'job_transfer', lang text not null default 'he',
  phone text, name text, updated_at timestamptz default now()
);
alter table whatsapp_keys enable row level security;
-- Receipts from WhatsApp find the job by the message id
create index if not exists jobs_wamid on jobs ((transferred_to->>'wamid'));

-- Invoices that arrive by email (forwarded to the owner's private address) or are uploaded by hand.
-- Numbered by invoice date within each month and sent to the accountant month by month.
alter table profiles add column if not exists inbox_token text unique default replace(gen_random_uuid()::text, '-', '');
create table if not exists invoices (
  id uuid primary key default gen_random_uuid(),
  owner uuid not null references profiles on delete cascade,
  invoice_date date not null,
  date_checked boolean not null default false,  -- true once the date was read from the PDF or set by hand
  supplier text, subject text, amount numeric(12,2),
  file_path text not null, file_name text,
  source text not null default 'email' check (source in ('email','upload')),
  received_at timestamptz default now()
);
create index if not exists invoices_owner_date on invoices (owner, invoice_date);
-- Invoices pulled from Gmail by the owner's own Apps Script: one row per attachment, never twice.
alter table invoices add column if not exists source_key text;
alter table invoices add column if not exists topic text;
alter table invoices add column if not exists sender text;   -- the email address it came from
alter table invoices add column if not exists kind text;
alter table invoices add column if not exists email_date date;
alter table invoices add column if not exists tax_id text;
alter table invoices add column if not exists paid_at date;  -- when the owner paid it; empty = not paid yet
alter table invoices add column if not exists logo_hash text;  -- fingerprints of the logos in the PDF, to know the supplier by its logo  -- the supplier's ח.פ / ע.מ, read from the PDF
-- The owner's supplier list: by ח.פ (or by name), which category each supplier belongs to. Applied to all its files.
create table if not exists supplier_rules (
  owner uuid not null references profiles on delete cascade,
  key text not null,            -- 'id:513456789' or 'name:<name>'
  name text, topic text, kind text,
  updated_at timestamptz default now(),
  primary key (owner, key)
);
alter table supplier_rules enable row level security;
drop policy if exists own_supplier_rules on supplier_rules;
create policy own_supplier_rules on supplier_rules for all using (owner = auth.uid()) with check (owner = auth.uid());  -- the day the email arrived: an invoice can't be dated after it
alter table invoices add column if not exists usage jsonb;  -- what a bill says was used: {"kwh": 412, "m3": 18}
alter table invoices add column if not exists manual boolean not null default false;  -- set by hand: the smart sort leaves it alone     -- 'income' / 'expense' set by hand; otherwise guessed (חשבונית ירוקה = income)  -- set by hand; otherwise the app guesses it from the sender and subject
create unique index if not exists invoices_source_key on invoices (owner, source_key) where source_key is not null;
alter table invoices drop constraint if exists invoices_source_check;
alter table invoices add constraint invoices_source_check check (source in ('email','upload','gmail'));
create table if not exists invoice_months (  -- months already sent to the accountant
  owner uuid not null references profiles on delete cascade,
  month text not null,  -- 'YYYY-MM'
  sent_at timestamptz default now(),
  primary key (owner, month)
);
alter table invoices enable row level security;
alter table invoice_months enable row level security;
drop policy if exists own_invoices on invoices;
create policy own_invoices on invoices for all using (owner = auth.uid()) with check (owner = auth.uid());
drop policy if exists own_invoice_months on invoice_months;
create policy own_invoice_months on invoice_months for all using (owner = auth.uid()) with check (owner = auth.uid());

-- Each professional sees and changes only their own rows.
alter table profiles enable row level security;
alter table jobs enable row level security;
drop policy if exists own_profile on profiles;
create policy own_profile on profiles for all using (id = auth.uid()) with check (id = auth.uid());
drop policy if exists own_jobs on jobs;
create policy own_jobs on jobs for all using (owner = auth.uid()) with check (owner = auth.uid());

-- Live updates for the owner's calendar.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'jobs') then
    alter publication supabase_realtime add table jobs;
  end if;
end $$;

-- Public booking page: three functions that clients may call without logging in.
-- They expose only the name, working hours and taken times, never other clients' details.
create or replace function public_profile(p_slug text)
returns table (name text, trade text, hours jsonb)
language sql security definer set search_path = public stable as $$
  select name, trade, hours from profiles where slug = p_slug
$$;

create or replace function public_busy(p_slug text, p_from date, p_to date)
returns table (day date, start_time time, end_time time)
language sql security definer set search_path = public stable as $$
  select j.day, j.start_time, j.end_time from jobs j join profiles p on p.id = j.owner
  where p.slug = p_slug and j.status not in ('declined','transferred') and j.day between p_from and p_to
$$;

drop function if exists book_request(text, date, time, time, text, text, text, text);
drop function if exists book_request(text, date, time, time, text, text, text, text, jsonb);
create or replace function book_request(p_slug text, p_day date, p_start time, p_end time, p_name text, p_phone text, p_address text, p_note text,
                                        p_files jsonb default '[]', p_category text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare v_owner uuid; v_hours jsonb; v_span jsonb; v_id uuid;
begin
  select id, hours into v_owner, v_hours from profiles where slug = p_slug;
  if v_owner is null then raise exception 'not found'; end if;
  -- the day must be ahead (times are Israel time) and within the next month
  if (p_day + p_start) < (now() at time zone 'Asia/Jerusalem') or p_day > current_date + 31
     or p_end <= p_start or p_end - p_start > interval '4 hours' then raise exception 'out of range'; end if;
  -- the hours must fall inside that weekday's working hours, e.g. hours->'0' = [8,18] for Sunday
  v_span := v_hours -> (extract(dow from p_day)::int)::text;
  if v_span is null or jsonb_typeof(v_span) <> 'array'
     or p_start < time '00:00' + (v_span->>0)::numeric * interval '1 hour'
     or p_end   > time '00:00' + (v_span->>1)::numeric * interval '1 hour' then raise exception 'closed'; end if;
  if length(coalesce(p_name,'')) = 0 or length(regexp_replace(coalesce(p_phone,''), '\D', '', 'g')) < 9 then raise exception 'missing details'; end if;
  -- lock the owner's row so two clients can't grab the same hour at once
  perform 1 from profiles where id = v_owner for update;
  if exists (select 1 from jobs where owner = v_owner and day = p_day and status not in ('declined','transferred')
             and p_start < end_time and start_time < p_end) then
    raise exception 'taken';
  end if;
  -- photos and videos: at most 5, each already uploaded under this professional's folder
  if jsonb_typeof(coalesce(p_files, '[]')) <> 'array' or jsonb_array_length(coalesce(p_files, '[]')) > 5
     or exists (select 1 from jsonb_array_elements(coalesce(p_files, '[]')) f
                where f->>'path' not like p_slug || '/%' or f->>'path' like '%..%') then raise exception 'bad files'; end if;
  if p_category is not null and p_category not in ('fault','install','meeting') then raise exception 'bad category'; end if;
  insert into jobs (owner, day, start_time, end_time, kind, status, client_name, phone, address, note, attachments, category)
  values (v_owner, p_day, p_start, p_end, 'request', 'pending', left(p_name,80), left(p_phone,20), left(p_address,160), left(p_note,500),
          coalesce(p_files, '[]'), p_category)
  returning id into v_id;
  return v_id;
end $$;

-- Quote page: the client opens a private link (quote_token) and approves or declines the price.
create or replace function public_quote(p_token uuid)
returns table (business text, trade text, phone text, day date, start_time time, end_time time,
               client_name text, address text, price numeric, price_note text, quote_status text, status text)
language sql security definer set search_path = public stable as $$
  select p.name, p.trade, p.phone, j.day, j.start_time, j.end_time, split_part(j.client_name, ' ', 1), j.address,
         j.price, j.price_note, j.quote_status, j.status
  from jobs j join profiles p on p.id = j.owner
  where j.quote_token = p_token and j.quote_status is not null
$$;

create or replace function quote_respond(p_token uuid, p_accept boolean)
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  update jobs set quote_status = case when p_accept then 'accepted' else 'declined' end
  where quote_token = p_token and quote_status = 'sent' and status in ('pending','approved')
  returning quote_status into v;
  if v is null then raise exception 'not open'; end if;
  return v;
end $$;

-- Handing a job to a colleague: the colleague gets a private link (transferred_to->>'token').
-- Opening it marks the message as seen; the colleague accepts or declines, and the owner sees the answer.
-- The client's name and phone are shown to the colleague only after accepting.
create or replace function public_transfer(p_token text)
returns table (business text, owner_phone text, colleague text, day date, start_time time, end_time time,
               what text, note text, address text, client_name text, client_phone text, state text, status text)
language plpgsql security definer set search_path = public as $$
begin
  update jobs set transferred_to = transferred_to || jsonb_build_object('state', 'seen', 'seenAt', now())
  where transferred_to->>'token' = p_token and coalesce(transferred_to->>'state', 'sent') = 'sent';
  return query
  select p.name, p.phone, j.transferred_to->>'name', j.day, j.start_time, j.end_time,
         coalesce(nullif(j.title, ''), j.note), case when nullif(j.title, '') is not null then j.note end, j.address,
         case when j.transferred_to->>'state' = 'accepted' then j.client_name end,
         case when j.transferred_to->>'state' = 'accepted' then j.phone end,
         j.transferred_to->>'state', j.status
  from jobs j join profiles p on p.id = j.owner
  where j.transferred_to->>'token' = p_token;
end $$;

create or replace function transfer_respond(p_token text, p_accept boolean, p_note text default '')
returns text language plpgsql security definer set search_path = public as $$
declare v text;
begin
  update jobs set
    transferred_to = transferred_to || jsonb_build_object('state', case when p_accept then 'accepted' else 'declined' end,
                     'answeredAt', now(), 'note', left(coalesce(p_note, ''), 300), 'ack', false),
    status = case when p_accept then 'transferred' else status end
  where transferred_to->>'token' = p_token and coalesce(transferred_to->>'state', 'sent') in ('sent', 'seen')
    and status in ('pending', 'approved')
  returning transferred_to->>'state' into v;
  if v is null then raise exception 'not open'; end if;
  return v;
end $$;

grant execute on function public_transfer(text), transfer_respond(text, boolean, text) to anon, authenticated;

grant execute on function public_profile(text), public_busy(text, date, date),
  book_request(text, date, time, time, text, text, text, text, jsonb, text),
  public_quote(uuid), quote_respond(uuid, boolean) to anon, authenticated;

-- Photos and videos from clients: a private bucket. Clients (not logged in) may only add files under a real
-- professional's folder (<slug>/...); the professional may view and delete only files attached to their own jobs.
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('attachments', 'attachments', false, 52428800, array['image/*', 'video/*'])
    on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    drop policy if exists attachments_upload on storage.objects;
    create policy attachments_upload on storage.objects for insert to anon, authenticated
      with check (bucket_id = 'attachments' and exists (select 1 from public.profiles p where p.slug = (storage.foldername(name))[1]));
    drop policy if exists attachments_read on storage.objects;
    create policy attachments_read on storage.objects for select to authenticated
      using (bucket_id = 'attachments' and exists (select 1 from public.jobs j where j.owner = auth.uid()
             and j.attachments @> jsonb_build_array(jsonb_build_object('path', name))));
    drop policy if exists attachments_delete on storage.objects;
    create policy attachments_delete on storage.objects for delete to authenticated
      using (bucket_id = 'attachments' and exists (select 1 from public.jobs j where j.owner = auth.uid()
             and j.attachments @> jsonb_build_array(jsonb_build_object('path', name))));
  end if;
end $$;

-- Invoice PDFs: a private bucket, one folder per professional (<owner id>/...).
do $$ begin
  if exists (select 1 from pg_namespace where nspname = 'storage') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    values ('invoices', 'invoices', false, 20971520, array['application/pdf'])
    on conflict (id) do nothing;
    drop policy if exists invoices_own on storage.objects;
    create policy invoices_own on storage.objects for all to authenticated
      using (bucket_id = 'invoices' and (storage.foldername(name))[1] = auth.uid()::text)
      with check (bucket_id = 'invoices' and (storage.foldername(name))[1] = auth.uid()::text);
  end if;
end $$;
