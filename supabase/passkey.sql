-- Sign in with Face ID / fingerprint (passkeys). Run once; safe to run again. Server only: no policies, so the browser cannot read them.
create table if not exists passkeys (
  id text primary key,                                  -- the credential id the phone made
  owner uuid not null references auth.users on delete cascade,
  public_key text not null,                             -- public key only; the private key never leaves the phone
  counter bigint not null default 0,
  transports text[],
  device text,
  created_at timestamptz default now(),
  last_used timestamptz
);
alter table passkeys enable row level security;

create table if not exists passkey_challenges (         -- one-time challenges, kept up to 5 minutes
  challenge text primary key,
  kind text not null check (kind in ('register','login')),
  owner uuid references auth.users on delete cascade,
  created_at timestamptz default now()
);
alter table passkey_challenges enable row level security;
