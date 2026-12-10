-- A separate migration: a new enum value can't be used in the transaction that adds it.
alter type public.app_role add value if not exists 'guest';
