// n8n Code node: "Already have it (Code in JavaScript)" (workflow AA-RC-2 Call Notes to JD)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.

return [{ json: { code: 200, body: { ok: true, duplicate: true, role_id: $json.id, title: $json.title, status: $json.status, note: 'These call notes were already turned into a job description. Nothing new was created.' } } }];