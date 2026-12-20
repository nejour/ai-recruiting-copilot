# Project 3: AI Recruiting Copilot
n8n + GoHighLevel + Claude Code + Slack

**Background:** A remote-staffing agency fills roles for US clients. Recruiters spend hours turning client call notes into job descriptions and reading CVs by hand. Build the copilot that writes the job description, picks the best 5 candidates with reasons, and runs outreach, with a recruiter approving every step.

**Deliver:** n8n workflows (exported JSON) · Slack bot in your own free Slack workspace · Recruiter portal built with Claude Code, hosted online: live link + repo · Loom: one role from call notes → shortlist → outreach

**Data:** make it yourself with AI: 5 fake client call transcripts and 60 fake CVs (PDF and Word) across those roles. Make it messy on purpose: 1 scanned image-only CV, 3 people who appear twice, 2 people with an updated CV.

**Must handle:**
- Call transcript → job description, sent to Slack for approval
- Every CV becomes searchable. An updated CV replaces the old one.
- Plain-English questions ("who has 3+ years of GHL and speaks Arabic?") → top 5 candidates, each with a score and a 2-line reason
- Approved candidates go into a GHL candidate pipeline and get an outreach email sequence that stops when they reply

**The real work:**
- Nothing reaches a candidate or client until a recruiter clicks Approve.
- No good match? The bot says so. It never invents a candidate.
- Every recommendation names the CV it came from.
- Unreadable CVs are flagged, never silently skipped.

**Portal must show:** open roles with their shortlists, candidates per pipeline stage, and a test page: 10 questions you wrote, the right answers, and your bot's score out of 10.

**Your call:** job description format, pipeline stages, scoring method, database, portal design.

**Audience:** A non-technical recruiter: ask in Slack, trust the answer, approve in one click.
