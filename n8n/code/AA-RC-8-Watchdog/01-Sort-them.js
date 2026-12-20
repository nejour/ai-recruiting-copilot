// n8n Code node: "Sort them (Code in JavaScript)" (workflow AA-RC-8 Watchdog)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.


const rows = $input.all().map((i) => i.json);
const alerts = rows.filter((r) => r.alert_key);
const closes = rows.filter((r) => r.ghl_opportunity_id).map((r) => r.ghl_opportunity_id);
const icon = (l) => (l === 'error' ? '🚨' : l === 'info' ? 'ℹ️' : '⚠️');
return [{ json: { any: alerts.length > 0, closes, text: '*Watchdog: ' + alerts.length + ' new item(s)*\n' + alerts.map((r) => icon(r.level) + ' *' + r.title + '*: ' + r.details).join('\n') } }];