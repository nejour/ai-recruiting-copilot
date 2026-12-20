// n8n Code node: "Keep new replies (Code in JavaScript)" (workflow AA-RC-6 Reply Stops Outreach)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.


return $input.all().map((it, i) => ({ json: { ...$('Read the reply (Code in JavaScript)').all()[i].json, is_new: it.json.is_new } })).filter((x) => x.json.is_new);