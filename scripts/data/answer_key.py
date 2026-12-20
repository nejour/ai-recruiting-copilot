# The 10 test questions and their right answers, computed from the ground truth
# (data/ground-truth/profiles.json), NOT from the bot. Writes data/test-questions.json.
#   python3 scripts/data/answer_key.py
import json, os
from make_profiles import skill_months, has_skill  # noqa: E402  (same rules the CVs were written with)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
gt = json.load(open(os.path.join(ROOT, "data", "ground-truth", "profiles.json"), encoding="utf-8"))
people = [gt["updated"].get(p["name"], p) for p in gt["profiles"]]  # the newest CV of each person counts
SPEAKS = {"native", "fluent", "professional"}

def speaks(p, lang):
    return any(l["name"] == lang and l["level"] in SPEAKS for l in p["languages"])

def yrs(p, skill):
    return skill_months(p, skill) / 12

Q = [
    ("Who has 3+ years of GHL and speaks Arabic?", lambda p: yrs(p, "GoHighLevel") >= 3 and speaks(p, "Arabic"),
     "GoHighLevel for at least 3 years (from job dates) and Arabic at conversational level or better."),
    ("Find React developers with at least 4 years of React who also know Node.js", lambda p: yrs(p, "React") >= 4 and has_skill(p, "Node.js"),
     "Ali Raza only qualifies on his updated CV (the old one shows 2 years)."),
    ("customer success people who speak spanish and use zendesk", lambda p: speaks(p, "Spanish") and has_skill(p, "Zendesk") and has_skill(p, "Customer Success"),
     "Paolo Reyes has Zendesk but only basic Spanish, so he must not appear."),
    ("Who knows QuickBooks and has 2+ years as an executive assistant?", lambda p: has_skill(p, "QuickBooks Online") and yrs(p, "Executive Assistant") >= 2,
     "Priya Nair has QuickBooks but only 1 year as an EA."),
    ("media buyers with 3 years or more on Meta ads who also run Google Ads", lambda p: yrs(p, "Meta Ads") >= 3 and has_skill(p, "Google Ads"),
     "Bilal Ahmed runs both but has under 3 years of Meta Ads."),
    ("Anyone with Salesforce CPQ experience?", lambda p: False,
     "Nobody. Some people know Salesforce, but none mention CPQ. The bot must say there is no match."),
    ("Who has 10+ years of GoHighLevel?", lambda p: yrs(p, "GoHighLevel") >= 10,
     "Nobody (the longest is about 8 years, and GoHighLevel only launched in 2018). The bot must say there is no match, not list the closest people."),
    ("Who has worked with n8n?", lambda p: has_skill(p, "n8n"),
     "Only Hira Qureshi, and only in her updated CV: proves the new CV replaced the old one."),
    ("Who has set up Kajabi for clients?", lambda p: has_skill(p, "Kajabi"),
     "Only Joy Bautista, whose CV is a scanned image: proves the scan was read, not skipped."),
    ("List everyone who speaks Portuguese", lambda p: speaks(p, "Portuguese"),
     "Mariana Silva sent her CV twice with two emails: she must appear once. Tomás Aguirre has basic Portuguese only."),
]

out = []
for i, (q, f, note) in enumerate(Q, 1):
    names = sorted(p["name"] for p in people if f(p))
    out.append({"n": i, "question": q, "expected": names, "no_match": not names, "why": note})
    print(i, q, "->", names or "NO MATCH")
    assert len(names) <= 5, "keep expected sets small enough to fit a top 5"
with open(os.path.join(ROOT, "data", "test-questions.json"), "w", encoding="utf-8") as fh:
    json.dump({"rule": "A question passes when the bot returns exactly the expected people (order does not matter), or says 'no good match' when nobody is expected. Any extra or missing person fails the question.", "questions": out}, fh, indent=1, ensure_ascii=False)
