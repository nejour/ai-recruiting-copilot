# How these 9 n8n workflows work

| File | What it does | Runs when |
|---|---|---|
| `AA-RC-0-Load-Test-CVs` | A form with 2 dropdowns (Test / Production, and which test case: all 60 CVs or one messy case); downloads those CVs from GitHub and posts them to workflow 1 | You submit the form |
| `AA-RC-1-CV-Intake` | Reads a CV (Word in code, PDF via n8n, scans via Gemini OCR), checks the facts, saves: new / updated / duplicate / older / unreadable | A file is posted to `/webhook/aa-rc-cv` |
| `AA-RC-2-Call-Notes-to-JD` | Writes the JD from call notes, checks every requirement is quoted from the call, posts it to Slack for approval | Notes are posted to `/webhook/aa-rc-role` |
| `AA-RC-3-Slack-Buttons` | Approve/Reject JD → client email + top-5 shortlist; Approve outreach/Skip → GoHighLevel + 3 emails | A recruiter clicks a Slack button (`/webhook/aa-rc-slack`) |
| `AA-RC-4-Ask-the-CV-Bank` | Plain-English question → requirements → scored matches with 2-line reasons and the CV file | `/aa-ask` in Slack (`/webhook/aa-rc-ask`) or the portal (`/webhook/aa-rc-ask-api`) |
| `AA-RC-5-Email-Sender` | The only workflow that emails anyone; email 1 sent → GHL stage *Contacted* | Every 2 minutes |
| `AA-RC-6-Reply-Stops-Outreach` | A reply cancels the remaining emails, stage *Replied* in DB + GHL, Slack told | Every minute (Gmail) |
| `AA-RC-7-Error-Alerts` | Any crash → Slack (email if Slack is down) | Automatically (set as Error workflow) |
| `AA-RC-8-Watchdog` | Stuck CVs, failed/stuck/overdue emails, sender down, JD waiting 24 h; silent candidates → *Closed - No Response* in the database; one Slack alert per problem (email if Slack fails) | Every 15 minutes |
| `AA-RC-9-GHL-Sync` | Keeps each candidate's stage the same in the database and GoHighLevel; the latest change wins | Every 15 minutes |

## The big idea: AI reads, code decides
Gemini is used for 3 things only: reading a CV into facts, drafting a JD, and turning a question into requirements. Its answers are JSON with a fixed shape, and code checks them before anything is stored:
- a skill, language, email or phone not written in the CV is dropped (and listed in the file's notes)
- years of experience are computed from job dates by code
- a JD requirement must quote the client; unquoted ones are flagged in Slack and not searched
- question words are mapped by our own vocabulary, so "Salesforce CPQ" never becomes "Salesforce"
Matching, scores, reasons, who is emailed and when: all code, all tested.

## How the files were made (generated, not drawn by hand)
`scripts/build-workflows.mjs` pastes the exact functions from `lib/*.mjs` into the Code nodes (you'll see `// ===== from lib/xxx.mjs (tested in tests/) =====` at the top of each). `npm test` checks those functions, and the build refuses to write a workflow whose Code nodes don't compile. To change something (an email text in `lib/outreach.mjs`, a skill spelling in `lib/taxonomy.mjs`): edit `lib/`, run `npm test`, `npm run build:workflows`, re-import.

## Patterns you'll see
| Pattern | Why |
|---|---|
| **Load settings** first (Postgres, "Execute once") | One place for channel, test inbox, model, GHL location… change a setting in Supabase, not in 9 workflows |
| **Gemini: …** HTTP nodes with 2 outputs | Output 2 = Gemini failed after 3 tries → the problem is recorded and alerted, never dropped |
| **…(once)** Postgres nodes | Approvals and outreach only happen if the row is still waiting and the button's token matches, so double clicks do nothing |
| **Slack: …** HTTP nodes | Slack Web API with the bot token (`chat.postMessage`, `chat.update`); Slack answers 200 even on errors, so the next Code node turns `ok:false` into a real error |
| **GHL: …** HTTP nodes | Header `Version: 2021-07-28`, 3 tries; stages found by name (`pickStage`) |
| Webhooks with `X-AA-Secret` | Only the portal and your scripts can post CVs, notes and questions; Slack webhooks are checked with Slack's signature instead |

## Credentials (pick them on each node after import)
`AA-RC Supabase` (Postgres) · `AA-RC Gemini key` (Header Auth `x-goog-api-key`) · `AA-RC Slack bot token` (Header Auth `Authorization: Bearer xoxb-…`) · `AA-RC GHL Private Integration` (Header Auth) · `AA-RC Webhook Secret` (Header Auth `X-AA-Secret`) · `AA-RC Gmail` (OAuth2)

## How they were checked
`tests/e2e/` imports these exact files into a local **n8n 1.123** with a real Postgres and stand-ins for Gemini, Slack, GHL and Gmail (only the Gmail nodes and timers are swapped, for the test). Results are in the main README under *Tested*.
