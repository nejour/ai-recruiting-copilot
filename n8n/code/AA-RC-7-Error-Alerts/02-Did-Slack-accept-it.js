// n8n Code node: "Did Slack accept it? (Code in JavaScript)" (workflow AA-RC-7 Error Alerts)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.

if ($json.ok === false) throw new Error('Slack: ' + $json.error); return $input.all();