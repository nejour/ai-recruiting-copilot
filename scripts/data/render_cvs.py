# Renders the ground-truth profiles into 60 messy CV files in data/cvs/ (PDF and Word).
#   python3 scripts/data/render_cvs.py
# Messy on purpose:
#   - 1 scanned, image-only PDF (Joy Bautista)
#   - 3 people appear twice: Omar Haddad (same file twice), Valentina Rojas (same CV as PDF and Word),
#     Mariana Silva (second CV with another email, same phone)
#   - 2 people with an updated CV: Hira Qureshi (new CV adds n8n), Ali Raza (new CV: 4+ years React)
#   - mixed date formats, skill spellings (GHL / HighLevel, QBO, NodeJS...), language levels (C1, B2, "mother tongue")
import json, os, random, shutil, subprocess, tempfile, zlib
from reportlab.lib.pagesizes import LETTER
from reportlab.lib.units import inch
from reportlab.lib import colors
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from docx import Document
from docx.shared import Pt
from PIL import Image, ImageFilter
import numpy as np

random.seed(7)
ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "data", "cvs")
gt = json.load(open(os.path.join(ROOT, "data", "ground-truth", "profiles.json"), encoding="utf-8"))

MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"]
ALIASES = {
    "GoHighLevel": ["GoHighLevel", "GHL", "HighLevel", "Go High Level"],
    "QuickBooks Online": ["QuickBooks Online", "QBO", "Quickbooks Online"],
    "Node.js": ["Node.js", "NodeJS", "Node JS"],
    "React": ["React", "React.js", "ReactJS"],
    "Meta Ads": ["Meta Ads", "Facebook Ads", "Facebook & Instagram Ads"],
    "Google Ads": ["Google Ads", "Google AdWords"],
    "Executive Assistant": ["Executive Assistant", "executive assistant"],
    "Make": ["Make", "Make.com (Integromat)"],
    "PostgreSQL": ["PostgreSQL", "Postgres"],
}
LEVELS = {
    "native": ["Native", "Mother tongue", "native speaker"],
    "fluent": ["Fluent", "C1", "Full professional proficiency", "C2"],
    "professional": ["Professional working proficiency", "B2", "Conversational", "Good"],
    "basic": ["Basic", "A2", "Beginner", "Elementary"],
}
DATE_STYLES = ["mon", "mm/yyyy", "iso", "month", "mon."]
PRESENT = {"mon": "Present", "mm/yyyy": "now", "iso": "current", "month": "Present", "mon.": "Today"}

import make_profiles  # noqa: E402
BULLETS = make_profiles.BULLETS
BULLETS["GoHighLevel"] = ["Built {n} sales funnels and pipelines in {GoHighLevel} for US clients", "Set up {GoHighLevel} workflows, calendars and SMS follow-ups", "Moved agency clients into {GoHighLevel} sub-accounts and snapshots"]
BULLETS["Executive Assistant"] = ["Supported the managing partner as {Executive Assistant}: inbox, travel and calendar", "Worked as {Executive Assistant} to the CEO and two directors"]
BULLETS["QuickBooks Online"] = ["Reconciled accounts and prepared payroll in {QuickBooks Online}", "Kept the books in {QuickBooks Online} (invoicing, bills, bank feeds)"]
BULLETS["React"] = ["Built {React} components and dashboards used by {n}k users", "Rewrote a legacy jQuery front end in {React} with hooks"]
BULLETS["Node.js"] = ["Wrote {Node.js} / Express REST APIs", "Built background jobs and integrations in {Node.js}"]
BULLETS["Meta Ads"] = ["Managed {Meta Ads} budgets of ${n}k/month", "Ran creative tests on {Meta Ads} and cut CPL by 30%"]
BULLETS["Google Ads"] = ["Ran {Google Ads} search and Performance Max campaigns", "Managed {Google Ads} for local service businesses"]
BULLETS["Make"] = ["Automated lead routing and reporting with {Make} scenarios"]
BULLETS["PostgreSQL"] = ["Designed {PostgreSQL} schemas and tuned slow queries"]
BULLETS["Customer Success"] = ["Customer success for a book of {n} SaaS accounts; cut churn by 18%", "Ran customer success QBRs and renewal calls with US customers"]
BULLETS["Account management"] = ["Account management: grew upsell revenue on assigned accounts"]
BULLETS["Google Analytics"] = ["Set up Google Analytics (GA4) conversion tracking"]

