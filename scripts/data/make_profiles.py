# Makes the ground-truth candidate profiles (made-up people) -> data/ground-truth/profiles.json
# The bot never reads this file. It is the answer key: CVs are rendered FROM it,
# and the test page's right answers are computed FROM it.
#   python3 scripts/data/make_profiles.py
import json, random, os

random.seed(20261219)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

# name, country, city, family, phone country code
PEOPLE = [
    # GoHighLevel / automation family
    ("Omar Haddad", "Lebanon", "Beirut", "ghl", "+961"),
    ("Rania Khoury", "Lebanon", "Jounieh", "ghl", "+961"),
    ("Youssef El-Masri", "Egypt", "Cairo", "ghl", "+20"),
    ("Lina Saad", "Jordan", "Amman", "ghl", "+962"),
    ("Mark Villanueva", "Philippines", "Cebu City", "ghl", "+63"),
    ("Joy Bautista", "Philippines", "Davao City", "ghl", "+63"),
    ("Carlos Mendoza", "Mexico", "Guadalajara", "ghl", "+52"),
    ("Hira Qureshi", "Pakistan", "Lahore", "ghl", "+92"),
    ("Nadia Fares", "Lebanon", "Tripoli", "ghl", "+961"),
    ("Kevin Otieno", "Kenya", "Nairobi", "ghl", "+254"),
    ("Sara Mansour", "Egypt", "Alexandria", "ghl", "+20"),
    # Customer success family
    ("Valentina Rojas", "Colombia", "Medellín", "cs", "+57"),
    ("Diego Herrera", "Colombia", "Bogotá", "cs", "+57"),
    ("Camila Torres", "Argentina", "Córdoba", "cs", "+54"),
    ("Mateo Fernández", "Argentina", "Buenos Aires", "cs", "+54"),
    ("Lucía Ramírez", "Mexico", "Monterrey", "cs", "+52"),
    ("Andrea Castillo", "Peru", "Lima", "cs", "+51"),
    ("Patricia Gomes", "Brazil", "Curitiba", "cs", "+55"),
    ("Grace Mwangi", "Kenya", "Mombasa", "cs", "+254"),
    ("Paolo Reyes", "Philippines", "Manila", "cs", "+63"),
    ("Chloé Abi Nader", "Lebanon", "Beirut", "cs", "+961"),
    ("Ahmed Tawfik", "Egypt", "Giza", "cs", "+20"),
    # Developers
    ("Piotr Nowak", "Poland", "Kraków", "dev", "+48"),
    ("Agnieszka Wiśniewska", "Poland", "Wrocław", "dev", "+48"),
    ("Rafael Souza", "Brazil", "São Paulo", "dev", "+55"),
    ("Santiago López", "Argentina", "Rosario", "dev", "+54"),
    ("Karim Nassar", "Lebanon", "Beirut", "dev", "+961"),
    ("Ali Raza", "Pakistan", "Karachi", "dev", "+92"),
    ("Arjun Mehta", "India", "Pune", "dev", "+91"),
    ("Miguel Santos", "Philippines", "Quezon City", "dev", "+63"),
    ("Thabo Nkosi", "South Africa", "Cape Town", "dev", "+27"),
    ("Dina Barakat", "Jordan", "Irbid", "dev", "+962"),
    ("Juan Pablo Ortiz", "Colombia", "Cali", "dev", "+57"),
    # Paid media
    ("Mariana Silva", "Brazil", "Rio de Janeiro", "ads", "+55"),
    ("Tomás Aguirre", "Chile", "Santiago", "ads", "+56"),
    ("Hassan Jaber", "Lebanon", "Saida", "ads", "+961"),
    ("Mona Adel", "Egypt", "Cairo", "ads", "+20"),
    ("Bilal Ahmed", "Pakistan", "Islamabad", "ads", "+92"),
    ("Ana Lima", "Brazil", "Belo Horizonte", "ads", "+55"),
    ("Nicole Garcia", "Philippines", "Makati", "ads", "+63"),
    ("Sipho Dlamini", "South Africa", "Johannesburg", "ads", "+27"),
    ("Valeria Cruz", "Mexico", "Puebla", "ads", "+52"),
    ("Rami Zein", "Jordan", "Amman", "ads", "+962"),
    # Executive assistant / bookkeeping
    ("Maricel Dela Cruz", "Philippines", "Iloilo City", "ea", "+63"),
    ("Kristine Mae Lopez", "Philippines", "Baguio", "ea", "+63"),
    ("Fatima Zahra Benali", "Morocco", "Casablanca", "ea", "+212"),
    ("Layla Hamdan", "Lebanon", "Zahle", "ea", "+961"),
    ("Noura Saleh", "Jordan", "Zarqa", "ea", "+962"),
    ("Gabriela Morales", "Mexico", "Mérida", "ea", "+52"),
    ("Isabel Navarro", "Colombia", "Barranquilla", "ea", "+57"),
    ("Priya Nair", "India", "Kochi", "ea", "+91"),
    ("Amina Yusuf", "Kenya", "Kisumu", "ea", "+254"),
    ("Zainab Malik", "Pakistan", "Faisalabad", "ea", "+92"),
    ("Elena Popescu", "Romania", "Cluj-Napoca", "ea", "+40"),
    ("Kofi Mensah", "Ghana", "Accra", "cs", "+233"),
]
assert len(PEOPLE) == 55, len(PEOPLE)

