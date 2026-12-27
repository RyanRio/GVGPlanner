-- "The rotation is fine": an admin looked at a report with more damage than its rotation is calculated to do, and the rotation stays as
-- it is. It holds for the report as it was: a corrected one has a higher revision and is marked again.
create table public.gym_report_reviews (
  report_id uuid primary key references public.gym_battle_reports(id) on delete cascade,
  gym_id uuid not null default public.current_gym_id() references public.gyms(id) on delete cascade,
  challenge_id uuid not null references public.gym_challenges(id) on delete cascade,
  revision integer not null,
  reviewed_by uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index gym_report_reviews_challenge_idx on public.gym_report_reviews (challenge_id);
create index gym_report_reviews_gym_idx on public.gym_report_reviews (gym_id);

alter table public.gym_report_reviews enable row level security;
create policy "gym reads report reviews" on public.gym_report_reviews for select to authenticated
  using (gym_id = public.current_gym_id());
create policy "admins add report reviews" on public.gym_report_reviews for insert to authenticated
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin' and reviewed_by = auth.uid()
    and exists (select 1 from public.gym_battle_reports r join public.gym_challenges c on c.id = r.challenge_id
      where r.id = report_id and c.id = gym_report_reviews.challenge_id and c.gym_id = public.current_gym_id()));
create policy "admins change report reviews" on public.gym_report_reviews for update to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin')
  with check (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');
create policy "admins delete report reviews" on public.gym_report_reviews for delete to authenticated
  using (gym_id = public.current_gym_id() and public.current_profile_role() = 'admin');

revoke all on public.gym_report_reviews from anon, authenticated;
grant select, delete on public.gym_report_reviews to authenticated;
grant insert (report_id, challenge_id, revision) on public.gym_report_reviews to authenticated;
grant update (report_id, challenge_id, revision) on public.gym_report_reviews to authenticated;

notify pgrst, 'reload schema';