class CV:
    """One rendering: picks aliases, date style and level words once per CV."""
    def __init__(self, p, rnd, email=None, date_style=None, year_only=False, with_date=True):
        self.p, self.r = p, rnd
        self.email = p["email"] if email is None else email
        self.alias = {k: rnd.choice(v) for k, v in ALIASES.items()}
        self.ds = date_style or rnd.choice(DATE_STYLES)
        self.year_only = year_only
        self.with_date = with_date
        self.tools_line = rnd.random() < 0.5
        self._b = {}
        self._langs = None

    def s(self, skill):
        return self.alias.get(skill, skill)

    def d(self, v):
        if v == "present":
            return PRESENT[self.ds]
        y, m = map(int, v.split("-"))
        if self.year_only:
            return str(y)
        return {"mon": f"{MONTHS[m-1][:3]} {y}", "mm/yyyy": f"{m:02d}/{y}", "iso": f"{y}-{m:02d}",
                "month": f"{MONTHS[m-1]} {y}", "mon.": f"{MONTHS[m-1][:3]}. {y}"}[self.ds]

    def updated_line(self):
        y, m = map(int, self.p["cv_date"].split("-"))
        return self.r.choice([f"Last updated: {MONTHS[m-1]} {y}", f"Updated {MONTHS[m-1][:3]} {y}", f"CV updated {m:02d}/{y}", f"Rev. {y}-{m:02d}"])

    def bullets(self, job):
        key = id(job)
        if key in self._b:
            return self._b[key]
        out = []
        for sk in job["skills"]:
            tpl = self.r.choice(BULLETS.get(sk, ["Worked with {" + sk + "}"]))
            txt = tpl.replace("{n}", str(self.r.randint(3, 60)))
            for k in ALIASES:
                txt = txt.replace("{" + k + "}", self.s(k))
            txt = txt.replace("{" + sk + "}", self.s(sk))
            out.append(txt)
        self._b[key] = out
        return out

    def ideal(self):
        """What a perfect AI reader should return for this CV (used by the offline tests)."""
        p = self.p
        def dd(v):
            if v == "present":
                return "present"
            return v[:4] if self.year_only else v
        return {
            "full_name": p["name"], "email": self.email or "", "phone": p["phone"], "linkedin": p["linkedin"],
            "city": p["city"], "country": p["country"], "headline": self.headline(),
            "cv_date": p["cv_date"] if self.with_date else "",
            "jobs": [{"title": j["title"], "company": j["company"], "start": dd(j["start"]), "end": dd(j["end"]),
                      "skills": [self.s(x) for x in j["skills"]], "evidence": j["title"] + "\n" + "\n".join(self.bullets(j))} for j in p["jobs"]],
            "skills_listed": self.all_skills(),
            "languages": [{"name": l["name"], "level": ln.split(": ", 1)[1]} for l, ln in zip(p["languages"], self._langs)],
            "education": p["education"], "availability": p["availability"], "rate_usd_per_hour": p["rate"],
        }

    def lang_lines(self):
        if self._langs is None:
            self._langs = [f"{l['name']}: {self.r.choice(LEVELS[l['level']])}" for l in self.p["languages"]]
        return self._langs

    def all_skills(self):
        seen = []
        for j in self.p["jobs"]:
            for s in j["skills"]:
                if s not in seen:
                    seen.append(s)
        for s in self.p["listed_skills"]:
            if s not in seen:
                seen.append(s)
        return [self.s(s) for s in seen]

    def contact(self):
        bits = [self.p["city"] + ", " + self.p["country"], self.p["phone"]]
        if self.email:
            bits.insert(0, self.email)
        bits.append(self.p["linkedin"])
        return " · ".join(bits)

    def headline(self):
        return self.p["jobs"][0]["title"]


