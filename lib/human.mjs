// "The outreach sequence stops when they reply."
// A reply in the Gmail inbox is matched to our email by Gmail thread id.
// Out-of-office replies and bounces don't count as a reply.

import { cleanText } from "./util.mjs";

function parseAddress(v) {
  if (!v) return null;
  if (typeof v === "object") {
    const first = (v.value && v.value[0]) || v[0] || v;
    return first && first.address ? String(first.address).toLowerCase() : parseAddress(v.text);
  }
  const m = String(v).match(/<([^>]+)>/) || String(v).match(/([^\s<>,;]+@[^\s<>,;]+)/);
  return m ? m[1].toLowerCase() : null;
}

const AUTO_REPLY = /(out of (the )?office|automatic reply|auto[- ]?reply|autoreply|away from (the )?office|on vacation|delivery status notification|undeliverable|mail delivery (failed|subsystem))/i;

export function normalizeReply(item) {
  const j = item || {};
  const subject = cleanText(j.subject || j.Subject, 300) || "";
  const from = parseAddress(j.from || j.From);
  const headers = j.headers || {};
  const autoHeader = String(headers["auto-submitted"] || headers["Auto-Submitted"] || "").toLowerCase();
  const out = {
    event_key: `reply:gmail:${j.id}`,
    gmail_id: cleanText(j.id, 100),
    thread_id: cleanText(j.threadId, 100),
    from, subject,
    snippet: cleanText(j.snippet || j.text || j.textPlain, 300),
    skip: null,
  };
  if (!out.gmail_id || !out.thread_id) out.skip = "no Gmail message id";
  else if (/mailer-daemon|postmaster/i.test(from || "")) out.skip = "bounce";
  else if (AUTO_REPLY.test(subject) || (autoHeader && autoHeader !== "no")) out.skip = "automatic reply (out of office), not a person";
  return out;
}
