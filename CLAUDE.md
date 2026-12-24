# MOR ELECTRIC: working rules

## Supabase database: always ask first
- Before running **any** SQL command on Supabase (reads too), show the owner the exact command and wait for their approval.
- Never change anything in the database (data, tables, functions, policies, storage, Edge Functions, secrets, branches) without the owner's explicit approval for that specific change.
- An approval covers only the command that was shown. A new or changed command needs a new approval.

## Secrets
- The repository is public: never commit keys or tokens. Only publishable (`sb_publishable_…`) keys belong in `.env.production`.
- Never ask for or accept the Supabase `service_role` / `sb_secret` keys, the Morning secret or the WhatsApp token in chat.
