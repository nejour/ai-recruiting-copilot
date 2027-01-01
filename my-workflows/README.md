# My workflows (built by hand in n8n)

These are the workflows as I built them myself in n8n, exported from my instance.

| File | What it does |
|---|---|
| AA-RC-0 Load Test CVs | Form: pick Test/Production and a test case, sends the test CVs to workflow 1 |
| AA-RC-1 CV Intake | Reads each CV (PDF, Word, scan), checks the facts, saves new / updated / duplicate, flags unreadable files |
| AA-RC-2 Call Notes to JD | Call notes → Gemini drafts the JD → code checks every requirement is quoted → Slack approval |
| AA-RC-3 Slack Buttons | Approve / Reject JD, Approve outreach / Skip; approved candidates go to GHL through the GHL webhook |
| AA-RC-4 Ask the CV Bank | `/aa-ask` in Slack or the portal search: Gemini reads the question, code scores every current CV → top 5 with score, 2 reasons and CV file, or "No good match" |
| AA-RC-5 Email Sender | Every 2 min: sends due emails (test inbox while testing), email 1 → Contacted (DB + GHL) |
| AA-RC-6 Reply Stops Outreach | Gmail every min: a reply cancels the remaining emails, stage Replied (DB + GHL), Slack told |
| AA-RC-7 Error Alerts | Runs when any workflow fails: Slack alert, email if Slack is down |
| AA-RC-8 Watchdog | Every 15 min: stuck CVs, email problems, silent candidates → one alert per problem; closed candidates → GHL |
| AA-RC-9 GHL Stage Changed | GHL tells n8n when a card moves: stage copied to the DB, emails cancelled past Contacted |

Credentials are referenced by name only; keys stay in n8n. The fallback alert email in AA-RC-7 is a placeholder here.
