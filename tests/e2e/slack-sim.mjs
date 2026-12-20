// Sends Slack-signed requests to the local n8n, exactly as Slack would:
//   node tests/e2e/slack-sim.mjs click <action_id> <value> [user]
//   node tests/e2e/slack-sim.mjs ask "who has 3+ years of GHL and speaks Arabic?"
//   node tests/e2e/slack-sim.mjs forged-click <action_id> <value>
import crypto from "node:crypto";

const BASE = process.env.N8N || "http://localhost:5678/webhook";
const SECRET = process.env.SLACK_SIGNING_SECRET || "testsecret";
const [cmd, a1, a2, user = "U_SAM"] = process.argv.slice(2);

async function signedPost(path, raw, { forge = false } = {}) {
  const ts = Math.floor(Date.now() / 1000);
  const sig = "v0=" + crypto.createHmac("sha256", forge ? "wrong" : SECRET).update(`v0:${ts}:${raw}`).digest("hex");
  const res = await fetch(`${BASE}/${path}`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Slack-Request-Timestamp": String(ts), "X-Slack-Signature": sig }, body: raw });
  return `${res.status} ${await res.text()}`;
}

if (cmd === "click" || cmd === "forged-click") {
  const payload = { type: "block_actions", user: { id: user, username: "sam" }, team: { id: "T1" }, channel: { id: "C0TEST" }, message: { ts: "1001.0001" },
    response_url: "http://127.0.0.1:5999/respond/" + Date.now(), actions: [{ action_id: a1, value: a2 }] };
  console.log(await signedPost("aa-rc-slack", "payload=" + encodeURIComponent(JSON.stringify(payload)), { forge: cmd === "forged-click" }));
} else if (cmd === "ask") {
  const form = new URLSearchParams({ token: "x", team_id: "T1", channel_id: "C0TEST", user_id: user, user_name: "sam", command: "/aa-ask", text: a1, response_url: "http://127.0.0.1:5999/respond/ask-" + Date.now() });
  console.log(await signedPost("aa-rc-ask", form.toString()));
}