NATIVE = {
    "Lebanon": [("Arabic", "native"), ("French", "fluent")],
    "Egypt": [("Arabic", "native")], "Jordan": [("Arabic", "native")], "Morocco": [("Arabic", "native"), ("French", "fluent")],
    "Philippines": [("Tagalog", "native")], "Mexico": [("Spanish", "native")], "Colombia": [("Spanish", "native")],
    "Argentina": [("Spanish", "native")], "Peru": [("Spanish", "native")], "Chile": [("Spanish", "native")],
    "Brazil": [("Portuguese", "native")], "Pakistan": [("Urdu", "native")], "India": [("Hindi", "native"), ("Malayalam", "native")],
    "Kenya": [("Swahili", "native")], "South Africa": [("Zulu", "native")], "Poland": [("Polish", "native")],
    "Romania": [("Romanian", "native")], "Ghana": [("Twi", "native")],
}

COMPANIES = {
    "ghl": ["FunnelForge Agency", "LeadLoop Media", "Clickstack Digital", "BrightReach Marketing", "AutomateHQ", "Pinnacle Growth Partners", "SalesPilot Studio", "Nimbus Ops"],
    "cs": ["Ledgerly", "Tasklane", "Shipwise", "Helpora", "CloudKitchen POS", "Payflow", "Medibook", "RouteIQ"],
    "dev": ["Bytebridge Labs", "Kodex Software", "Northwind Apps", "Stackfold", "Parcelpath", "Finlo", "Greenline Tech", "Orbital Devs"],
    "ads": ["AdNorth Agency", "ScaleCart", "Clickmint", "Brandwave", "Pixel & Funnel", "GrowthGrid", "Adverta", "Lumen Commerce"],
    "ea": ["Carter & Wells LLP", "Hollis Realty Group", "Brightside Dental", "Meridian Consulting", "Oakridge Ventures", "Summit Legal PC", "Blue Harbor CPA", "Kensington Advisors"],
}

TITLES = {
    "ghl": ["GoHighLevel Specialist", "Marketing Automation Specialist", "CRM & Funnel Builder", "Automation Engineer", "Virtual Assistant (Marketing)"],
    "cs": ["Customer Success Manager", "Customer Support Specialist", "Onboarding Specialist", "Account Manager", "Support Team Lead"],
    "dev": ["Full-Stack Developer", "Frontend Developer", "Backend Developer", "Software Engineer", "Junior Web Developer"],
    "ads": ["Paid Media Buyer", "PPC Specialist", "Performance Marketer", "Digital Marketing Specialist", "Social Media Ads Manager"],
    "ea": ["Executive Assistant", "Virtual Assistant", "Bookkeeper", "Administrative Assistant", "Office Manager"],
}

SKILLS = {
    "ghl": ["GoHighLevel", "Zapier", "Make", "n8n", "ClickFunnels", "ActiveCampaign", "HubSpot", "Twilio", "Webhooks", "Email marketing", "WordPress", "Kajabi"],
    "cs": ["Customer Success", "Zendesk", "HubSpot", "Intercom", "Salesforce", "Freshdesk", "Onboarding", "Account management", "Gainsight", "Jira"],
    "dev": ["React", "Node.js", "TypeScript", "PostgreSQL", "AWS", "Python", "Django", "Next.js", "Docker", "MongoDB", "GraphQL", "Vue.js", "PHP", "Laravel"],
    "ads": ["Meta Ads", "Google Ads", "TikTok Ads", "Google Analytics", "Looker Studio", "Copywriting", "Shopify", "LinkedIn Ads"],
    "ea": ["Executive Assistant", "QuickBooks Online", "Xero", "Calendar management", "Google Workspace", "Microsoft Office", "Bookkeeping", "Data entry", "Clio", "Salesforce"],
}
# skill that marks the job type itself (counts as experience in that role)
CORE = {"ghl": ["GoHighLevel"], "cs": ["Customer Success"], "dev": [], "ads": [], "ea": ["Executive Assistant"]}

