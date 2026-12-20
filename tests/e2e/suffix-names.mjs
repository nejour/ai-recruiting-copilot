// Test helper: renames every node in the prepared workflows to the "Name (Node type)" style
// (as newer n8n does), updating connections and every $('…') reference, to prove the
// code files in n8n/code/ work with that naming.   node tests/e2e/suffix-names.mjs /tmp/n8ne2e/wf
import fs from "node:fs";
import path from "node:path";
import { suffixed } from "../../scripts/export-code-nodes.mjs";
const dir = process.argv[2];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const wf = JSON.parse(fs.readFileSync(path.join(dir, f), "utf8"));
  const map = {};
  for (const n of wf.nodes) if (n.type !== "n8n-nodes-base.stickyNote") map[n.name] = suffixed(n);
  const names = Object.keys(map).sort((a, b) => b.length - a.length);
  const fix = (v) => {
    if (typeof v === "string") { let s = v; for (const o of names) for (const q of ["'", '"']) s = s.split(`$(${q}${o}${q})`).join(`$(${q}${map[o]}${q})`).split(`pick(${q}${o}${q})`).join(`pick(${q}${map[o]}${q})`); return s; }
    if (Array.isArray(v)) return v.map(fix);
    if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fix(x)]));
    return v;
  };
  for (const n of wf.nodes) { n.parameters = fix(n.parameters); if (map[n.name]) n.name = map[n.name]; }
  const conns = {};
  for (const [from, c] of Object.entries(wf.connections)) conns[map[from] || from] = { main: c.main.map((out) => out.map((t) => ({ ...t, node: map[t.node] || t.node }))) };
  wf.connections = conns;
  fs.writeFileSync(path.join(dir, f), JSON.stringify(wf, null, 1));
}
console.log("renamed nodes in", dir);