def pdf_classic(cv, path):
    st = getSampleStyleSheet()
    H = ParagraphStyle("h", parent=st["Heading1"], fontSize=20, spaceAfter=2)
    S = ParagraphStyle("s", parent=st["Normal"], fontSize=9.5, textColor=colors.HexColor("#444444"))
    H2 = ParagraphStyle("h2", parent=st["Heading3"], fontSize=11.5, spaceBefore=10, spaceAfter=3, textColor=colors.HexColor("#1f3b6f"))
    B = ParagraphStyle("b", parent=st["Normal"], fontSize=10, leading=13)
    p = cv.p
    els = [Paragraph(p["name"], H), Paragraph(cv.headline(), S), Paragraph(cv.contact(), S)]
    if cv.with_date:
        els.append(Paragraph(cv.updated_line(), S))
    els += [Paragraph("Summary", H2), Paragraph(p["summary"], B), Paragraph("Experience", H2)]
    for j in p["jobs"]:
        els.append(Paragraph(f"<b>{j['title']}</b>, {j['company']} ({cv.d(j['start'])} – {cv.d(j['end'])})", B))
        for b in cv.bullets(j):
            els.append(Paragraph("• " + b, B))
        if cv.tools_line:
            els.append(Paragraph("<i>Tools: " + ", ".join(cv.s(s) for s in j["skills"]) + "</i>", B))
        els.append(Spacer(1, 5))
    els += [Paragraph("Skills", H2), Paragraph(", ".join(cv.all_skills()), B),
            Paragraph("Languages", H2), Paragraph("<br/>".join(cv.lang_lines()), B),
            Paragraph("Education", H2), Paragraph(p["education"], B),
            Paragraph("Availability", H2), Paragraph(f"{p['availability']}. Expected rate: ${p['rate']}/hour.", B)]
    SimpleDocTemplate(path, pagesize=LETTER, leftMargin=0.8 * inch, rightMargin=0.8 * inch, topMargin=0.6 * inch, bottomMargin=0.6 * inch,
                      title=f"{p['name']} CV", author=p["name"]).build(els)


def pdf_sidebar(cv, path):
    st = getSampleStyleSheet()
    H = ParagraphStyle("h", parent=st["Heading1"], fontSize=18)
    S = ParagraphStyle("s", parent=st["Normal"], fontSize=9, leading=12)
    B = ParagraphStyle("b", parent=st["Normal"], fontSize=9.5, leading=12.5)
    H2 = ParagraphStyle("h2", parent=st["Heading4"], fontSize=10.5, spaceBefore=6, textColor=colors.HexColor("#7a2e0e"))
    p = cv.p
    left = [Paragraph("<b>CONTACT</b>", H2)] + [Paragraph(x, S) for x in cv.contact().split(" · ")]
    left += [Paragraph("<b>SKILLS</b>", H2)] + [Paragraph("- " + s, S) for s in cv.all_skills()]
    left += [Paragraph("<b>LANGUAGES</b>", H2)] + [Paragraph(x, S) for x in cv.lang_lines()]
    left += [Paragraph("<b>EDUCATION</b>", H2), Paragraph(p["education"], S)]
    right = [Paragraph(p["name"], H), Paragraph(cv.headline(), B)]
    if cv.with_date:
        right.append(Paragraph(cv.updated_line(), S))
    right += [Paragraph("<b>PROFILE</b>", H2), Paragraph(p["summary"], B), Paragraph("<b>WORK HISTORY</b>", H2)]
    for j in p["jobs"]:
        right.append(Paragraph(f"<b>{j['company']}</b> | {j['title']} | {cv.d(j['start'])} - {cv.d(j['end'])}", B))
        for b in cv.bullets(j):
            right.append(Paragraph("– " + b, B))
        right.append(Spacer(1, 4))
    right.append(Paragraph(f"<b>AVAILABILITY</b>: {p['availability']} · ${p['rate']}/hr", B))
    t = Table([[left, right]], colWidths=[2.1 * inch, 5.0 * inch])
    t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("BACKGROUND", (0, 0), (0, 0), colors.HexColor("#f2efe9")),
                           ("LEFTPADDING", (0, 0), (-1, -1), 8), ("RIGHTPADDING", (0, 0), (-1, -1), 8)]))
    SimpleDocTemplate(path, pagesize=LETTER, leftMargin=0.5 * inch, rightMargin=0.5 * inch, topMargin=0.5 * inch, bottomMargin=0.5 * inch).build([t])


