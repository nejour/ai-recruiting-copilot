# Project 3: Step-by-Step Setup, Test and Loom Guide

Total time: about 2-3 hours. Do the steps in order. Everything you create in the shared sandbox starts with **AA-**.
Never put a key in a file you push to GitHub, a screenshot or the Loom.

---

## Before you start: have these ready
| You need | Where to get it |
|---|---|
| Node.js 22 + this folder | Run `npm install` then `npm test` (31 checks should pass) and `npm run demo` (portal preview at http://localhost:3000, passcode `demo`) |
| Supabase account (free) | supabase.com, sign in with GitHub |
| Your own Slack workspace (free) | slack.com → Create a workspace, e.g. "AA Recruiting" |
| Gemini API key (free) | aistudio.google.com → Get API key |
| GHL sandbox access | Location ID and API key in `Projects/rules.md` (paste them only into n8n credentials, never into files) |
| n8n account | n8ndemo.remotelyx.com |
| Gmail account that sends | The one you used in the course (you already have a Gmail credential in n8n) |
| A **second** inbox for testing | Any other address you own. It plays "the candidate" and "the client", so replies can be tested. |
| GitHub + Vercel accounts | Same as Projects 1-2 |
| Two passwords you make up | `N8N_WEBHOOK_SECRET` (30 random letters/numbers) and `PORTAL_PASSCODE` (what recruiters type in the portal) |

Every time this guide says "check", look in Supabase → Table Editor (`cv_files`, `roles`, `shortlist_items`, `pipeline`, `messages`, `alerts`).

---

## Step 1. Database (Supabase, 10 min)
1. supabase.com → New project (free), name it `aa-recruiting-copilot`. Save the database password.
2. SQL Editor → New query → paste **`supabase/schema.sql`** → Run.
3. Table Editor → `settings` → fill in:
   - `test_recipient` = your **second** inbox (while testing, every candidate and client email goes here)
   - `alert_email` = your own email
   - `slack_channel` = `#aa-recruiting`
   - `ghl_location_id` = the Location ID from rules.md
   - `recruiter_name` / `agency_name` = how emails are signed
   - `slack_signing_secret` = filled in at Step 2.4 (**never show this row on screen**)
   - `portal_url` = filled in at Step 6
4. Keep for later:
   - For n8n: Project Settings → Database → Connection pooling (**Session** mode): host, port, database, user (`postgres.xxxx`), password.
   - For Vercel: Project Settings → API: Project URL and the `service_role` key.

## Step 2. Slack app (15 min)
1. In your workspace create the channel **#aa-recruiting**.
2. api.slack.com/apps → **Create New App** → **From an app manifest** → pick your workspace → paste **`slack/app-manifest.yml`** → Create.
   (If your n8n is not n8ndemo.remotelyx.com, change the two URLs in the manifest first.)
3. **Install to Workspace** → Allow. Copy the **Bot User OAuth Token** (`xoxb-…`).
4. **Basic Information** → App Credentials → **Signing Secret** → Show → paste it into Supabase `settings` → `slack_signing_secret`.
5. In #aa-recruiting type `/invite @AA Recruiting Copilot`.
6. Optional but recommended: your Slack member id (profile → ⋮ → Copy member ID) into `settings` → `recruiter_slack_ids`. Only listed people can click Approve.

## Step 3. GoHighLevel (10 min)
1. Opportunities → Pipelines → Create **`AA-Candidate Pipeline`** with these 8 stages, spelled exactly:
   `Outreach Approved`, `Contacted`, `Replied`, `Interviewing`, `Submitted to Client`, `Placed`, `Closed - No Response`, `Closed - Not a Fit`
2. Nothing else: n8n creates contacts (tag `AA-rc-candidate`) and opportunities (`AA-<name> → <role>`) by itself.
3. Recruiters move candidates to Interviewing / Submitted / Placed / Not a Fit **in GHL**; the portal shows it within 15 minutes.

## Step 4. n8n (40 min, on n8ndemo.remotelyx.com)
### 4.1 Credentials (Credentials → Add credential). Names must match exactly.
| Name | Type | Values |
|---|---|---|
| `AA-RC Supabase` | Postgres | host / port / database / user / password from Step 1.4; SSL: require (turn on "Ignore SSL Issues" if it refuses) |
| `AA-RC Gemini key` | Header Auth | Name `x-goog-api-key`, Value = your Gemini key |
| `AA-RC Slack bot token` | Header Auth | Name `Authorization`, Value `Bearer xoxb-…` |
| `AA-RC GHL Private Integration` | Header Auth | Name `Authorization`, Value `Bearer <GHL API key from rules.md>` |
| `AA-RC Webhook Secret` | Header Auth | Name `X-AA-Secret`, Value = your `N8N_WEBHOOK_SECRET` |
| `AA-RC Gmail` | Gmail OAuth2 | or reuse your existing Gmail credential |

### 4.2 Import the 9 workflows
Workflows → ⋮ → Import from File → each file in `n8n/`. In every workflow, open any node with a red credential warning and pick the matching credential above.

### 4.3 Error workflow
In workflows 1, 2, 3, 4, 5, 6, 8 and 9: Workflow settings → **Error workflow** → `AA-RC-7 Error Alerts`. Open workflow 7 and edit the 2 fallback lines in "Write the alert" (your channel and email). **Don't activate workflow 7** (n8n runs it by itself on errors).

### 4.4 Activate
Activate workflows **1, 2, 3, 4, 5, 6, 8, 9**. Workflow 0 is run by hand.

## Step 5. Load the data (15 min)
1. **CVs**: either open `AA-RC-0 Load Test CVs`, check the two lines at the top of "List the CV files" (your GitHub raw address and your n8n address), then open the form and pick Production + "All 60 CVs" (or one messy case; Test sends only the first file to the test address); or on your laptop create `.env` from `.env.example` and run `npm run upload:cvs` (60 files, 8 s apart, about 9 minutes). Expected at the end: **55 new, 3 duplicate, 1 updated, 1 older_version**.
   Then `node scripts/upload-cvs.mjs data/extra-tests` → 2 × **unreadable** (flagged in Slack).
2. **Check** Slack #aa-recruiting: notes for the duplicates, the update, the older CV, the scan (read by OCR) and the 2 unreadable files.
3. **Roles**: the portal's *Add a role* page (after Step 6), or `npm run send:transcripts`. Each transcript → a JD in Slack with Approve / Reject.

## Step 6. Portal (GitHub + Vercel, 15 min)
1. Create the GitHub repo `ai-recruiting-copilot` (public is fine: no keys in it; `.env` is ignored) and push this folder.
2. vercel.com → Add New → Project → import the repo → Environment Variables:
   `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `N8N_WEBHOOK_BASE` (`https://n8ndemo.remotelyx.com/webhook`), `N8N_WEBHOOK_SECRET`, `PORTAL_PASSCODE` → Deploy.
3. Put the live link in Supabase `settings` → `portal_url` (Slack buttons link to it) and at the top of README.md.
4. Open the portal → **Test (10 questions)** → *Run the test now* → expect **10/10**.

## Step 7. Test every hard case (20 min)
| Test | Do | Expect |
|---|---|---|
| JD from call notes | Add a role → sample "brightpath growth ghl specialist" | Slack: JD for GoHighLevel Automation Specialist, must-haves quote the client (3+ years, not 2) |
| Nothing before Approve | Check your second inbox | No email yet |
| Approve once | Click **Approve & send to client** twice | JD email in your second inbox (subject starts `[TEST for dana@…]`), shortlist of 5 in Slack, the 2nd click says "Already approved" |
| Every match names its CV | Read the shortlist | Each line ends with `📄 <file> (CV dated …)` |
| Plain-English question | `/aa-ask who has 3+ years of GHL and speaks Arabic?` | Lina Saad, Omar Haddad, Youssef El-Masri, each with score, 2 lines, CV file |
| No good match | `/aa-ask anyone with Salesforce CPQ experience?` and `/aa-ask who has 10+ years of GoHighLevel?` | "No good match", with one honest sentence why, nobody listed |
| Approve outreach | Click **Approve outreach** on one candidate | GHL: contact + opportunity in *Outreach Approved*, then *Contacted* within 2 min; email 1 in your second inbox |
| Reply stops the sequence | Reply to that email from your second inbox | Within ~1 min: Slack "replied, outreach stopped (2 emails cancelled)", GHL stage *Replied*, `messages` 2 rows cancelled |
| Out-of-office | Reply with subject "Automatic reply: out of office" | Nothing stops |
| Updated CV | Portal → CV bank → upload `Ali-Raza-Resume.docx` again | "duplicate" (already have it); Ali is found by the React 4+ question only because of his new CV |
| Unreadable | Upload `data/extra-tests/blurry-phone-photo-CV.pdf` | Flagged in the portal and Slack, not in search |
| Failure alert | Temporarily break the Gemini credential, upload any new CV | Slack alert + file marked failed; fix the key and upload again |

## Step 8. Loom (max 3 minutes, English)
Before recording: hide the Supabase `settings` table and every credential screen. Have Slack, the portal, GHL and your second inbox open in tabs.

| Time | Show | Say (short) |
|---|---|---|
| 0:00 | Portal → Roles | "A recruiter adds call notes, approves in Slack in one click, and nothing reaches a client or candidate before that." |
| 0:15 | Add a role → Brightpath sample | "The AI writes the JD; every requirement must quote the client. Here it caught 'two years… actually three'." |
| 0:35 | Slack JD → **Approve** | "One click: the JD goes to the client (test inbox) and the top 5 appear: score, two-line reason from the CV, and the CV file it came from." |
| 1:05 | `/aa-ask who has 3+ years of GHL and speaks Arabic?` | "Plain English in, exact facts out. Years come from job dates, not the AI." |
| 1:20 | `/aa-ask anyone with Salesforce CPQ experience?` | "No good match: it says so and never invents anyone." |
| 1:35 | **Approve outreach** → GHL pipeline → email 1 in inbox | "Approved candidates go into the GHL pipeline and get a 3-email sequence." |
| 1:55 | Reply from the test inbox → Slack + GHL *Replied* | "A reply stops the sequence: the other emails are cancelled." |
| 2:15 | Portal → CV bank | "The messy data: a scan read by OCR, three duplicates kept once, an updated CV that replaced the old one, an older one that didn't, and unreadable files flagged, never skipped." |
| 2:35 | Portal → Pipeline, then Test | "Candidates per stage, and the test page: 10 questions with the right answers. The bot scores 10 out of 10." |
| 2:55 | End | |

## If something goes wrong
| Symptom | Fix |
|---|---|
| Slack says "dispatch_failed" or nothing happens on a click | Workflow 3 not active, or the Interactivity URL in the Slack app is wrong |
| "⛔ Not accepted: signature does not match" | `slack_signing_secret` in Supabase is wrong (copy it again from Basic Information) |
| "Slack refused … not_in_channel" in an alert | `/invite @AA Recruiting Copilot` in #aa-recruiting |
| CVs come back `failed` with 429 | Gemini free-tier limit: wait a minute, upload again (use `--wait 10`) |
| Portal says "not set up yet" | A Vercel environment variable is missing; redeploy after adding it |
| GHL alert "Stage … not found" | Stage names in GHL must match Step 3 exactly |
