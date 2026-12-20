// n8n Code node: "AI failed (Code in JavaScript)" (workflow AA-RC-2 Call Notes to JD)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.

return [{ json: { code: 502, body: { ok: false, error: 'The AI (Gemini) could not write the JD: ' + (($json.error && ($json.error.message || $json.error.description)) || 'no answer') + '. Try again in a minute.' }, alert: '🚨 Could not write a JD for ' + $('Check the call notes (Code in JavaScript)').first().json.meta.file_name + ': Gemini failed.' } }];