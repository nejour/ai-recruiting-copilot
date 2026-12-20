// n8n Code node: "Attach the PDF again (Code in JavaScript)" (workflow AA-RC-1 CV Intake)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.

return [{ json: $json, binary: { cv: $('Read the file (Code in JavaScript)').first().binary.cv } }];