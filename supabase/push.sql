-- Push notifications (new requests, accepted quotes). Run once; safe to run again.
alter table profiles add column if not exists last_seen timestamptz;      -- the owner last opened the app
alter table profiles add column if not exists last_req_push timestamptz;  -- last "new requests" notification
alter table jobs add column if not exists quote_pushed_at timestamptz;    -- "quote accepted" notification sent

create table if not exists push_subs (                    -- the owner's phones and computers
  endpoint text primary key,
  owner uuid not null references profiles on delete cascade,
  sub jsonb not null,
  created_at timestamptz default now()
);
alter table push_subs enable row level security;
drop policy if exists push_subs_own on push_subs;
create policy push_subs_own on push_subs for all using (owner = auth.uid()) with check (owner = auth.uid());

create table if not exists push_state (                   -- server only: no policy, so the browser cannot read it
  id int primary key check (id = 1),
  vapid_public text, vapid_private text, last_run timestamptz
);
alter table push_state enable row level security;

-- every 2 minutes: check for new requests and accepted quotes
create extension if not exists pg_cron;
create extension if not exists pg_net;
select cron.schedule('mor-push', '*/2 * * * *', $$
  select net.http_post(url := 'https://vrskomecyewrsqwsuolc.supabase.co/functions/v1/push',
                       body := '{"action":"tick"}'::jsonb, headers := '{"Content-Type":"application/json"}'::jsonb)
$$);
