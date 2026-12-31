-- AA- Recruiting Copilot database (Supabase / Postgres). Safe to run more than once.
-- Supabase -> SQL Editor -> paste this file -> Run.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- settings
create table if not exists settings (key text primary key, value text not null default '', note text);
insert into settings (key, value, note) values
  ('test_recipient', '', 'While testing, EVERY email (candidates and clients) goes to this inbox instead. Leave empty only when going live.'),
  ('alert_email', '', 'Where alerts go if Slack is down'),
  ('slack_channel', '#aa-recruiting', 'Channel for JD approvals, shortlists and alerts (invite the bot to it)'),
  ('recruiter_slack_ids', '', 'Slack user ids allowed to click Approve, comma separated (empty = anyone in the channel)'),
  ('recruiter_name', 'Sam', 'Name used to sign emails'),
  ('agency_name', 'AA Remote Talent', 'Agency name used in emails'),
  ('portal_url', '', 'Your live portal link, e.g. https://aa-recruiting-copilot.vercel.app'),
  ('gemini_model', 'gemini-2.5-flash', 'Gemini model for reading CVs, writing JDs and understanding questions'),
  ('ghl_api_base', 'https://services.leadconnectorhq.com', 'GoHighLevel API address'),
  ('ghl_location_id', '', 'GoHighLevel sandbox Location ID'),
  ('ghl_pipeline_name', 'AA-Candidate Pipeline', 'GoHighLevel pipeline for approved candidates'),
  ('ghl_sync_url', '', 'Inbound Webhook URL of the GHL workflow "AA-RC Sync from n8n". Keep it private.'),
  ('ghl_inbound_secret', '', 'Shared secret: GHL workflow "AA-RC Stage changed -> n8n" sends it, n8n checks it. Keep it private.'),
  ('timezone', 'Asia/Beirut', 'Time zone for dates in messages'),
  ('outreach_days', '0,2,5', 'Outreach emails: days after approval for email 1, 2 and 3'),
  ('no_response_days', '4', 'Days after the last email before a silent candidate moves to Closed - No Response'),
  ('slack_signing_secret', '', 'Slack app -> Basic Information -> Signing Secret. Proves button clicks really come from Slack. Never show this row on screen.'),
  ('slack_api_base', 'https://slack.com/api', 'Slack API address'),
  ('gemini_api_base', 'https://generativelanguage.googleapis.com/v1beta', 'Gemini API address')
on conflict (key) do nothing;

create or replace view app_settings as
select
  max(value) filter (where key = 'test_recipient') as test_recipient,
  max(value) filter (where key = 'alert_email') as alert_email,
  max(value) filter (where key = 'slack_channel') as slack_channel,
  max(value) filter (where key = 'recruiter_slack_ids') as recruiter_slack_ids,
  max(value) filter (where key = 'recruiter_name') as recruiter_name,
  max(value) filter (where key = 'agency_name') as agency_name,
  max(value) filter (where key = 'portal_url') as portal_url,
  max(value) filter (where key = 'gemini_model') as gemini_model,
  max(value) filter (where key = 'ghl_api_base') as ghl_api_base,
  max(value) filter (where key = 'ghl_location_id') as ghl_location_id,
  max(value) filter (where key = 'ghl_pipeline_name') as ghl_pipeline_name,
  max(value) filter (where key = 'timezone') as timezone,
  max(value) filter (where key = 'outreach_days') as outreach_days,
  max(value) filter (where key = 'no_response_days') as no_response_days,
  max(value) filter (where key = 'slack_signing_secret') as slack_signing_secret,
  max(value) filter (where key = 'slack_api_base') as slack_api_base,
  max(value) filter (where key = 'gemini_api_base') as gemini_api_base,
  max(value) filter (where key = 'ghl_sync_url') as ghl_sync_url,
  max(value) filter (where key = 'ghl_inbound_secret') as ghl_inbound_secret
from settings;

-- ---------------------------------------------------------------- events (dedupe of webhooks)
create table if not exists events (
  event_key text primary key,
  kind text not null,
  payload jsonb,
  first_seen_at timestamptz not null default now(),
  times_seen int not null default 1
);

