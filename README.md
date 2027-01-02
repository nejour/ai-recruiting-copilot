# AI Recruiting Copilot (AA-)

Live portal: https://ai-recruiting-copilot.vercel.app (recruiter passcode required; test score 10/10) · Repo: https://github.com/nejour/ai-recruiting-copilot

Demo video (Loom): https://www.loom.com/share/ec1ab20db8824b11a4b3a28635183a0f

Slack: `#aa-recruiting` in your own workspace (`/aa-ask` + Approve buttons) · n8n workflows: `my-workflows/*.json` · Preview with no accounts: `npm run demo`

## How it works

```
Client call notes ─► portal "Add a role" ─► n8n 2 ─► Gemini drafts the JD ─► code checks every requirement is quoted from the call
                                                                     └─► Slack: JD + [Approve & send to client] [Reject]
Recruiter clicks Approve ─► n8n 3 ─► JD email queued for the client ─► top 5 from the CV bank ─► Slack: score, 2-line reason, CV file, [Approve outreach] [Skip]
Recruiter clicks Approve outreach ─► n8n 3 ─► GoHighLevel contact + "AA-Candidate Pipeline" ─► 3 emails queued (day 0, 2, 5)
n8n 5 (every 2 min) sends due emails through Gmail ─► email 1 sent = stage "Contacted"
Candidate replies ─► n8n 6 (Gmail, every min) ─► emails 2-3 cancelled, stage "Replied" (DB + GHL), recruiter told in Slack
CVs (PDF / Word / scan) ─► portal "Upload CVs" or npm run upload:cvs ─► n8n 1 ─► text (Word in code, PDF via n8n, scans via Gemini OCR)
        ─► Gemini reads the facts ─► code drops anything not in the CV ─► one DB function: new / updated (replaces) / duplicate / older / unreadable (flagged)
"/aa-ask who has 3+ years of GHL and speaks Arabic?" ─► n8n 4 ─► Gemini turns it into requirements ─► code matches, scores, explains ─► Slack
n8n 7 alerts on any crash (Slack, email if Slack is down) · n8n 8 (every 15 min) finds silent problems and closes silent candidates
GHL card moved by hand ─► GHL workflow "AA-RC Stage changed → n8n" ─► n8n 9 ─► stage copied to the DB, planned emails cancelled if past Contacted, Slack told
Supabase (Postgres) holds CVs, roles, shortlists, pipeline, outbox, alerts ─► Vercel portal: roles + shortlists, pipeline stages, CV bank, test page
```

## The real work: how each hard case is handled

| Rule | How |
|---|---|
| Nothing reaches a candidate or client until a recruiter clicks Approve | Workflows never email directly: every email is a row in an outbox (`messages`) that only exists after a click. The JD email is queued by the **Approve** click on the JD; the 3 outreach emails by the **Approve outreach** click on that candidate. Clicks are checked 3 ways: Slack's signature, the recruiter list (`recruiter_slack_ids`) and a secret token in each button. A button works once: a double click, or a second recruiter, gets "Already approved by …". While testing, every email goes to `test_recipient`. |
| No good match? The bot says so. It never invents a candidate | Candidates only come from the database (`search_candidates`), never from AI text. Matching, scores and both reason lines are computed by code. Anyone missing a must-have is never listed as a match; if nobody meets them all, the bot says "No good match" and why in one sentence from real data (e.g. "The most GoHighLevel experience in the CV bank is 8.2 yrs"). Unknown products stay exact ("Salesforce CPQ" is never widened to "Salesforce"). |
| Every recommendation names the CV it came from | Each shortlist row and Slack answer ends with `📄 <file name> (CV dated …)`, the exact CV version used (after updates and duplicates). The portal links to the file. |
| Unreadable CVs are flagged, never silently skipped | Every upload gets a `cv_files` row before anything else. Scans go to OCR; if text is still too thin, or the file type can't be read (old `.doc`), or the AI is down, the row becomes `unreadable`/`failed`, Slack and the portal say which file and what to do, an alert is stored, and every Slack answer adds "N CV file(s) couldn't be read and are not searched". The watchdog flags any file still "received" after 15 minutes. |
| An updated CV replaces the old one | One locked database function (`ingest_cv`) finds the person by email, then phone, then name + LinkedIn/city. The CV with the later "last updated" date becomes the one searched; the other is kept as history. An older CV that arrives **after** a newer one does not replace it (Hira Qureshi in the test data). |
| People who appear twice | The exact same file again is recognised by its fingerprint and not read again (Omar). The same CV in another format (Valentina, PDF + Word) or with another email (Mariana, same phone) is matched to the person and kept once; the extra email is remembered. |

