-- Optimistic conflicts are application conflicts, not retryable serialization
-- failures. PostgREST retries 40001, which can leave a stale save spinning.
-- PT409 produces an immediate HTTP 409 while retaining the same error message.
do $$
declare signature text; definition text;
begin
  foreach signature in array array['public.save_battle_plan(uuid,integer,jsonb)', 'public.record_battle_report(uuid,uuid,integer,jsonb)'] loop
    definition := pg_get_functiondef(signature::regprocedure);
    if position('40001' in definition) = 0 then raise exception 'Expected conflict guard missing in %', signature; end if;
    execute replace(definition, '''40001''', '''PT409''');
  end loop;
end $$;