-- ---------------------------------------------------------------- CVs
create table if not exists candidates (
  id uuid primary key default gen_random_uuid(),
  full_name text not null,
  name_key text,
  emails text[] not null default '{}',
  phone_keys text[] not null default '{}',
  linkedin text,
  city text,
  country text,
  active_version_id uuid,
  ghl_contact_id text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists candidates_emails on candidates using gin (emails);
create index if not exists candidates_phones on candidates using gin (phone_keys);
create index if not exists candidates_name on candidates (name_key);

create table if not exists cv_files (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  file_hash text not null,                    -- the exact same file again is recorded as a duplicate, not read twice
  mime text,
  size_bytes int,
  received_at timestamptz not null default now(),
  status text not null default 'received'
    check (status in ('received','processed','unreadable','failed')),
  outcome text check (outcome in ('new','updated','duplicate','older_version','unreadable','failed')),
  outcome_note text,
  read_method text,                           -- docx | pdf_text | ocr
  text_chars int,
  problem text,
  candidate_id uuid references candidates(id),
  version_id uuid,
  processed_at timestamptz
);

create index if not exists cv_files_hash on cv_files (file_hash);

create table if not exists cv_versions (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id) on delete cascade,
  file_id uuid references cv_files(id),
  file_name text not null,
  cv_date text,                               -- 'YYYY-MM' printed on the CV, or null
  received_at timestamptz not null default now(),
  signature text not null,                    -- same jobs (company + start) = same CV
  profile jsonb not null,
  cv_text text not null,
  read_by_ocr boolean not null default false,
  is_active boolean not null default false,
  replaced_by uuid,
  created_at timestamptz not null default now()
);
create index if not exists cv_versions_active on cv_versions (candidate_id) where is_active;