## Decisions (one line each)

Architecture
- n8n is the brain, Supabase is the memory, GoHighLevel is the candidate CRM, Slack is where recruiters work, Vercel hosts the portal, because the brief asks for n8n + GHL + Slack + a hosted portal.
- Same pattern as Project 2: all logic lives in `lib/` as plain JavaScript, `scripts/build-workflows.mjs` pastes it into the n8n Code nodes, so the 31 automated tests check the code n8n runs.
- The build refuses to write a workflow whose Code nodes don't compile (this caught a real bug).
- Every SQL value passes through one escaping function; a name like `O'Brien'); drop table candidates;--` is stored as text (tested).
- One outbox + one sender (no n8n "Wait" nodes), because a waiting execution can't be cancelled when a candidate replies.
- Every n8n node is named "Name (Node type)", e.g. `Read the file (Code in JavaScript)`, and the code refers to nodes by those names.
- Workflow 1 is laid out in rows (main path, same file, PDF, scan, problems, Slack) so no node hides another.
- Workflow 0 starts from a form: Test or Production, and which test case to send (all 60 CVs or one messy case).

AI (Gemini, free tier)
- Gemini 2.5 Flash through plain HTTP nodes with a JSON schema, because it is free, reads PDFs and images (OCR) natively, and JSON mode gives a fixed shape that code can check.
- The model name and API address are settings, so switching model needs no workflow edit.
- The AI only does three things: read a CV into facts, draft a JD, turn a question into requirements. Everything that decides (matching, years, scores, reasons, who gets emailed) is code.
- If Gemini is down when someone asks a question, a backup parser (no AI) answers; it alone scores 10/10 on the test questions.
- If Gemini is down while reading a CV, the file is marked failed and alerted; sending it again retries.