def docx_simple(cv, path):
    p = cv.p
    d = Document()
    d.styles["Normal"].font.name = "Calibri"; d.styles["Normal"].font.size = Pt(10.5)
    d.add_heading(p["name"], 0)
    d.add_paragraph(cv.headline())
    d.add_paragraph(cv.contact())
    if cv.with_date:
        d.add_paragraph(cv.updated_line())
    d.add_heading("About me", 2); d.add_paragraph(p["summary"])
    d.add_heading("Professional experience", 2)
    for j in p["jobs"]:
        para = d.add_paragraph(); r = para.add_run(f"{j['title']} – {j['company']}"); r.bold = True
        para.add_run(f"\n{cv.d(j['start'])} to {cv.d(j['end'])}")
        for b in cv.bullets(j):
            d.add_paragraph(b, style="List Bullet")
        if cv.tools_line:
            d.add_paragraph("Tools used: " + ", ".join(cv.s(s) for s in j["skills"]))
    d.add_heading("Skills", 2); d.add_paragraph(" | ".join(cv.all_skills()))
    d.add_heading("Languages", 2)
    for x in cv.lang_lines():
        d.add_paragraph(x, style="List Bullet")
    d.add_heading("Education", 2); d.add_paragraph(p["education"])
    d.add_paragraph(f"Availability: {p['availability']}. Rate: ${p['rate']}/hr")
    d.core_properties.author = p["name"]
    d.save(path)


def docx_table(cv, path):
    p = cv.p
    d = Document()
    d.styles["Normal"].font.size = Pt(10)
    t = d.add_table(rows=1, cols=2)
    t.cell(0, 0).text = p["name"].upper() + "\n" + cv.headline()
    t.cell(0, 1).text = cv.contact().replace(" · ", "\n") + ("\n" + cv.updated_line() if cv.with_date else "")
    d.add_paragraph(p["summary"])
    d.add_paragraph().add_run("EMPLOYMENT").bold = True
    for j in p["jobs"]:
        d.add_paragraph(f"{cv.d(j['start'])} – {cv.d(j['end'])}    {j['title']}, {j['company']}")
        for b in cv.bullets(j):
            d.add_paragraph("• " + b)
    d.add_paragraph().add_run("SKILLS & LANGUAGES").bold = True
    t2 = d.add_table(rows=1, cols=2)
    t2.cell(0, 0).text = "\n".join(cv.all_skills())
    t2.cell(0, 1).text = "\n".join(cv.lang_lines())
    d.add_paragraph(f"Education: {p['education']}")
    d.add_paragraph(f"Notice: {p['availability']} | ${p['rate']} per hour")
    d.save(path)


def scan(pdf_in, pdf_out):
    """Turn a PDF into an image-only 'scanned' PDF: grey, slightly rotated, noisy, JPEG."""
    tmp = tempfile.mkdtemp()
    subprocess.run(["pdftoppm", "-r", "130", "-gray", "-png", pdf_in, os.path.join(tmp, "pg")], check=True)
    pages = []
    for f in sorted(os.listdir(tmp)):
        im = Image.open(os.path.join(tmp, f)).convert("L").rotate(0.8, expand=True, fillcolor=235)
        a = np.asarray(im).astype(np.int16)
        a = np.clip(a * 0.92 + 14 + np.random.default_rng(3).normal(0, 9, a.shape), 0, 255).astype(np.uint8)
        im = Image.fromarray(a).filter(ImageFilter.GaussianBlur(0.5))
        out = os.path.join(tmp, f + ".jpg"); im.save(out, quality=70); pages.append(out)
    import img2pdf
    with open(pdf_out, "wb") as fh:
        fh.write(img2pdf.convert(pages))
    shutil.rmtree(tmp)


FILE_PATTERNS = ["{First}_{Last}_CV", "CV - {First} {Last}", "{first} {last} cv final", "Resume - {First} {Last}", "{First}{Last}_Resume_2026", "{Last}, {First} - CV"]

def fname(p, rnd):
    first, last = p["name"].split()[0], p["name"].split()[-1]
    return rnd.choice(FILE_PATTERNS).format(First=first, Last=last, first=first.lower(), last=last.lower())


