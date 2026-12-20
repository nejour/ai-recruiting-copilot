# The test data (all made up)

No real people. Names, emails (`.example`, free-mail look-alikes), phones and companies are invented.

## How it was made
1. `scripts/data/make_profiles.py` writes 55 made-up people (`ground-truth/profiles.json`) across the 5 roles: jobs with dates and the skills used in each job, languages and levels, rate, availability. A few facts are planted on purpose for the test questions (e.g. exactly 3 people with 3+ years of GoHighLevel who speak Arabic).
2. `scripts/data/render_cvs.py` turns them into **60 CV files** in `cvs/` (38 PDF, 22 Word) with 4 different layouts, then makes the mess below. It also records, per file, what a perfect reader should extract (`ground-truth/cv-files.json`), used by the offline tests and the n8n stand-ins.
3. `scripts/data/answer_key.py` computes the right answers to the 10 test questions **from the people, not from the CVs or the bot** → `test-questions.json`.
4. The 5 call transcripts in `transcripts/` were written as messy real calls; `ground-truth/ideal-jds.json` is what a good JD for each looks like.

## The mess (as the brief asks, and a bit more)
| Case | Files |
|---|---|
| 1 scanned, image-only CV (no text layer: grey, tilted, noisy) | `Joy Bautista - scanned CV.pdf` (the only person with Kajabi: test question 9) |
| Same person twice: identical file | `Omar_Haddad_CV.pdf` + `CV - Omar Haddad (1).pdf` |
| Same person twice: same CV as PDF and Word | `Valentina_Rojas_CV.pdf` + `Valentina Rojas - Resume.docx` |
| Same person twice: different email, same phone | `Mariana_Silva_CV.pdf` + `Mariana S - Paid Media.docx` |
| Updated CV (new one arrives after the old one) | `Ali Raza CV.pdf` (May 2024, 2 yrs React) → `Ali-Raza-Resume.docx` (Oct 2026, 4+ yrs React + Node.js: test question 2) |
| Updated CV (new one arrives **before** the old one) | `Hira Qureshi - Automation Engineer.pdf` (Nov 2026, adds n8n: test question 8) then `Hira_Qureshi_CV.docx` (Mar 2025) |
| Mixed date formats | `Mar. 2021`, `03/2021`, `2021-03`, `March 2021`, `now`/`current`/`Today`, and two CVs with years only |
| Mixed spellings | GHL / HighLevel / Go High Level, QBO, NodeJS / ReactJS, Facebook Ads, Make.com (Integromat), Postgres |
| Mixed language levels | Native, Mother tongue, C1, C2, B2, Conversational, Good, A2, Beginner |
| A CV with no email | `Kofi_Mensah_CV.docx` (phone only: he can be found, but can't be emailed) |
| CVs with no date at all | 3 files (then "present" means today) |
| Traps | Paolo Reyes has Zendesk but basic Spanish; Priya Nair has QuickBooks but 1 year as an EA; Bilal Ahmed has under 3 years of Meta Ads; Tomás Aguirre has basic Portuguese; nobody has Salesforce CPQ; nobody has 10+ years of GoHighLevel |

`extra-tests/` has 2 more files that **can't** be read (a blurry phone photo and an old `.doc`), to show the flagging. They are not part of the 60.

## The 5 roles (call transcripts)
| File | Role | Mess in the call |
|---|---|---|
| `01-brightpath-growth-ghl-specialist.txt` | GoHighLevel Automation Specialist | "two years is fine… actually three"; "Zapier or Make"; Arabic is a bonus; "ActiveCampaign, no" |
| `02-ledgerly-bilingual-customer-success.txt` | Bilingual Customer Success Manager | all lowercase chat-style notes; monthly pay; "salesforce, we don't use it" |
| `03-parcelwise-fullstack-developer.txt` | Full-Stack Developer (React + Node.js) | "don't look for Vue"; years only for React |
| `04-summit-home-services-media-buyer.txt` | Paid Media Buyer (Meta + Google Ads) | phone-app transcript; "TikTok, don't screen for it"; Spanish bonus |
| `05-hartwell-law-executive-assistant.txt` | Executive Assistant & Bookkeeper | "Spanish could be helpful… scratch that"; Clio nice to have |