-- ---------------------------------------------------------------- roles, shortlists, pipeline
create table if not exists roles (
  id uuid primary key default gen_random_uuid(),
  slug text not null,
  title text not null,
  client_company text,
  client_email text,
  transcript_file text,
  transcript_hash text not null unique,       -- the same call notes twice = one role
  transcript text not null,
  jd jsonb not null,
  requirements jsonb not null default '[]',
  understood text,
  warnings jsonb not null default '[]',
  status text not null default 'jd_pending' check (status in ('jd_pending','open','rejected','filled','closed')),
  approval_token text not null default encode(gen_random_bytes(12), 'hex'),
  slack_channel text, slack_ts text,
  shortlist_ts text,
  approved_by text, approved_at timestamptz,
  rejected_by text, rejected_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists shortlist_items (
  id uuid primary key default gen_random_uuid(),
  role_id uuid not null references roles(id) on delete cascade,
  candidate_id uuid not null references candidates(id),
  version_id uuid,
  rank int not null,
  score int not null,
  label text not null,                       -- strong | close
  reason1 text not null,
  reason2 text not null,
  cv_label text not null,                    -- the CV file it came from
  status text not null default 'proposed' check (status in ('proposed','approved','skipped')),
  approval_token text not null default encode(gen_random_bytes(12), 'hex'),
  decided_by text, decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (role_id, candidate_id)
);

create table if not exists pipeline (
  id uuid primary key default gen_random_uuid(),
  candidate_id uuid not null references candidates(id),
  role_id uuid not null references roles(id),
  stage text not null default 'Outreach Approved',
  ghl_contact_id text,
  ghl_opportunity_id text,
  to_email text,
  replied_at timestamptz,
  stage_changed_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (candidate_id, role_id)
);

-- ---------------------------------------------------------------- outbox (every email waits here first)
create table if not exists messages (
  id bigserial primary key,
  pipeline_id uuid references pipeline(id),
  role_id uuid references roles(id),
  kind text not null,                        -- client_jd | outreach_1 | outreach_2 | outreach_3
  to_email text not null,
  subject text not null,
  body_html text not null,
  send_at timestamptz not null default now(),
  status text not null default 'pending' check (status in ('pending','sending','sent','failed','cancelled')),
  dedupe_key text not null unique,
  attempts int not null default 0,
  claimed_at timestamptz, sent_at timestamptz,
  sent_to text, sent_subject text,
  gmail_id text, thread_id text,
  last_error text, cancel_reason text, cancelled_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists messages_due on messages (send_at) where status = 'pending';
create index if not exists messages_thread on messages (thread_id);

-- ---------------------------------------------------------------- log tables
create table if not exists ask_log (
  id bigserial primary key, asked_at timestamptz not null default now(),
  source text not null, asked_by text, question text not null, understood text, result jsonb
);
create table if not exists test_runs (
  id bigserial primary key, run_at timestamptz not null default now(),
  score int not null, total int not null, details jsonb not null
);
create table if not exists alerts (
  alert_key text primary key, level text not null default 'warn', title text not null, details text,
  created_at timestamptz not null default now()
);
create table if not exists activity (
  id bigserial primary key, at timestamptz not null default now(),
  role_id uuid, candidate_id uuid, text text not null
);
create table if not exists heartbeats (name text primary key, last_run_at timestamptz not null default now());

-- ---------------------------------------------------------------- ingest one read CV (atomic)
-- p: { file_id, file_name, received_at, read_by_ocr, text, profile: {full_name, name_key, email, phone_key,
--      linkedin, city, country, cv_date, signature, ...} }
-- Decides: new person | updated CV (replaces the old one) | duplicate | older version (kept, not used).
create or replace function ingest_cv(p jsonb) returns jsonb language plpgsql as $$
declare
  pr jsonb := p->'profile';
  v_email text := nullif(lower(pr->>'email'), '');
  v_phone text := nullif(pr->>'phone_key', '');
  v_name text := nullif(pr->>'name_key', '');
  v_link text := nullif(lower(pr->>'linkedin'), '');
  v_city text := nullif(lower(pr->>'city'), '');
  v_date text := nullif(pr->>'cv_date', '');
  v_received timestamptz := coalesce((p->>'received_at')::timestamptz, now());
  c candidates;
  act cv_versions;
  matched_by text;
  v_id uuid;
  v_outcome text;
  v_note text;
begin
  perform pg_advisory_xact_lock(424242);     -- one CV at a time: two copies arriving together can't both be "new"

  select * into c from candidates where v_email is not null and v_email = any(emails) limit 1;
  if found then matched_by := 'email'; end if;
  if c.id is null and v_phone is not null then
    select * into c from candidates where v_phone = any(phone_keys) limit 1;
    if found then matched_by := 'phone'; end if;
  end if;
  if c.id is null and v_name is not null and (v_link is not null or v_city is not null) then
    select cd.* into c from candidates cd
    where cd.name_key = v_name and ((v_link is not null and lower(cd.linkedin) = v_link) or (v_city is not null and lower(cd.city) = v_city))
    limit 1;
    if found then matched_by := 'name + ' || case when v_link is not null then 'LinkedIn' else 'city' end; end if;
  end if;

  if c.id is null then
    insert into candidates (full_name, name_key, emails, phone_keys, linkedin, city, country)
    values (pr->>'full_name', v_name, coalesce(array_remove(array[v_email], null), '{}'), coalesce(array_remove(array[v_phone], null), '{}'),
            pr->>'linkedin', pr->>'city', pr->>'country')
    returning * into c;
    insert into cv_versions (candidate_id, file_id, file_name, cv_date, received_at, signature, profile, cv_text, read_by_ocr, is_active)
    values (c.id, (p->>'file_id')::uuid, p->>'file_name', v_date, v_received, pr->>'signature', pr, p->>'text', coalesce((p->>'read_by_ocr')::boolean, false), true)
    returning id into v_id;
    update candidates set active_version_id = v_id where id = c.id;
    v_outcome := 'new'; v_note := 'New candidate';
  else
    -- remember every email / phone this person has used
    update candidates set
      emails = case when v_email is null or v_email = any(emails) then emails else emails || v_email end,
      phone_keys = case when v_phone is null or v_phone = any(phone_keys) then phone_keys else phone_keys || v_phone end,
      updated_at = now()
    where id = c.id;
    select * into act from cv_versions where id = c.active_version_id;

    if act.id is not null and act.signature = pr->>'signature' and coalesce(act.cv_date, '') = coalesce(v_date, '') then
      v_outcome := 'duplicate';
      v_note := 'Same CV as ' || act.file_name || ' (matched by ' || matched_by || '). Kept once.';
      v_id := act.id;
    elsif act.id is null
       or (v_date is not null and (act.cv_date is null or v_date > act.cv_date))
       or (coalesce(v_date, '') = coalesce(act.cv_date, '') and v_received >= act.received_at) then
      insert into cv_versions (candidate_id, file_id, file_name, cv_date, received_at, signature, profile, cv_text, read_by_ocr, is_active)
      values (c.id, (p->>'file_id')::uuid, p->>'file_name', v_date, v_received, pr->>'signature', pr, p->>'text', coalesce((p->>'read_by_ocr')::boolean, false), true)
      returning id into v_id;
      update cv_versions set is_active = false, replaced_by = v_id where candidate_id = c.id and id <> v_id and is_active;
      update candidates set active_version_id = v_id, full_name = pr->>'full_name',
        linkedin = coalesce(pr->>'linkedin', linkedin), city = coalesce(pr->>'city', city), country = coalesce(pr->>'country', country)
      where id = c.id;
      v_outcome := 'updated';
      v_note := 'Updated CV' || coalesce(' (dated ' || v_date || ')', '') || ' replaces ' || coalesce(act.file_name, 'the old one') ||
              coalesce(' (dated ' || act.cv_date || ')', '') || '. Matched by ' || matched_by || '.';
    else
      insert into cv_versions (candidate_id, file_id, file_name, cv_date, received_at, signature, profile, cv_text, read_by_ocr, is_active, replaced_by)
      values (c.id, (p->>'file_id')::uuid, p->>'file_name', v_date, v_received, pr->>'signature', pr, p->>'text', coalesce((p->>'read_by_ocr')::boolean, false), false, act.id)
      returning id into v_id;
      v_outcome := 'older_version';
      v_note := 'Older CV' || coalesce(' (dated ' || v_date || ')', '') || ' than the one we have (' || act.file_name ||
              coalesce(', dated ' || act.cv_date, '') || '). Kept in history, not used for search.';
    end if;
  end if;

  update cv_files set status = 'processed', outcome = v_outcome, outcome_note = v_note, candidate_id = c.id, version_id = v_id,
    read_method = coalesce(p->>'read_method', read_method), text_chars = length(p->>'text'), processed_at = now(),
    problem = nullif(p->>'problem', '')
  where id = (p->>'file_id')::uuid;
  insert into activity (candidate_id, text) values (c.id, p->>'file_name' || ': ' || v_note);
  return jsonb_build_object('outcome', v_outcome, 'note', v_note, 'candidate_id', c.id, 'version_id', v_id, 'full_name', pr->>'full_name', 'matched_by', matched_by);
end $$;

-- ---------------------------------------------------------------- what search reads: one active CV per person
create or replace view search_candidates as
select c.id as candidate_id, v.id as version_id, c.full_name, v.file_name as cv_file, v.cv_date, v.received_at, v.read_by_ocr,
       v.profile, v.cv_text as text
from candidates c join cv_versions v on v.id = c.active_version_id;

-- ---------------------------------------------------------------- portal: everything in one call (service key only)
create or replace function portal_data() returns jsonb language sql stable as $$
select jsonb_build_object(
  'generated_at', now(),
  'roles', coalesce((select jsonb_agg(jsonb_build_object(
      'id', r.id, 'title', r.title, 'client', r.client_company, 'status', r.status, 'created_at', r.created_at,
      'approved_by', r.approved_by, 'approved_at', r.approved_at, 'understood', r.understood, 'jd', r.jd, 'warnings', r.warnings,
      'transcript_file', r.transcript_file,
      'shortlist', coalesce((select jsonb_agg(jsonb_build_object(
          'rank', s.rank, 'name', c.full_name, 'score', s.score, 'label', s.label, 'reason1', s.reason1, 'reason2', s.reason2,
          'cv', s.cv_label, 'status', s.status, 'decided_by', s.decided_by,
          'stage', (select pl.stage from pipeline pl where pl.role_id = r.id and pl.candidate_id = s.candidate_id)) order by s.rank)
        from shortlist_items s join candidates c on c.id = s.candidate_id where s.role_id = r.id), '[]'::jsonb)
    ) order by r.created_at desc) from roles r where r.status <> 'rejected'), '[]'::jsonb),
  'pipeline', coalesce((select jsonb_agg(jsonb_build_object('stage', x.stage, 'name', x.full_name, 'role', x.title, 'since', x.stage_changed_at) order by x.stage_changed_at desc)
     from (select pl.stage, c.full_name, r.title, pl.stage_changed_at from pipeline pl join candidates c on c.id = pl.candidate_id join roles r on r.id = pl.role_id) x), '[]'::jsonb),
  'waiting_approval', coalesce((select jsonb_agg(jsonb_build_object('name', c.full_name, 'role', r.title, 'score', s.score))
     from shortlist_items s join candidates c on c.id = s.candidate_id join roles r on r.id = s.role_id
     where s.status = 'proposed' and r.status = 'open'), '[]'::jsonb),
  'cv_bank', jsonb_build_object(
     'people', (select count(*) from candidates where active_version_id is not null),
     'files', (select count(*) from cv_files),
     'by_outcome', coalesce((select jsonb_object_agg(coalesce(outcome, status), n) from (select outcome, status, count(*) n from cv_files group by 1, 2) t), '{}'::jsonb)),
  'flagged_files', coalesce((select jsonb_agg(jsonb_build_object('file', f.file_name, 'outcome', coalesce(f.outcome, f.status), 'note', coalesce(f.problem, f.outcome_note), 'at', f.received_at) order by f.received_at desc)
     from cv_files f where (f.status in ('unreadable','failed','received')
        and not exists (select 1 from cv_files g where g.file_hash = f.file_hash and g.status = 'processed'))
       or f.outcome in ('duplicate','updated','older_version') or f.read_method = 'ocr'), '[]'::jsonb),
  'last_test', (select jsonb_build_object('run_at', t.run_at, 'score', t.score, 'total', t.total, 'details', t.details) from test_runs t order by t.run_at desc limit 1),
  'status', jsonb_build_object(
     'sender_last_run', (select last_run_at from heartbeats where name = 'sender'),
     'emails_waiting', (select count(*) from messages where status = 'pending'),
     'emails_failed', (select count(*) from messages where status = 'failed'),
     'alerts_24h', (select count(*) from alerts where created_at > now() - interval '24 hours'),
     'test_mode', (select coalesce(nullif(trim(value), ''), '') <> '' from settings where key = 'test_recipient'))
) $$;

-- The portal and the n8n API use the service key; nobody else can read these tables.
alter table settings enable row level security;
alter table events enable row level security;
alter table candidates enable row level security;
alter table cv_files enable row level security;
alter table cv_versions enable row level security;
alter table roles enable row level security;
alter table shortlist_items enable row level security;
alter table pipeline enable row level security;
alter table messages enable row level security;
alter table ask_log enable row level security;
alter table test_runs enable row level security;
alter table alerts enable row level security;
alter table activity enable row level security;
alter table heartbeats enable row level security;

-- ---------------------------------------------------------------- who may use the Data API
-- Only the server key (service_role, used by the portal on Vercel) may read or write.
-- The public "anon" key can't call these functions, and RLS above blocks it from the tables.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'service_role') then
    grant usage on schema public to service_role;
    grant all on all tables in schema public to service_role;
    grant all on all sequences in schema public to service_role;
    grant execute on function portal_data() to service_role;
    grant execute on function ingest_cv(jsonb) to service_role;
  end if;
  revoke execute on function portal_data() from public;
  revoke execute on function ingest_cv(jsonb) from public;
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke execute on function portal_data() from anon, authenticated;
    revoke execute on function ingest_cv(jsonb) from anon, authenticated;
  end if;
end $$;
