// n8n Code node: "Answer: sent for approval (Code in JavaScript)" (workflow AA-RC-2 Call Notes to JD)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.


const r = $('Build the approval message (Code in JavaScript)').first().json.role;
const v = $('Check the JD (quotes from the call) (Code in JavaScript)').first().json;
return [{ json: { code: 200, body: { ok: true, role_id: r.id, title: r.title, client: r.client_company, status: 'waiting for approval in Slack', warnings: v.warnings, searches_for: v.understood } } }];