CVs
- Word files are unzipped in plain JavaScript inside n8n (n8n's Code node can't load zlib, and Gemini can't read .docx); tested on all 22 Word CVs plus one saved by LibreOffice.
- PDFs use n8n's own "Extract from File"; a PDF with almost no text is treated as a scan and sent to Gemini OCR.
- A scanned CV that OCR can read is searchable but flagged "read from a scan, check the details"; one it can't read is flagged unreadable.
- Facts are checked against the CV text: a skill, language, email or phone the CV doesn't contain is dropped and listed in the file's notes; a CV whose name isn't in the text is rejected.
- Years of experience are computed by code from job dates (overlaps counted once); "Present" counts up to the CV's own "last updated" date, because that is all the CV can prove.
- A skill only listed in a "Skills" section counts as "has it" but adds no years.
- Same person = same email, else same phone, else same name plus same LinkedIn or city (never name alone, so two different "Ahmed Ali"s stay two people).
- Same CV = same jobs (company + start month) and same date, so a PDF and a Word copy of one CV are one CV whatever their layout.
- One CV at a time is written (database lock), so two copies arriving together can't both become "new".

Search and scoring
- A fixed skill vocabulary with the spellings people use (GHL, HighLevel, QBO, NodeJS, Facebook Ads…), so "GHL" finds "Go High Level".
- Must-haves filter; nice-to-haves only rank.
- Score out of 100 = must-haves 75 + nice-to-haves 15 + experience beyond the minimum 10, because a recruiter should see at a glance who clears the bar and who is deepest.
- "Strong match" meets every must-have; "close match" is short on one (e.g. 2.7 of 3 years) and always says what is missing; anyone missing a must-have entirely is never shown.
- In Slack questions only strong matches are listed (close ones are named on one line); role shortlists fill up to 5 with close matches, clearly marked.
- "Speaks Arabic" means conversational or better; "basic"/A2 does not count.
- Every CV in the bank is in English, so English is scored as a bonus, never a filter; it is checked at interview.
- Keyword search runs over the full CV text in n8n: fine for hundreds of CVs; beyond ~2,000 it should move to Postgres full-text search.
- No vector database: with 60 CVs, exact facts beat "similar" ones, and a vector search always returns *someone*, which fights "say when there's no match".

Job descriptions
- JD format: title, client, 2-3 sentence summary, what you'll do, must have, nice to have, hours, pay, start date, because that is what a client approves and a candidate reads.
- Every requirement must carry the client's words from the call; code checks the quote is really in the notes, and anything it can't find is shown as a warning in Slack and left out of the search.
- If the client changes their mind on the call, the final answer is used ("two years… actually three" → 3).
- Things the client said not to screen for ("don't screen for Spanish") are listed separately and never searched.
- The client email must appear in the notes; an email the AI made up is replaced by the one in the transcript.
- The same call notes twice create one role.

Outreach and pipeline
- GHL pipeline "AA-Candidate Pipeline": Outreach Approved → Contacted → Replied → Interviewing → Submitted to Client → Placed, plus Closed - No Response and Closed - Not a Fit.
- Candidates enter GHL only when approved (the brief: "approved candidates go into a GHL candidate pipeline"); the shortlist itself lives in Slack and the portal.
- The automation moves the first 3 stages and "Closed - No Response"; recruiters move the rest in GHL, and GHL reports each move to n8n at once (AA-RC-9).
- n8n never calls the GHL API: the sandbox token has no API scopes (401 "not authorized for this scope"), so n8n posts to a GHL workflow ("AA-RC Sync from n8n", Inbound Webhook) that creates the contact and moves the card, as in Project 2.
- n8n → GHL: the database changes first, then one POST per stage change (Outreach Approved, Contacted, Replied, Closed - No Response); GHL failures become an alert, emails are never blocked.
- GHL → n8n: a second GHL workflow ("AA-RC Stage changed → n8n", trigger Pipeline Stage Changed) posts every card move to AA-RC-9 with a shared secret (`ghl_inbound_secret`).
- A card moved past Contacted in GHL (e.g. Replied after a phone call) cancels the planned emails, so a recruiter can work in GHL directly.
- No loop: AA-RC-9 only writes to the database; when our own POST moves a card, GHL reports the same stage and nothing changes.
- The GHL webhook URL (`ghl_sync_url`) and `ghl_inbound_secret` live only in the settings table, never in files or workflows.
- Every Slack post checks Slack's answer (`ok:false` comes back as HTTP 200) and falls back to email, in the watchdog too.
- GHL cards are matched by email and opportunity name ("AA-Name → Role (Client)"), so no GHL ids are needed.
- Emails on days 0, 2 and 5 (setting `outreach_days`), then Closed - No Response after 4 more silent days.
- Outreach emails are templates filled with facts from the CV and the approved JD, not free AI text, so nothing unchecked reaches a candidate; the client's name is not shared until the candidate replies.
- Email through Gmail (free, and replies land in the same inbox), replies matched by Gmail thread; out-of-office and bounces are ignored.
- The Slack reply message shows the full email (reply + quoted outreach, up to 3,000 characters).
- A failed Gmail send retries after 2 and 4 minutes, then alerts; the error is cleared once it is sent.
- If GoHighLevel is down when a candidate is approved, emails still go out and an alert says to add them in GHL by hand.
- A candidate with no email in their CV can't be approved for outreach; Slack says so instead of failing silently.

Slack
- Slack app from a manifest (`slack/app-manifest.yml`): bot token, `/aa-ask`, Interactivity; one click = one decision.
- Every request is verified with Slack's signing secret (SHA-256 HMAC in plain JavaScript, tested against Node's crypto), and requests older than 5 minutes are refused (replays).
- The slash command answers within Slack's 3 seconds ("Searching…") and posts the full answer when ready.
- After a click, the same Slack message is updated (buttons replaced by "Approved by @sam"), so the channel always shows the current state.