BULLETS = {
    "GoHighLevel": ["Built {n} sales funnels and pipelines in GoHighLevel for US clients", "Set up GoHighLevel workflows, calendars and SMS follow-ups", "Migrated agencies from ClickFunnels to GoHighLevel sub-accounts"],
    "Zapier": ["Connected forms, CRMs and Slack with Zapier (40+ zaps)"],
    "Make": ["Automated lead routing and reporting with Make (Integromat) scenarios"],
    "n8n": ["Built n8n workflows for lead intake, enrichment and Slack alerts"],
    "ClickFunnels": ["Designed ClickFunnels pages and upsell flows"],
    "ActiveCampaign": ["Wrote and automated ActiveCampaign email sequences"],
    "HubSpot": ["Managed HubSpot pipelines, tickets and reports"],
    "Twilio": ["Configured Twilio numbers and SMS campaigns"],
    "Webhooks": ["Integrated tools with REST APIs and webhooks"],
    "Email marketing": ["Ran newsletters and drip campaigns (open rate 38%)"],
    "WordPress": ["Built and maintained WordPress landing pages"],
    "Kajabi": ["Set up Kajabi courses, memberships and checkout pages for coaches"],
    "Customer Success": ["Owned a book of {n} SaaS accounts; cut churn by 18%", "Ran QBRs and renewal calls with US customers"],
    "Zendesk": ["Handled 60+ Zendesk tickets a day with 96% CSAT", "Built Zendesk macros and help-centre articles"],
    "Intercom": ["Answered live chat and built Intercom bots"],
    "Salesforce": ["Kept Salesforce accounts, cases and reports up to date"],
    "Freshdesk": ["Managed the Freshdesk queue and SLAs"],
    "Onboarding": ["Onboarded new customers with kickoff calls and training"],
    "Account management": ["Grew upsell revenue on assigned accounts"],
    "Gainsight": ["Tracked health scores in Gainsight"],
    "Jira": ["Escalated bugs to engineering in Jira"],
    "React": ["Built React components and dashboards used by {n}k users", "Rewrote a legacy jQuery front end in React with hooks"],
    "Node.js": ["Wrote Node.js / Express REST APIs", "Built background jobs and integrations in Node.js"],
    "TypeScript": ["Moved the codebase to TypeScript"],
    "PostgreSQL": ["Designed PostgreSQL schemas and tuned slow queries"],
    "AWS": ["Deployed services on AWS (Lambda, S3, RDS)"],
    "Python": ["Wrote Python scripts and data pipelines"],
    "Django": ["Built Django back ends and admin tools"],
    "Next.js": ["Shipped a Next.js marketing site and customer portal"],
    "Docker": ["Containerised apps with Docker"],
    "MongoDB": ["Modelled data in MongoDB"],
    "GraphQL": ["Built a GraphQL API layer"],
    "Vue.js": ["Built Vue.js single-page apps"],
    "PHP": ["Maintained PHP applications"],
    "Laravel": ["Built Laravel back ends"],
    "Meta Ads": ["Managed Meta Ads (Facebook/Instagram) budgets of ${n}k/month", "Ran creative tests on Meta Ads and cut CPL by 30%"],
    "Google Ads": ["Ran Google Ads search and Performance Max campaigns", "Managed Google Ads for local service businesses"],
    "TikTok Ads": ["Launched TikTok Ads campaigns for e-commerce brands"],
    "Google Analytics": ["Set up GA4 conversion tracking"],
    "Looker Studio": ["Built Looker Studio reports for clients"],
    "Copywriting": ["Wrote ad copy and landing page headlines"],
    "Shopify": ["Worked with Shopify stores and product feeds"],
    "LinkedIn Ads": ["Ran LinkedIn Ads lead-gen campaigns for B2B"],
    "Executive Assistant": ["Supported the managing partner: inbox, travel and calendar", "Acted as executive assistant to the CEO and two directors"],
    "QuickBooks Online": ["Reconciled accounts and ran payroll prep in QuickBooks Online", "Kept the books in QuickBooks Online (invoicing, bills, bank feeds)"],
    "Xero": ["Managed invoices and reconciliations in Xero"],
    "Calendar management": ["Managed calendars across three time zones"],
    "Google Workspace": ["Organised shared drives and docs in Google Workspace"],
    "Microsoft Office": ["Prepared reports in Excel and Word"],
    "Bookkeeping": ["Handled bookkeeping and month-end close"],
    "Data entry": ["Accurate data entry into the CRM"],
    "Clio": ["Managed matters, time entries and billing in Clio"],
}

