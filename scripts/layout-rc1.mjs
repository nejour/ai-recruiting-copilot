// Clean lane layout for AA-RC-1: one row per path (same file, PDF, scan, problems, Slack), so no
// node sits on another. Used by scripts/build-workflows.mjs after the nodes are renamed.
import crypto from "node:crypto";
const uid = (s) => { const h = crypto.createHash("sha1").update("rc1-lane-" + s).digest("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`; };
export function layoutCvIntake(wf) {
const X = 340, L = { same: -300, main: 0, pdf: 240, scan: 480, problem: 720, slack: 300 };
const P = {
  "CV upload (Webhook)": [0, "main"],
  "Read the file (Code in JavaScript)": [1, "main"],
  "Got a file? (If)": [2, "main"],
  "Load settings (Execute a SQL query)": [3, "main"],
  "Register file (Execute a SQL query)": [4, "main"],
  "Exact same file already read? (If)": [5, "main"],
  "Same file: build SQL (Code in JavaScript)": [6, "same"],
  "Save as same file (Execute a SQL query)": [7, "same"],
  "What kind of file? (Switch)": [6, "main"],
  "Attach the PDF again (Code in JavaScript)": [7, "pdf"],
  "Extract PDF text (Extract from PDF)": [8, "pdf"],
  "Check the text (Code in JavaScript)": [9, "main"],
  "Next step (Switch)": [10, "main"],
  "Gemini: read the scan (OCR) (HTTP Request)": [11, "scan"],
  "Check the scan text (Code in JavaScript)": [12, "scan"],
  "Scan readable? (If)": [13, "scan"],
  "Gemini: read CV facts (HTTP Request)": [14, "main"],
  "Check facts (nothing made up) (Code in JavaScript)": [15, "main"],
  "Person found? (If)": [16, "main"],
  "Save CV (new / update / duplicate) (Execute a SQL query)": [17, "main"],
  "Record the problem (Code in JavaScript)": [17, "problem"],
  "Save problem (flagged) (Execute a SQL query)": [18, "problem"],
  "Build the answer (Code in JavaScript)": [19, "main"],
  "Answer the uploader (Respond to Webhook)": [20, "main"],
  "Worth telling Slack? (If)": [20, "slack"],
  "Slack: CV note (HTTP Request)": [21, "slack"],
};
const notes = wf.nodes.filter((n) => n.type === "n8n-nodes-base.stickyNote");
wf.nodes = wf.nodes.filter((n) => n.type !== "n8n-nodes-base.stickyNote");
for (const n of wf.nodes) {
  const p = P[n.name]; if (!p) throw new Error("no position for " + n.name);
  n.position = [p[0] * X, L[p[1]]];
}
const lane = (id, text, c0, c1, laneKey, color) => ({
  id: uid(id), name: "Lane: " + text.split("\n")[0].replace(/[#*]/g, "").trim(), type: "n8n-nodes-base.stickyNote", typeVersion: 1,
  position: [c0 * X - 60, L[laneKey] - 90],
  parameters: { content: text, width: (c1 - c0) * X + 220, height: 220, color },
});
const main = notes[0];
main.position = [-60, -720]; main.parameters.width = 1000; main.parameters.height = 340;
wf.nodes.unshift(
  main,
  lane("lane-same", "### Same file already read\nNothing to do: just note it.", 6, 7, "same", 4),
  lane("lane-pdf", "### PDF: pull the text out first", 7, 8, "pdf", 5),
  lane("lane-scan", "### Scanned CV: Gemini reads the picture (OCR)", 11, 13, "scan", 6),
  lane("lane-problem", "### Problems: flagged, never skipped", 17, 18, "problem", 3),
  lane("lane-slack", "### Tell Slack (only notable cases)", 20, 21, "slack", 7),
);
return wf;
}
