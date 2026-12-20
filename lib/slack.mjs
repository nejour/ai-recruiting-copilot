// Slack: messages with buttons (Block Kit), reading button clicks and slash
// commands, and checking that a request really came from Slack.

import { jdMarkdown } from "./jd.mjs";
import { utf8Encode } from "./util.mjs";

// ---------------------------------------------------------------- is it really Slack?
// SHA-256 + HMAC in plain JavaScript (n8n Code nodes can't load the crypto module).
const K = new Uint32Array([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
const utf8 = (s) => utf8Encode(s);
export function sha256(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : utf8(bytes);
  const len = b.length, padded = new Uint8Array(((len + 9 + 63) >> 6) << 6);
  padded.set(b); padded[len] = 0x80;
  const bits = len * 8, dv = new DataView(padded.buffer);
  dv.setUint32(padded.length - 4, bits >>> 0); dv.setUint32(padded.length - 8, Math.floor(bits / 2 ** 32));
  const H = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let o = 0; o < padded.length; o += 64) {
    for (let i = 0; i < 16; i++) W[i] = dv.getUint32(o + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, bb, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25), ch = (e & f) ^ (~e & g);
      const t1 = (h + S1 + ch + K[i] + W[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22), mj = (a & bb) ^ (a & c) ^ (bb & c);
      const t2 = (S0 + mj) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = bb; bb = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += bb; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32), odv = new DataView(out.buffer);
  for (let i = 0; i < 8; i++) odv.setUint32(i * 4, H[i]);
  return out;
}
export function hmacSha256Hex(key, message) {
  let k = utf8(key);
  if (k.length > 64) k = sha256(k);
  const pad = (x) => { const p = new Uint8Array(64); for (let i = 0; i < 64; i++) p[i] = (k[i] || 0) ^ x; return p; };
  const m = utf8(message);
  const inner = new Uint8Array(64 + m.length); inner.set(pad(0x36)); inner.set(m, 64);
  const ih = sha256(inner);
  const outer = new Uint8Array(96); outer.set(pad(0x5c)); outer.set(ih, 64);
  return Array.from(sha256(outer)).map((x) => x.toString(16).padStart(2, "0")).join("");
}

// Slack signs every request: v0=HMAC(signing secret, "v0:<timestamp>:<raw body>").
export function verifySlack({ rawBody, timestamp, signature, signingSecret, nowSec = Math.floor(Date.now() / 1000) }) {
  if (!signingSecret) return { ok: false, why: "Slack signing secret is not set" };
  if (!rawBody || !timestamp || !signature) return { ok: false, why: "request is not signed" };
  if (Math.abs(nowSec - Number(timestamp)) > 300) return { ok: false, why: "request is older than 5 minutes (replay)" };
  const expected = "v0=" + hmacSha256Hex(signingSecret, `v0:${timestamp}:${rawBody}`);
  let diff = expected.length ^ String(signature).length;
  for (let i = 0; i < expected.length; i++) diff |= expected.charCodeAt(i) ^ String(signature).charCodeAt(i);
  return diff === 0 ? { ok: true } : { ok: false, why: "signature does not match" };
}

export function isRecruiter(userId, allowedCsv) {
  const list = String(allowedCsv || "").split(/[\s,]+/).filter(Boolean);
  return !list.length || list.includes(userId);
}

// ---------------------------------------------------------------- reading what Slack sends
export function parseForm(raw) {
  const out = {};
  for (const part of String(raw || "").split("&")) {
    if (!part) continue;
    const i = part.indexOf("=");
    const k = decodeURIComponent((i < 0 ? part : part.slice(0, i)).replace(/\+/g, " "));
    out[k] = decodeURIComponent((i < 0 ? "" : part.slice(i + 1)).replace(/\+/g, " "));
  }
  return out;
}

export function parseAction(form) {
  let p;
  try { p = typeof form.payload === "string" ? JSON.parse(form.payload) : form.payload; } catch (e) { p = null; }
  if (!p || p.type !== "block_actions" || !Array.isArray(p.actions) || !p.actions[0]) return { ok: false, why: "not a button click" };
  const a = p.actions[0];
  const [id, token] = String(a.value || "").split("|");
  return {
    ok: true, action: a.action_id, id, token,
    user_id: p.user && p.user.id, user_name: (p.user && (p.user.username || p.user.name)) || "someone",
    team_id: (p.team && p.team.id) || null, channel: (p.channel && p.channel.id) || (p.container && p.container.channel_id),
    ts: (p.message && p.message.ts) || (p.container && p.container.message_ts), response_url: p.response_url,
  };
}

export function parseSlash(form) {
  return {
    text: String(form.text || "").trim(), user_id: form.user_id, user_name: form.user_name, channel: form.channel_id,
    response_url: form.response_url, command: form.command, team_id: form.team_id,
  };
}

// ---------------------------------------------------------------- messages
const section = (text) => ({ type: "section", text: { type: "mrkdwn", text: String(text).slice(0, 2990) } });
const context = (text) => ({ type: "context", elements: [{ type: "mrkdwn", text: String(text).slice(0, 2990) }] });
const btn = (text, action_id, value, style, extra = {}) => ({ type: "button", text: { type: "plain_text", text, emoji: true }, action_id, value, ...(style ? { style } : {}), ...extra });

function chunks(md) {
  const out = []; let cur = "";
  for (const para of md.split("\n\n")) {
    if ((cur + "\n\n" + para).length > 2800) { out.push(cur); cur = para; } else cur = cur ? cur + "\n\n" + para : para;
  }
  if (cur) out.push(cur);
  return out;
}

export function jdBlocks(role, { decided = null, portalUrl = "" } = {}) {
  const jd = role.jd;
  const blocks = [
    { type: "header", text: { type: "plain_text", text: `📝 Job description: ${jd.title}`.slice(0, 150) } },
    context(`From call notes *${role.transcript_file || "pasted text"}* · Client: *${jd.client_company || "?"}* · JD goes to ${jd.client_email || "no email found"} after approval`),
    ...chunks(jdMarkdown(jd)).map(section),
  ];
  const warnings = role.warnings || [];
  if (warnings.length) blocks.push(section("⚠️ *Check before approving*\n" + warnings.map((w) => "• " + w).join("\n")));
  if ((jd.not_required || []).length) blocks.push(context("Client said NOT to screen for: " + jd.not_required.join("; ")));
  blocks.push(context(`🔎 After approval I'll shortlist people with: ${role.understood || "—"}`));
  if (decided) {
    blocks.push(section(decided.text));
  } else {
    blocks.push({
      type: "actions", block_id: "jd_actions",
      elements: [
        btn("✅ Approve & send to client", "jd_approve", `${role.id}|${role.approval_token}`, "primary"),
        btn("❌ Reject", "jd_reject", `${role.id}|${role.approval_token}`, "danger", {
          confirm: { title: { type: "plain_text", text: "Reject this JD?" }, text: { type: "mrkdwn", text: "Nothing is sent. You can paste improved call notes in the portal." }, confirm: { type: "plain_text", text: "Reject" }, deny: { type: "plain_text", text: "Cancel" } },
        }),
        ...(portalUrl ? [btn("✏️ Edit in portal", "open_portal", "x", null, { url: `${portalUrl.replace(/\/$/, "")}/#roles` })] : []),
      ],
    });
  }
  return blocks;
}

function itemText(it) {
  const tag = it.label === "close" ? "⚠️ close match" : "✅ strong match";
  return `*${it.rank}. ${it.name}* — *${it.score}/100* ${tag}\n${it.reason1}\n${it.reason2}\n📄 _${it.cv_label || it.cv}_`;
}

export function shortlistBlocks(role, items, { message = "", understood = "", portalUrl = "" } = {}) {
  const blocks = [
    { type: "header", text: { type: "plain_text", text: `⭐ Shortlist: ${role.title}`.slice(0, 150) } },
    context(`${role.client_company || ""} · searched for: ${understood || role.understood || "—"}`),
  ];
  if (!items.length) {
    blocks.push(section(`*No good match in the CV bank for this role.* ${message}\nNothing will be sent to anyone. Add CVs or loosen a must-have in the portal, then re-run.`));
    return blocks;
  }
  if (message) blocks.push(section(message));
  for (const it of items) {
    blocks.push(section(itemText(it)));
    if (it.status === "approved") blocks.push(context(`✅ Approved by <@${it.decided_by}> — added to GoHighLevel, outreach email 1 goes out within 2 minutes`));
    else if (it.status === "skipped") blocks.push(context(`⏭️ Skipped by <@${it.decided_by}>`));
    else blocks.push({ type: "actions", block_id: `cand_${it.id}`, elements: [
      btn("✉️ Approve outreach", "cand_approve", `${it.id}|${it.approval_token}`, "primary"),
      btn("Skip", "cand_skip", `${it.id}|${it.approval_token}`),
    ] });
    blocks.push({ type: "divider" });
  }
  blocks.push(context("Score = must-haves (75) + nice-to-haves (15) + extra experience (10). Every line comes from the CV named under it." + (portalUrl ? ` · <${portalUrl.replace(/\/$/, "")}/#roles|Open in portal>` : "")));
  return blocks;
}

export function askBlocks(question, result, { unreadable = 0, portalUrl = "", askedBy = "" } = {}) {
  const blocks = [section(`${askedBy ? `<@${askedBy}> asked` : "You asked"}: *${question}*\n_I looked for: ${result.understood || "—"}_`)];
  if (result.no_match) blocks.push(section(`🚫 *${result.message}*\nI won't suggest anyone who doesn't meet every must-have.`));
  else {
    blocks.push(section(`*${result.message}*`));
    for (const it of result.matches) blocks.push(section(itemText({ ...it, cv_label: it.cv })));
  }
  if (result.close && result.close.length) blocks.push(context("Close, but not a match: " + result.close.map((c) => `${c.name} (${c.reason2.split(" · ")[0].replace(/^Short on: /, "short on ")})`).join("; ")));
  if (unreadable) blocks.push(context(`⚠️ ${unreadable} CV file(s) couldn't be read and are not searched. See the portal.`));
  return blocks;
}

export function plainText(blocks) {
  return blocks.map((b) => (b.text && b.text.text) || (b.elements && b.elements.map((e) => e.text && (e.text.text || e.text)).filter((x) => typeof x === "string").join(" ")) || "").filter(Boolean).join("\n").slice(0, 2900);
}
