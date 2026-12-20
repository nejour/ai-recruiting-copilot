// Prepares a local n8n to run the real workflows against the stand-ins:
// credentials pointing at the stand-ins / local Postgres, and test-only swaps:
// Gmail nodes -> HTTP to the Gmail stand-in, timers and the Gmail trigger -> webhooks (so the test can fire them).
//   node tests/e2e/setup-n8n.mjs /tmp/n8ne2e   (then: n8n import:credentials / import:workflow, see run-e2e.sh)
import fs from "node:fs";
import path from "node:path";

const OUT = process.argv[2] || "/tmp/n8ne2e";
const SRC = new URL("../../n8n/", import.meta.url);
fs.mkdirSync(path.join(OUT, "wf"), { recursive: true });

const creds = [
  { id: "aaRcSupabase0001", name: "AA-RC Supabase", type: "postgres", data: { host: "127.0.0.1", port: 5433, database: "rc", user: "postgres", password: "x", ssl: "disable" } },
  { id: "aaRcGeminiKey001", name: "AA-RC Gemini key", type: "httpHeaderAuth", data: { name: "x-goog-api-key", value: "test-gemini-key" } },
  { id: "aaRcSlackBot0001", name: "AA-RC Slack bot token", type: "httpHeaderAuth", data: { name: "Authorization", value: "Bearer xoxb-test" } },
  { id: "aaRcGhlKey000001", name: "AA-RC GHL Private Integration", type: "httpHeaderAuth", data: { name: "Authorization", value: "Bearer pit-test" } },
  { id: "aaRcWebhookSec01", name: "AA-RC Webhook Secret", type: "httpHeaderAuth", data: { name: "X-AA-Secret", value: "test-secret" } },
];
fs.writeFileSync(path.join(OUT, "creds.json"), JSON.stringify(creds, null, 1));

const files = fs.readdirSync(SRC).filter((f) => f.endsWith(".json")).sort();
const idOf = (f) => "wf" + f.replace(/[^0-9]/g, "").slice(0, 1).padStart(1, "0") + "aaRcTest000";
const errId = idOf(files.find((f) => f.includes("RC-7")));
for (const f of files) {
  const wf = JSON.parse(fs.readFileSync(new URL(f, SRC), "utf8"));
  wf.id = idOf(f).slice(0, 16);
  if (!f.includes("RC-7")) wf.settings.errorWorkflow = errId.slice(0, 16);
  for (const n of wf.nodes) {
    if (n.type === "n8n-nodes-base.gmail") {
      const p = n.parameters;
      n.type = "n8n-nodes-base.httpRequest"; n.typeVersion = 4.2;
      n.parameters = { method: "POST", url: "http://127.0.0.1:5999/gmail/send", sendBody: true, specifyBody: "json",
        jsonBody: `={{ JSON.stringify({ to: ${expr(p.sendTo)}, subject: ${expr(p.subject)}, html: ${expr(p.message)} }) }}`, options: {} };
      delete n.credentials; delete n.webhookId;
    }
    if (n.type === "n8n-nodes-base.scheduleTrigger" || n.type === "n8n-nodes-base.gmailTrigger") {
      const pathName = "test-" + wf.name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      n.type = "n8n-nodes-base.webhook"; n.typeVersion = 2;
      n.parameters = { httpMethod: "POST", path: pathName, responseMode: "lastNode", options: {} };
      n.webhookId = pathName; delete n.credentials;
    }
    if (n.name === "Read the reply") n.parameters.jsCode = n.parameters.jsCode.replace("$input.all().map((i) => normalizeReply(i.json))", "$input.all().flatMap((i) => i.json.body.messages).map((m) => normalizeReply(m))");
  }
  fs.writeFileSync(path.join(OUT, "wf", f), JSON.stringify(wf, null, 1));
}
// "={{ x }}" -> "(x)", "=text {{ x }}" -> JS string
function expr(v) {
  const s = String(v);
  if (/^=\{\{((?!\}\})[\s\S])*\}\}$/.test(s)) return "(" + s.slice(3, -2) + ")";
  if (!s.startsWith("=")) return JSON.stringify(s);
  // "=text {{ x }} more" -> ("text " + (x) + " more")
  return "(" + s.slice(1).split(/(\{\{[\s\S]*?\}\})/).filter(Boolean).map((part) => part.startsWith("{{") ? "(" + part.slice(2, -2) + ")" : JSON.stringify(part)).join(" + ") + ")";
}
console.log("prepared", files.length, "workflows in", OUT);
