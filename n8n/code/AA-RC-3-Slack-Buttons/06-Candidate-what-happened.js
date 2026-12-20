// n8n Code node: "Candidate: what happened? (Code in JavaScript)" (workflow AA-RC-3 Slack Buttons)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.


const d = $('Can we start outreach? (Code in JavaScript)').first().json;
const r = $input.first().json;
const a = $("Check it's really Slack (Code in JavaScript)").first().json.a;
if (!r.changed) return [{ json: { route: 'already', response_url: a.response_url, eph: { response_type: 'ephemeral', replace_original: false, text: 'Already handled by someone else.' } } }];
return [{ json: { route: d.approve ? 'ghl' : 'refresh', pipeline_id: r.pipeline_id || null } }];