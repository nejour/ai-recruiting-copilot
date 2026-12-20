// n8n Code node: "Show results (Code in JavaScript)" (workflow AA-RC-0 Load Test CVs)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.

return $input.all().map((i, n) => ({ json: { file: $('List the CV files (Code in JavaScript)').all()[n].json.file_name, outcome: i.json.outcome, person: i.json.person, note: i.json.note || i.json.error } }));