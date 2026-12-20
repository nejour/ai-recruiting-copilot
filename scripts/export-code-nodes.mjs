// Writes every n8n Code node into its own file (n8n/code/<workflow>/NN-<node>.js), for building the
// workflows by hand. Node names follow the "Name (Node type)" style that newer n8n gives new nodes,
// and the code refers to other nodes with those same names.
//   node scripts/export-code-nodes.mjs
import fs from "node:fs";
import path from "node:path";

const LABEL = {
  "n8n-nodes-base.code": "Code in JavaScript", "n8n-nodes-base.httpRequest": "HTTP Request", "n8n-nodes-base.postgres": "Execute a SQL query",
  "n8n-nodes-base.if": "If", "n8n-nodes-base.switch": "Switch", "n8n-nodes-base.webhook": "Webhook",
  "n8n-nodes-base.respondToWebhook": "Respond to Webhook", "n8n-nodes-base.extractFromFile": "Extract from PDF",
  "n8n-nodes-base.gmail": "Send a message", "n8n-nodes-base.gmailTrigger": "Gmail Trigger", "n8n-nodes-base.scheduleTrigger": "Schedule Trigger",
  "n8n-nodes-base.errorTrigger": "Error Trigger", "n8n-nodes-base.manualTrigger": "Manual Trigger", "n8n-nodes-base.noOp": "No Operation, do nothing",
  "n8n-nodes-base.formTrigger": "On form submission",
};
// "Name" -> "Name (default n8n name)": newer n8n names action nodes after what they do
// (a Postgres query node is "Execute a SQL query", Gmail send is "Send a message"). Names that already end with their type stay as they are.
export const suffixed = (n) => {
  const label = LABEL[n.type];
  if (!label || n.name.endsWith(` (${label})`)) return n.name;
  return `${n.name} (${label})`;
};
export const baseName = (n) => { const label = LABEL[n.type]; return label && n.name.endsWith(` (${label})`) ? n.name.slice(0, -label.length - 3) : n.name; };

// Renames every node of a workflow JSON to the suffixed style, with its connections and $('…') references.
export function suffixWorkflow(wf) {
  const map = {};
  for (const n of wf.nodes) if (n.type !== "n8n-nodes-base.stickyNote") map[n.name] = suffixed(n);
  const olds = Object.keys(map).filter((o) => map[o] !== o).sort((a, b) => b.length - a.length);
  const fix = (v) => {
    if (typeof v === "string") { let s = v; for (const o of olds) for (const q of ["'", '"']) s = s.split(`$(${q}${o}${q})`).join(`$(${q}${map[o]}${q})`).split(`pick(${q}${o}${q})`).join(`pick(${q}${map[o]}${q})`); return s; }
    if (Array.isArray(v)) return v.map(fix);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)]));
    return v;
  };
  for (const n of wf.nodes) { n.parameters = fix(n.parameters); if (map[n.name]) n.name = map[n.name]; }
  const conns = {};
  for (const [from, c] of Object.entries(wf.connections)) conns[map[from] || from] = { main: c.main.map((out) => out.map((t) => ({ ...t, node: map[t.node] || t.node }))) };
  wf.connections = conns;
  return wf;
}

export function exportCodeNodes() {
const OUT = "n8n/code";
fs.rmSync(OUT, { recursive: true, force: true });
const list = [];
for (const f of fs.readdirSync("n8n").filter((x) => x.endsWith(".json")).sort()) {
  const wf = JSON.parse(fs.readFileSync(path.join("n8n", f), "utf8"));
  const nodes = wf.nodes.filter((n) => n.type !== "n8n-nodes-base.stickyNote").sort((a, b) => a.position[0] - b.position[0] || a.position[1] - b.position[1]);
  const names = nodes.map((n) => [n.name, suffixed(n)]).sort((a, b) => b[0].length - a[0].length);
  const rename = (src) => {
    let s = src;
    for (const [old, neu] of names) {
      for (const q of ["'", '"']) {
        s = s.split(`$(${q}${old}${q})`).join(`$(${q}${neu}${q})`).split(`pick(${q}${old}${q})`).join(`pick(${q}${neu}${q})`);
      }
    }
    return s;
  };
  const dir = path.join(OUT, f.replace(".json", ""));
  let i = 0;
  list.push(`\n## ${wf.name}`);
  for (const n of nodes) {
    list.push(`- ${suffixed(n)}`);
    if (n.type !== "n8n-nodes-base.code") continue;
    fs.mkdirSync(dir, { recursive: true });
    const file = `${String(++i).padStart(2, "0")}-${baseName(n).replace(/[^A-Za-z0-9]+/g, "-").replace(/^-|-$/g, "")}.js`;
    const mode = n.parameters.mode === "runOnceForEachItem" ? "Run Once for Each Item" : "Run Once for All Items";
    fs.writeFileSync(path.join(dir, file), `// n8n Code node: "${suffixed(n)}" (workflow ${wf.name})\n// Mode: ${mode}. Language: JavaScript. Paste everything into the node.\n\n${rename(n.parameters.jsCode)}`);
  }
}
fs.writeFileSync(path.join(OUT, "NODE-NAMES.md"), "# Node names\nName every node exactly like this: the code refers to other nodes by these names.\n" + list.join("\n") + "\n");
console.log("written", OUT);
}
if (process.argv[1] && process.argv[1].endsWith("export-code-nodes.mjs")) exportCodeNodes();
