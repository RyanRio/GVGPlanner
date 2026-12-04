-- A scheduled ping quotes the plan as it was when /gvg plan ran. When the plan is saved again
-- (its version goes up), drop the challenge's pending pings so nobody is pinged with an old plan.
alter table public.gym_discord_scheduled_pings drop constraint gym_discord_scheduled_pings_status_check;
alter table public.gym_discord_scheduled_pings add constraint gym_discord_scheduled_pings_status_check
  check (status in ('pending','sending','sent','skipped','replaced','outdated','expired','failed'));

create function public.drop_scheduled_pings_on_plan_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.gym_discord_scheduled_pings set status = 'outdated', finished_at = now()
    where challenge_id = new.challenge_id and status = 'pending';
  return new;
end $$;
revoke all on function public.drop_scheduled_pings_on_plan_change() from public, anon, authenticated;

create trigger gym_battle_plans_drop_scheduled_pings
  after update of version on public.gym_battle_plans
  for each row when (new.version is distinct from old.version)
  execute function public.drop_scheduled_pings_on_plan_change();
