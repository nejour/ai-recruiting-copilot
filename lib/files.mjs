import { utf8Decode } from "./util.mjs";

// Reading CV files inside n8n without extra modules.
// n8n Code nodes cannot load zlib, so Word (.docx) files are unzipped here in
// plain JavaScript: a .docx is a zip, and the text lives in word/document.xml.
// PDFs use n8n's "Extract from File" node; scans and images go to Gemini (OCR).

// ---------- file type ----------
export function detectKind(fileName, mime, bytes) {
  const name = String(fileName || "").toLowerCase();
  const b = bytes || [];
  const head = (n) => Array.from(b.slice(0, n));
  const isZip = b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
  const isPdf = b.length > 4 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF
  const isOle = head(4).join(",") === "208,207,17,224"; // old .doc
  const isPng = b.length > 3 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e;
  const isJpg = b.length > 2 && b[0] === 0xff && b[1] === 0xd8;
  if (isPdf) return { kind: "pdf", mime: "application/pdf" };
  if (isZip && (name.endsWith(".docx") || /wordprocessingml/.test(mime || ""))) return { kind: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" };
  if (isZip) return { kind: "docx", mime: "application/zip" }; // we try; unzip tells us if it is not Word
  if (isPng) return { kind: "image", mime: "image/png" };
  if (isJpg) return { kind: "image", mime: "image/jpeg" };
  if (isOle || name.endsWith(".doc")) return { kind: "unsupported", mime: "application/msword", why: "Old Word format (.doc). Save it as .docx or PDF and upload again." };
  if (name.endsWith(".txt")) return { kind: "text", mime: "text/plain" };
  return { kind: "unsupported", mime: mime || "application/octet-stream", why: `This file type can't be read (${name.split(".").pop() || "unknown"}). Upload a PDF or Word file.` };
}

// ---------- raw DEFLATE (RFC 1951) ----------
const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

function huffman(lengths) {
  const counts = new Uint16Array(16), offs = new Uint16Array(16);
  for (const l of lengths) counts[l]++;
  counts[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + counts[i - 1];
  const symbols = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) if (lengths[i]) symbols[offs[lengths[i]]++] = i;
  return { counts, symbols };
}

export function inflateRaw(src) {
  let pos = 0, bit = 0;
  const out = [];
  const need = () => { if (pos >= src.length) throw new Error("Corrupt Word file (data ended early)"); };
  const bits = (n) => {
    let v = 0;
    for (let i = 0; i < n; i++) { need(); v |= ((src[pos] >> bit) & 1) << i; if (++bit === 8) { bit = 0; pos++; } }
    return v;
  };
  const decode = (h) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      need(); code |= (src[pos] >> bit) & 1; if (++bit === 8) { bit = 0; pos++; }
      const c = h.counts[len];
      if (code - c < first) return h.symbols[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new Error("Corrupt Word file (bad code)");
  };
  let fixedL = null, fixedD = null;
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      if (bit) { bit = 0; pos++; }
      const len = src[pos] | (src[pos + 1] << 8); pos += 4;
      for (let i = 0; i < len; i++) out.push(src[pos++]);
      continue;
    }
    let lit, dist;
    if (type === 1) {
      if (!fixedL) {
        const l = new Array(288).fill(8, 0, 144).fill(9, 144, 256).fill(7, 256, 280).fill(8, 280, 288);
        fixedL = huffman(l); fixedD = huffman(new Array(30).fill(5));
      }
      lit = fixedL; dist = fixedD;
    } else if (type === 2) {
      const hlit = bits(5) + 257, hdist = bits(5) + 1, hclen = bits(4) + 4;
      const cl = new Array(19).fill(0);
      for (let i = 0; i < hclen; i++) cl[CLORDER[i]] = bits(3);
      const clh = huffman(cl);
      const lens = [];
      while (lens.length < hlit + hdist) {
        const sym = decode(clh);
        if (sym < 16) lens.push(sym);
        else if (sym === 16) { const p = lens[lens.length - 1]; for (let r = 3 + bits(2); r > 0; r--) lens.push(p); }
        else if (sym === 17) for (let r = 3 + bits(3); r > 0; r--) lens.push(0);
        else for (let r = 11 + bits(7); r > 0; r--) lens.push(0);
      }
      lit = huffman(lens.slice(0, hlit)); dist = huffman(lens.slice(hlit));
    } else throw new Error("Corrupt Word file (bad block)");
    for (;;) {
      const sym = decode(lit);
      if (sym < 256) out.push(sym);
      else if (sym === 256) break;
      else {
        const s = sym - 257;
        const len = LBASE[s] + bits(LEXT[s]);
        const ds = decode(dist);
        const d = DBASE[ds] + bits(DEXT[ds]);
        const start = out.length - d;
        if (start < 0) throw new Error("Corrupt Word file (bad distance)");
        for (let i = 0; i < len; i++) out.push(out[start + i]);
      }
    }
  }
  return Uint8Array.from(out);
}

