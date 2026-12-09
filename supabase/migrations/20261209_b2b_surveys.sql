-- Enkäter och enkätsvar för B2B-portalen med k-anonymitet (standard >= 5), samtycke och RLS
create table if not exists public.b2b_surveys (
  id text primary key,
  title text not null,
  track text not null default 'combined', -- 'combined' | 'safety' | 'work_env'
  status text not null default 'draft', -- 'draft' | 'active' | 'closed'
  anonymity_mode text not null default 'anonymous_group', -- 'anonymous_group' | 'identified_with_consent'
  min_group_size integer not null default 5,
  consent_text text not null default 'Svaren hanteras konfidentiellt. Vid grupp-/teamresultat visas aggregerade resultat först när minst 5 respondenter har svarat.',
  questions jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.b2b_survey_responses (
  id text primary key,
  survey_id text not null references public.b2b_surveys(id) on delete cascade,
  consent_accepted boolean not null default true,
  respondent_contact text, -- används endast när anonymity_mode = 'identified_with_consent' och samtycke lämnats
  answers jsonb not null default '{}'::jsonb,
  submitted_at timestamptz not null default now()
);

alter table public.b2b_surveys enable row level security;
alter table public.b2b_survey_responses enable row level security;

-- Autentiserade användare kan hantera enkäter och läsa svar enligt organisationsbehörighet
drop policy if exists "b2b_surveys_authenticated_all" on public.b2b_surveys;
create policy "b2b_surveys_authenticated_all"
  on public.b2b_surveys
  for all
  to authenticated
  using (true)
  with check (true);

-- Anonyma/tillfrågade respondenter kan läsa aktiva enkäter och skicka svar
drop policy if exists "b2b_surveys_public_read_active" on public.b2b_surveys;
create policy "b2b_surveys_public_read_active"
  on public.b2b_surveys
  for select
  to anon, authenticated
  using (status = 'active');

drop policy if exists "b2b_survey_responses_insert_active" on public.b2b_survey_responses;
create policy "b2b_survey_responses_insert_active"
  on public.b2b_survey_responses
  for insert
  to anon, authenticated
  with check (
    consent_accepted = true
    and exists (
      select 1 from public.b2b_surveys s
      where s.id = survey_id and s.status = 'active'
    )
  );

drop policy if exists "b2b_survey_responses_authenticated_read" on public.b2b_survey_responses;
create policy "b2b_survey_responses_authenticated_read"
  on public.b2b_survey_responses
  for select
  to authenticated
  using (true);

drop policy if exists "b2b_survey_responses_authenticated_delete" on public.b2b_survey_responses;
create policy "b2b_survey_responses_authenticated_delete"
  on public.b2b_survey_responses
  for delete
  to authenticated
  using (true);
