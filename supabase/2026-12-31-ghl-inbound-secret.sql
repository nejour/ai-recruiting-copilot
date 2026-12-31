-- Run once in Supabase (SQL Editor). Adds the secret that GHL sends with "a card moved" (GHL -> n8n).
-- The value stays empty here: set it yourself with the update below, never in a file or screenshot.
insert into settings (key, value, note) values
  ('ghl_inbound_secret', '', 'Shared secret: GHL workflow "AA-RC Stage changed -> n8n" sends it, n8n checks it. Keep it private.')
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
