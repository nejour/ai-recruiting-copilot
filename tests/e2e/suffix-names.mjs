// Test helper: makes sure every node in the prepared workflows uses the "Name (Node type)" style
// (the build already does this; kept so older copies still get renamed).   node tests/e2e/suffix-names.mjs /tmp/n8ne2e/wf
import fs from "node:fs";
import path from "node:path";
import { suffixWorkflow } from "../../scripts/export-code-nodes.mjs";
const dir = process.argv[2];
for (const f of fs.readdirSync(dir).filter((x) => x.endsWith(".json"))) {
  const wf = suffixWorkflow(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")));
  fs.writeFileSync(path.join(dir, f), JSON.stringify(wf, null, 1));
}
console.log("renamed nodes in", dir);