Portal
- One page on Vercel with 5 tabs: Roles & shortlists, Pipeline, Test (10 questions), CV bank, Add a role.
- The whole portal is behind one recruiter passcode, checked on the server for every call (viewing included), asked in a window in the page and remembered for the browser tab.
- The Supabase service key, n8n webhook secret and passcode live only in Vercel environment variables; the browser only talks to `/api/*`.
- The test page grades strictly: a question passes only if the bot returns exactly the right people, or "no good match" when nobody fits.
- The right answers come from the data the CVs were generated from (`data/ground-truth/`), not from the bot.
- Same look as Projects 1-2 (Public Sans, same colours), light and dark mode.

Data (made up with AI, messy on purpose, see `data/README.md`)
- 5 call transcripts with real-call mess: interruptions, a mind change, "don't screen for X", a phone-app transcription.
- 60 CV files (38 PDF, 22 Word) for 55 people across the 5 roles, with mixed layouts, date formats, skill spellings and language levels.
- 1 scanned image-only CV, 3 people twice, 2 updated CVs, as the brief asks; plus 2 extra unreadable files (`data/extra-tests/`) to show the flagging.

## Tested

- `npm test`: 31 checks. Logic: Word reader, dates, the CV checker (made-up facts dropped), years vs ground truth for 200+ person-skill pairs, duplicate/update signatures, the 10 questions (10/10), AI-reading checks, no-match answers, JD quote checks, Slack signatures, outreach emails, portal passcode and grading. Database: the real schema on Postgres, all 60 CVs in upload order (55 new, 3 duplicates, 1 update, 1 older kept aside), search from the database (10/10), a role from notes to a candidate's reply, double clicks, Gmail failing, the watchdog.
- All 9 workflows were imported into **n8n 1.123** and run end to end against a real Postgres, with stand-ins for Gemini, Slack, GHL and Gmail (`tests/e2e/`):
  - 60 CVs through workflow 1: 55 new, 3 duplicates, 1 updated, 1 older version; the scan went through OCR; 2 unreadable files flagged; Gemini down → failed + alert, then retry works
  - 5 transcripts → 5 JDs in Slack; the same notes again → "already a role"
  - forged click refused; Approve → JD email queued + top 5 posted; double click → "Already approved"; non-recruiter refused; Reject works
  - Approve outreach → GHL contact + opportunity + 3 emails; sender → only to the test inbox, GHL → Contacted; out-of-office ignored; reply → 2 emails cancelled, GHL → Replied, Slack told
  - the 10 test questions through the Ask workflow: **10/10**; `/aa-ask` answers in Slack
  - Gmail failing 3 times → one alert; watchdog → stuck CV reported once
- Two real bugs were found this way and fixed: an empty AI reading of a question now falls back to the backup parser, and a pasted re-export line that broke a Code node (now caught by the build).

## Known limits
- If n8n itself is down nothing inside n8n can alert: add a free uptime monitor on the portal's `/api/portal`.
- Gemini's free tier allows about 10 requests a minute, so bulk uploads wait 8 seconds between CVs (about 9 minutes for 60).
- GHL sends back no ids, so a GHL failure is only visible in GHL's Execution logs and as an alert in n8n.

## Files
- `my-workflows/` the workflows as built in n8n · `supabase/schema.sql` · `slack/app-manifest.yml`
- `index.html` portal · `api/` Vercel functions · `lib/` all logic · `tests/` (+ `tests/e2e/` n8n end-to-end harness)
- `data/transcripts/` 5 call notes · `data/cvs/` 60 CVs · `data/extra-tests/` 2 unreadable files · `data/test-questions.json` · `data/ground-truth/` how the data was made
- `scripts/` build workflows, upload CVs, send transcripts, local preview, data generators (`scripts/data/`)
