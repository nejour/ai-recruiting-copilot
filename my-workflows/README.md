# My workflows (built by hand in n8n)

These are the workflows as I built them myself in n8n, exported from my instance.
`n8n/` holds the generated reference versions they were built from.

| File | What it does |
|---|---|
| AA-RC-0 Load Test CVs | Form: pick Test/Production and a test case, sends the test CVs to workflow 1 |
| AA-RC-1 CV Intake | Reads each CV (PDF, Word, scan), checks the facts, saves new / updated / duplicate, flags unreadable files |
| AA-RC-7 Error Alerts | Runs when any workflow fails: Slack alert, email if Slack is down |
| AA-RC-8 Watchdog | Every 15 min: stuck CVs, email problems, silent candidates → one alert per problem |
| AA-RC-9 GHL Sync | Every 15 min: keeps stages the same in the database and GoHighLevel (latest change wins) |

Credentials are referenced by name only; keys stay in n8n. The fallback alert email in AA-RC-7 is a placeholder here.
