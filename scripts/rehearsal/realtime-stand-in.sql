-- What the migrations and functions use of Supabase Realtime, for a local database without it (local-supabase.sh). Nothing is sent to anyone.
create schema if not exists realtime;
create table if not exists realtime.messages (id uuid default gen_random_uuid(), topic text, extension text, payload jsonb, event text, private boolean, updated_at timestamp default now(), inserted_at timestamp default now());
alter table realtime.messages enable row level security;
create or replace function realtime.topic() returns text language sql stable as $$ select nullif(current_setting('realtime.topic', true), '') $$;
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void language sql as $$
  insert into realtime.messages (payload, event, topic, private, extension) values (payload, event, topic, private, 'broadcast') $$;
grant all on schema realtime to postgres;
grant all on realtime.messages to postgres;
alter table realtime.messages owner to postgres;
grant usage on schema realtime to authenticated, service_role, anon;
grant select, insert on realtime.messages to authenticated;
