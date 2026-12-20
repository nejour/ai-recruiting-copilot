// n8n Code node: "Build the answer (Code in JavaScript)" (workflow AA-RC-1 CV Intake)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.


const pick = (n) => { try { return $(n).first().json; } catch (e) { return null; } };
const f = $('Read the file (Code in JavaScript)').first().json;
const r = $input.first().json;
const scan = pick('Check the scan text (Code in JavaScript)');
const ocr = !!(scan && scan.route === 'facts');
const icon = { new: '🆕', updated: '🔄', duplicate: '👯', older_version: '🗂️', unreadable: '⚠️', failed: '🚨' }[r.outcome] || 'ℹ️';
const bad = r.outcome === 'unreadable' || r.outcome === 'failed';
const text = icon + ' *' + f.file_name + '*' + (r.full_name ? ' → ' + r.full_name : '') + ': ' + r.note
  + (ocr ? '\n🔍 This CV is a scanned image. The AI read it (OCR): please check the details in the portal.' : '')
  + (bad ? '\nIt is NOT in search. Ask the candidate for a text PDF or Word file, or upload it again.' : '');
return [{ json: { code: r.outcome === 'failed' ? 502 : 200, notable: r.outcome !== 'new' || ocr, text,
  body: { ok: !bad, file: f.file_name, outcome: r.outcome, person: r.full_name || null, note: r.note, read_by_ocr: ocr } } }];