// ---------- zip ----------
export function unzipEntry(bytes, wanted) {
  const b = bytes;
  const u16 = (o) => b[o] | (b[o + 1] << 8);
  const u32 = (o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
  // find the central directory (end record is in the last 64 KB)
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 65557); i--) if (u32(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Not a valid Word file (no zip directory)");
  let p = u32(eocd + 16);
  const n = u16(eocd + 10);
  for (let i = 0; i < n; i++) {
    if (u32(p) !== 0x02014b50) throw new Error("Not a valid Word file (bad zip directory)");
    const method = u16(p + 10), csize = u32(p + 20), nlen = u16(p + 28), xlen = u16(p + 30), clen = u16(p + 32), local = u32(p + 42);
    const name = utf8Decode(b.slice(p + 46, p + 46 + nlen));
    if (name === wanted) {
      const start = local + 30 + u16(local + 26) + u16(local + 28);
      const data = b.slice(start, start + csize);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new Error("Unsupported compression in Word file");
    }
    p += 46 + nlen + xlen + clen;
  }
  return null;
}

function decodeEntities(s) {
  return s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&amp;/g, "&");
}

// Text of a .docx: paragraphs on their own lines, table cells separated by " | ", headers and footers included.
export function docxText(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : Uint8Array.from(bytes);
  const main = unzipEntry(b, "word/document.xml");
  if (!main) throw new Error("This zip file is not a Word document (no word/document.xml)");
  const parts = [main];
  for (const extra of ["word/header1.xml", "word/header2.xml", "word/footer1.xml"]) {
    try { const x = unzipEntry(b, extra); if (x) parts.push(x); } catch (e) { /* optional parts */ }
  }
  return parts.map((x) => {
    const xml = utf8Decode(x);
    return decodeEntities(xml
      .replace(/<w:tab\/>/g, "\t")
      .replace(/<w:br\/>|<w:cr\/>/g, "\n")
      .replace(/<\/w:p>/g, "\n")
      .replace(/<\/w:tc>/g, " | ")
      .replace(/<\/w:tr>/g, "\n")
      .replace(/<[^>]+>/g, ""));
  }).join("\n").replace(/[ \t]+\|\s*\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------- is this text good enough to trust? ----------
export function textQuality(text) {
  const t = String(text || "");
  const letters = (t.match(/\p{L}/gu) || []).length;
  const words = t.split(/\s+/).filter((w) => /\p{L}{2,}/u.test(w)).length;
  const junk = (t.match(/[\uFFFD\u25A1]/g) || []).length;
  const ok = letters >= 300 && words >= 60 && junk / Math.max(1, letters) < 0.02;
  return { ok, letters, words, why: ok ? null : letters < 300 ? "almost no text (scanned image or empty file)" : "text looks garbled" };
}

// Turn bytes into base64 without Buffer (works in n8n and in the browser).
export function toBase64(bytes) {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i], b2 = bytes[i + 1], c = bytes[i + 2];
    out += chars[a >> 2] + chars[((a & 3) << 4) | ((b2 ?? 0) >> 4)]
      + (b2 === undefined ? "=" : chars[((b2 & 15) << 2) | ((c ?? 0) >> 6)])
      + (c === undefined ? "=" : chars[c & 63]);
  }
  return out;
}