def ym(y, m):
    return f"{y:04d}-{m:02d}"

def months_between(a, b):
    ay, am = map(int, a.split("-")); by, bm = map(int, b.split("-"))
    return (by - ay) * 12 + (bm - am)

def add_months(a, n):
    y, m = map(int, a.split("-")); t = y * 12 + (m - 1) + n
    return ym(t // 12, t % 12 + 1)

def make_person(i, spec, overrides=None):
    name, country, city, fam, cc = spec
    first = name.split()[0].lower().replace("é", "e").replace("í", "i").replace("ú", "u").replace("ó", "o").replace("á", "a")
    last = name.split()[-1].lower().replace("ś", "s").replace("á", "a").replace("é", "e").replace("í", "i").replace("-", "")
    domain = random.choice(["gmail.com", "outlook.com", "yahoo.com", "proton.me", "hotmail.com"])
    email = f"{first}.{last}{random.choice(['', '', str(random.randint(1, 99))])}@{domain}"
    phone = cc + " " + " ".join(str(random.randint(100, 999)) for _ in range(3))
    cv_year = random.choice([2025, 2026, 2026, 2026])
    cv_date = ym(cv_year, random.randint(1, 12 if cv_year == 2025 else 11))
    career_months = random.randint(18, 120)
    start = add_months(cv_date, -career_months)
    # split career into 1-4 jobs
    n_jobs = 1 if career_months < 30 else random.randint(2, 4)
    cuts = sorted(random.sample(range(6, career_months - 3), n_jobs - 1)) if n_jobs > 1 else []
    bounds = [0] + cuts + [career_months]
    jobs = []
    pool = SKILLS[fam]
    for j in range(n_jobs):
        s = add_months(start, bounds[j]); e = add_months(start, bounds[j + 1])
        is_last = j == n_jobs - 1
        k = random.randint(2, 4)
        skills = list(dict.fromkeys(CORE[fam] + random.sample(pool, k)))
        jobs.append({
            "title": random.choice(TITLES[fam]), "company": random.choice(COMPANIES[fam]),
            "start": s, "end": "present" if is_last else e, "skills": skills,
        })
    jobs.reverse()  # most recent first, like a CV
    langs = [{"name": n, "level": l} for n, l in NATIVE[country]]
    langs.append({"name": "English", "level": random.choice(["fluent", "fluent", "professional", "professional", "native" if country in ("Philippines", "Kenya", "South Africa", "India", "Ghana") else "fluent"])})
    rest = [s for s in pool if not any(s in jb["skills"] for jb in jobs)]
    extra_skills = random.sample(rest, min(2, len(rest)))
    p = {
        "id": f"P{i+1:02d}", "name": name, "email": email, "phone": phone, "city": city, "country": country, "family": fam,
        "linkedin": f"linkedin.com/in/{first}-{last}-{random.randint(100, 999)}",
        "cv_date": cv_date, "jobs": jobs, "listed_skills": extra_skills, "languages": langs,
        "education": random.choice(["B.Sc. Computer Science", "B.A. Business Administration", "B.A. English Literature", "B.Sc. Marketing", "Diploma in Accounting", "B.Com. Commerce", "B.A. Communication"]),
        "availability": random.choice(["Immediately", "2 weeks notice", "1 month notice"]),
        "rate": random.choice([8, 10, 12, 15, 18, 20, 25, 30, 35]),
        "summary": "",
    }
    if overrides:
        overrides(p)
    return p

def skill_months(p, skill):
    """Months of experience with a skill = union of months of jobs that used it, 'present' = the CV's own date."""
    months = set()
    for j in p["jobs"]:
        if skill in j["skills"]:
            end = p["cv_date"] if j["end"] == "present" else j["end"]
            for k in range(months_between(j["start"], end)):
                months.add(add_months(j["start"], k))
    return len(months)

def has_skill(p, skill):
    return skill_months(p, skill) > 0 or skill in p["listed_skills"]

# ---------- hand-placed facts the test questions rely on ----------
def ghl_arabic(years):
    def f(p):
        # the most recent job and the one before use GoHighLevel, for at least `years`
        for j in p["jobs"][:2]:
            if "GoHighLevel" not in j["skills"]:
                j["skills"].insert(0, "GoHighLevel")
        p["jobs"][0]["start"] = add_months(p["cv_date"], -int(years * 12))
        if len(p["jobs"]) > 1:
            p["jobs"][1]["end"] = p["jobs"][0]["start"]
            if months_between(p["jobs"][1]["start"], p["jobs"][1]["end"]) < 6:
                p["jobs"][1]["start"] = add_months(p["jobs"][1]["end"], -8)
    return f

def only_recent(skill, months):
    """The skill appears only in the most recent job, for exactly `months` months."""
    def f(p):
        for j in p["jobs"][1:]:
            if skill in j["skills"]:
                j["skills"].remove(skill)
                if not j["skills"]:
                    j["skills"].append("Email marketing" if p["family"] == "ghl" else "PHP")
        j = p["jobs"][0]
        if skill not in j["skills"]:
            j["skills"].append(skill)
        j["start"] = add_months(p["cv_date"], -months)
        if len(p["jobs"]) > 1:
            p["jobs"][1]["end"] = j["start"]
            if months_between(p["jobs"][1]["start"], p["jobs"][1]["end"]) < 6:
                p["jobs"][1]["start"] = add_months(j["start"], -10)
    return f

def strip(skill):
    def f(p):
        for j in p["jobs"]:
            if skill in j["skills"]:
                j["skills"].remove(skill)
                if not j["skills"]:
                    j["skills"].append(random.choice(SKILLS[p["family"]][1:]))
        if skill in p["listed_skills"]:
            p["listed_skills"].remove(skill)
    return f

def chain(*fs):
    def f(p):
        for g in fs:
            g(p)
    return f

def set_lang(name, level):
    def f(p):
        p["languages"] = [l for l in p["languages"] if l["name"] != name] + [{"name": name, "level": level}]
    return f

def ensure_job_skill(skill, months_min, job=0):
    def f(p):
        j = p["jobs"][job]
        if skill not in j["skills"]:
            j["skills"].append(skill)
        end = p["cv_date"] if j["end"] == "present" else j["end"]
        if months_between(j["start"], end) < months_min:
            j["start"] = add_months(end, -months_min)
            if job + 1 < len(p["jobs"]):
                p["jobs"][job + 1]["end"] = j["start"]
                if months_between(p["jobs"][job + 1]["start"], p["jobs"][job + 1]["end"]) < 4:
                    p["jobs"][job + 1]["start"] = add_months(j["start"], -6)
    return f

OV = {
    # Q1: 3+ years GoHighLevel and speaks Arabic -> Omar (4.5y), Youssef (3.2y), Lina (5y). Rania has 2y only, Nadia 1y.
    0: ghl_arabic(4.5), 2: ghl_arabic(3.2), 3: ghl_arabic(5.0), 1: only_recent("GoHighLevel", 24), 8: only_recent("GoHighLevel", 12),
    10: strip("GoHighLevel"),  # Sara (Egypt) - automation person without GHL
    # non-Arabic GHL experts (must NOT appear in Q1)
    4: ghl_arabic(6.0), 6: ghl_arabic(4.0),
    # Q9: Kajabi only on the scanned CV (Joy Bautista)
    5: chain(ensure_job_skill("Kajabi", 30)),
}
for i in range(len(PEOPLE)):
    if i != 5:
        OV[i] = chain(OV[i], strip("Kajabi")) if i in OV else strip("Kajabi")

profiles = [make_person(i, spec, OV.get(i)) for i, spec in enumerate(PEOPLE)]

# n8n: nobody has it, except the updated CV of Hira Qureshi (added below)
for p in profiles:
    strip("n8n")(p)

# Q6: nobody has Salesforce CPQ (some have Salesforce) - nothing to do, CPQ never appears.
# Q2: React 4+ years AND Node.js -> make a clear set
by = {p["name"]: p for p in profiles}
for nm in ["Piotr Nowak", "Santiago López"]:
    ensure_job_skill("React", 56)(by[nm]); ensure_job_skill("Node.js", 40)(by[nm])
only_recent("React", 30)(by["Karim Nassar"]); ensure_job_skill("Node.js", 30)(by["Karim Nassar"])  # under 4y React
# keep React+Node limited to the hand-picked people
for p in profiles:
    if p["family"] == "dev" and p["name"] not in ("Piotr Nowak", "Santiago López", "Karim Nassar", "Rafael Souza"):
        strip("Node.js")(p)
# Q3: Spanish + Zendesk customer success
for nm in ["Valentina Rojas", "Lucía Ramírez"]:
    ensure_job_skill("Zendesk", 24)(by[nm]); ensure_job_skill("Customer Success", 24)(by[nm])
for p in profiles:
    if p["family"] != "cs" or p["name"] in ("Valentina Rojas", "Lucía Ramírez", "Paolo Reyes"):
        continue
    if any(l["name"] == "Spanish" for l in p["languages"]):
        strip("Zendesk")(p)
ensure_job_skill("Zendesk", 20)(by["Paolo Reyes"])  # Zendesk but no Spanish
set_lang("Spanish", "basic")(by["Paolo Reyes"])       # basic Spanish does not count as "speaks"
# Q4: QuickBooks + 2+ years executive assistant
for nm in ["Maricel Dela Cruz", "Layla Hamdan", "Gabriela Morales"]:
    ensure_job_skill("Executive Assistant", 30)(by[nm]); ensure_job_skill("QuickBooks Online", 12)(by[nm])
for p in profiles:
    if p["family"] == "ea" and p["name"] not in ("Maricel Dela Cruz", "Layla Hamdan", "Gabriela Morales", "Priya Nair"):
        strip("QuickBooks Online")(p)
# Priya: QuickBooks but only 1 year as EA (must not match)
pr = by["Priya Nair"]
pr["jobs"] = [{"title": "Bookkeeper", "company": "Blue Harbor CPA", "start": add_months(pr["cv_date"], -40), "end": "present", "skills": ["QuickBooks Online", "Bookkeeping"]},
              {"title": "Executive Assistant", "company": "Meridian Consulting", "start": add_months(pr["cv_date"], -52), "end": add_months(pr["cv_date"], -40), "skills": ["Executive Assistant", "Calendar management"]}]
# Q5: Meta Ads 3+ years and Google Ads
for nm in ["Mariana Silva", "Hassan Jaber", "Nicole Garcia"]:
    ensure_job_skill("Meta Ads", 40)(by[nm]); ensure_job_skill("Google Ads", 18)(by[nm])
for p in profiles:
    if p["family"] == "ads" and p["name"] not in ("Mariana Silva", "Hassan Jaber", "Nicole Garcia", "Bilal Ahmed"):
        strip("Google Ads")(p)
ensure_job_skill("Meta Ads", 20)(by["Bilal Ahmed"]); ensure_job_skill("Google Ads", 20)(by["Bilal Ahmed"])  # Meta under 3y
for p in profiles:
    if p["family"] != "ads":
        strip("Meta Ads")(p); strip("Google Ads")(p)
# Q7 (10+ years of GHL) -> impossible, nobody.

# CVs printed without any date: 'present' means today, so their CV date is this month
for p in profiles:
    if p["name"] in ("Kevin Otieno", "Amina Yusuf", "Sipho Dlamini"):
        p["cv_date"] = "2026-12"

# GoHighLevel launched in 2018: no job before mid-2018 can use it
for p in profiles:
    for j in p["jobs"]:
        if "GoHighLevel" in j["skills"] and j["start"] < "2018-06":
            j["skills"].remove("GoHighLevel")
            if not j["skills"]:
                j["skills"] = ["Email marketing", "WordPress"]

# job titles must agree with the skills (a "GoHighLevel Specialist" job without GoHighLevel would be a lie)
TITLE_NEEDS = {"GoHighLevel Specialist": ("GoHighLevel", "Marketing Automation Specialist"),
               "Executive Assistant": ("Executive Assistant", "Administrative Assistant"),
               "Customer Success Manager": ("Customer Success", "Customer Support Specialist")}
for p in profiles:
    for j in p["jobs"]:
        if j["title"] in TITLE_NEEDS and TITLE_NEEDS[j["title"]][0] not in j["skills"]:
            j["title"] = TITLE_NEEDS[j["title"]][1]
    if p["family"] != "ea":
        for j in p["jobs"]:
            if j["title"] in ("Administrative Assistant",) and "Executive Assistant" in j["skills"]:
                j["skills"].remove("Executive Assistant")

# summaries
for p in profiles:
    top = p["jobs"][0]
    yrs = (sum(months_between(j["start"], p["cv_date"] if j["end"] == "present" else j["end"]) for j in p["jobs"]) // 12)
    p["summary"] = f"Remote {top['title'].lower()}, {max(yrs,1)} years of work experience in total, mostly with US and European clients. Based in {p['city']}, {p['country']}; happy to work US hours."

# ---------- the messy cases ----------
# Updated CV #1: Hira Qureshi - new CV adds a job with n8n (Q8). Old CV has no n8n.
hira = by["Hira Qureshi"]
hira["cv_date"] = "2025-03"
for j in hira["jobs"]:
    if j["end"] == "present":
        j["end"] = "present"
hira["summary"] = "Marketing automation and funnel builder for US agencies. Based in Lahore, Pakistan; happy to work US hours."
hira_v2 = json.loads(json.dumps(hira))
hira_v2["cv_date"] = "2026-11"
old_top = hira_v2["jobs"][0]; old_top["end"] = "2025-06"
hira_v2["jobs"].insert(0, {"title": "Automation Engineer", "company": "Nimbus Ops", "start": "2025-07", "end": "present", "skills": ["n8n", "GoHighLevel", "Webhooks"]})
hira_v2["summary"] = "Automation engineer (n8n, GoHighLevel) with 6+ years helping US agencies. Based in Lahore; works US Eastern hours."

# Updated CV #2: Ali Raza - old CV (2024) has 2y React; new CV (2026) has 4.5y React + Node.js (Q2).
ali = by["Ali Raza"]
ali["cv_date"] = "2024-05"
ali["jobs"] = [{"title": "Junior Web Developer", "company": "Kodex Software", "start": "2022-05", "end": "present", "skills": ["React", "PHP"]},
               {"title": "Intern", "company": "Greenline Tech", "start": "2021-09", "end": "2022-04", "skills": ["PHP", "Laravel"]}]
ali["summary"] = "Junior web developer (React, PHP, Laravel), about 2.5 years of work experience. Based in Karachi, Pakistan; happy to work US hours."
ali_v2 = json.loads(json.dumps(ali))
ali_v2["cv_date"] = "2026-10"
ali_v2["jobs"] = [{"title": "Full-Stack Developer", "company": "Finlo", "start": "2024-06", "end": "present", "skills": ["React", "Node.js", "TypeScript", "PostgreSQL"]},
                  {"title": "Junior Web Developer", "company": "Kodex Software", "start": "2022-05", "end": "2024-05", "skills": ["React", "PHP"]},
                  {"title": "Intern", "company": "Greenline Tech", "start": "2021-09", "end": "2022-04", "skills": ["PHP", "Laravel"]}]
ali_v2["summary"] = "Full-stack developer (React, Node.js, TypeScript). 5 years building web apps for fintech. Karachi, works US hours."

# Duplicate #3: Mariana Silva appears twice with a different email (same phone and name)
mariana_alt_email = "mari.silva.ads@gmail.com"

# Q10 Portuguese: Brazilians (Patricia, Rafael, Mariana, Ana). Mariana appears twice -> must be listed once.
by["Rafael Souza"]["languages"] = [{"name": "Portuguese", "level": "native"}, {"name": "English", "level": "fluent"}, {"name": "Spanish", "level": "professional"}]
set_lang("Portuguese", "basic")(by["Tomás Aguirre"])  # basic: must not count

out = {
    "today": "2026-12-19",
    "profiles": profiles,
    "updated": {"Hira Qureshi": hira_v2, "Ali Raza": ali_v2},
    "duplicates": {"Mariana Silva": {"alt_email": mariana_alt_email}},
}
os.makedirs(os.path.join(ROOT, "data", "ground-truth"), exist_ok=True)
with open(os.path.join(ROOT, "data", "ground-truth", "profiles.json"), "w", encoding="utf-8") as f:
    json.dump(out, f, indent=1, ensure_ascii=False)
print("profiles:", len(profiles))