def main():
    if os.path.isdir(OUT):
        shutil.rmtree(OUT)
    os.makedirs(OUT)
    rnd = random.Random(11)
    manifest = []
    renderers = [("pdf", pdf_classic), ("pdf", pdf_sidebar), ("docx", docx_simple), ("docx", docx_table)]
    by = {p["name"]: p for p in gt["profiles"]}
    year_only = {"Elena Popescu", "Thabo Nkosi"}
    no_date = {"Kevin Otieno", "Amina Yusuf", "Sipho Dlamini"}
    special = {"Omar Haddad", "Valentina Rojas", "Mariana Silva", "Hira Qureshi", "Ali Raza", "Joy Bautista"}

    def emit(p, kind, fn, name, note, **kw):
        cv = CV(p, random.Random(zlib.crc32(name.encode())), year_only=p["name"] in year_only, with_date=p["name"] not in no_date, **kw)
        path = os.path.join(OUT, name + "." + kind)
        fn(cv, path)
        manifest.append({"file": name + "." + kind, "person": p["name"], "note": note, "ideal": cv.ideal()})
        return path

    for p in gt["profiles"]:
        if p["name"] in special:
            continue
        kind, fn = rnd.choice(renderers)
        email = None
        if p["name"] == "Kofi Mensah":
            email = ""  # CV with no email, phone only
        emit(p, kind, fn, fname(p, rnd), "", email=email)

    # 1. Omar Haddad: the exact same file twice
    path = emit(by["Omar Haddad"], "pdf", pdf_classic, "Omar_Haddad_CV", "duplicate: same file uploaded twice")
    shutil.copy(path, os.path.join(OUT, "CV - Omar Haddad (1).pdf"))
    manifest.append({"file": "CV - Omar Haddad (1).pdf", "person": "Omar Haddad", "note": "duplicate: byte-identical copy", "ideal": manifest[-1]["ideal"]})
    # 2. Valentina Rojas: same CV as PDF and as Word
    emit(by["Valentina Rojas"], "pdf", pdf_sidebar, "Valentina_Rojas_CV", "duplicate: same CV also sent as Word")
    emit(by["Valentina Rojas"], "docx", docx_simple, "Valentina Rojas - Resume", "duplicate: same CV also sent as PDF")
    # 3. Mariana Silva: second CV with a different email (same phone and name)
    emit(by["Mariana Silva"], "pdf", pdf_classic, "Mariana_Silva_CV", "duplicate: also sent with another email")
    emit(by["Mariana Silva"], "docx", docx_table, "Mariana S - Paid Media", "duplicate: different email, same phone",
         email=gt["duplicates"]["Mariana Silva"]["alt_email"])
    # Updated CVs. Hira: the NEW one comes first alphabetically, so it is uploaded before the old one.
    emit(gt["updated"]["Hira Qureshi"], "pdf", pdf_classic, "Hira Qureshi - Automation Engineer", "updated CV (Nov 2026): adds n8n")
    emit(by["Hira Qureshi"], "docx", docx_simple, "Hira_Qureshi_CV", "old CV (Mar 2025): must NOT replace the newer one")
    emit(by["Ali Raza"], "pdf", pdf_sidebar, "Ali Raza CV", "old CV (May 2024): 2 years React")
    emit(gt["updated"]["Ali Raza"], "docx", docx_table, "Ali-Raza-Resume", "updated CV (Oct 2026): replaces the old one")
    # Scanned, image-only
    tmp = os.path.join(tempfile.mkdtemp(), "joy.pdf")
    joy = CV(by["Joy Bautista"], random.Random(5))
    pdf_classic(joy, tmp)
    scan(tmp, os.path.join(OUT, "Joy Bautista - scanned CV.pdf"))
    manifest.append({"file": "Joy Bautista - scanned CV.pdf", "person": "Joy Bautista", "note": "scanned: image only, no text layer", "ideal": joy.ideal()})

    files = sorted(os.listdir(OUT))
    assert len(files) == 60, len(files)
    manifest.sort(key=lambda m: m["file"])
    with open(os.path.join(ROOT, "data", "cvs-index.json"), "w", encoding="utf-8") as fh:
        json.dump(files, fh, ensure_ascii=False)
    with open(os.path.join(ROOT, "data", "ground-truth", "cv-files.json"), "w", encoding="utf-8") as fh:
        json.dump(manifest, fh, indent=1, ensure_ascii=False)
    kinds = {}
    for f in files:
        kinds[f.rsplit(".", 1)[1]] = kinds.get(f.rsplit(".", 1)[1], 0) + 1
    print(len(files), "files", kinds)

if __name__ == "__main__":
    main()
