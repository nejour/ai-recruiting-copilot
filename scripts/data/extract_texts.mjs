// Dev helper: the text the workflow will get from each CV, made locally, for the offline tests.
// PDFs: pdftotext (n8n uses pdf.js: same text, same order). Word: our own reader (lib/files.mjs).
// Scanned PDF: tesseract OCR (stands in for Gemini's OCR).   node scripts/data/extract_texts.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { docxText, textQuality } from "../../lib/files.mjs";
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const dir = path.join(ROOT, "data/cvs");
const out = {};
for (const f of fs.readdirSync(dir).sort()) {
  const p = path.join(dir, f);
  let text, method;
  if (f.endsWith(".docx")) { text = docxText(new Uint8Array(fs.readFileSync(p))); method = "docx"; }
  else {
    text = execFileSync("pdftotext", ["-enc", "UTF-8", p, "-"]).toString();
    method = "pdf_text";
    if (!textQuality(text).ok) {
      const tmp = fs.mkdtempSync("/tmp/ocr-");
      execFileSync("pdftoppm", ["-r", "200", "-png", p, path.join(tmp, "pg")]);
      text = fs.readdirSync(tmp).sort().map((x) => execFileSync("tesseract", [path.join(tmp, x), "-"], { stdio: ["ignore", "pipe", "ignore"] }).toString()).join("\n");
      method = "ocr";
    }
  }
  out[f] = { method, text };
}
fs.writeFileSync(path.join(ROOT, "data/ground-truth/cv-texts.json"), JSON.stringify(out, null, 1));
console.log(Object.keys(out).length, "texts;", Object.values(out).filter((x) => x.method === "ocr").length, "by OCR");
