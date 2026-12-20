// n8n Code node: "List the CV files (Code in JavaScript)" (workflow AA-RC-0 Load Test CVs)
// Mode: Run Once for All Items. Language: JavaScript. Paste everything into the node.
// Reads the two dropdowns of "Choose what to load (n8n Form Trigger)".

// EDIT THESE TWO LINES ONCE:
const REPO = 'https://raw.githubusercontent.com/nejour/ai-recruiting-copilot/main/data/';
const N8N = 'https://n8ndemo.remotelyx.com';

const ALL_60 = ["Adel, Mona - CV.pdf","Ali Raza CV.pdf","Ali-Raza-Resume.docx","Ana_Lima_CV.pdf","CV - Andrea Castillo.pdf","CV - Bilal Ahmed.pdf","CV - Lina Saad.pdf","CV - Noura Saleh.pdf","CV - Omar Haddad (1).pdf","CV - Priya Nair.docx","CamilaTorres_Resume_2026.pdf","Carlos_Mendoza_CV.pdf","ChloéNader_Resume_2026.pdf","DinaBarakat_Resume_2026.pdf","Fatima_Benali_CV.docx","Gabriela_Morales_CV.pdf","Hassan_Jaber_CV.docx","Hira Qureshi - Automation Engineer.pdf","Hira_Qureshi_CV.docx","Joy Bautista - scanned CV.pdf","Kevin_Otieno_CV.pdf","Kofi_Mensah_CV.docx","Layla_Hamdan_CV.docx","Lucía_Ramírez_CV.pdf","Malik, Zainab - CV.pdf","Mariana S - Paid Media.docx","Mariana_Silva_CV.pdf","MateoFernández_Resume_2026.pdf","MiguelSantos_Resume_2026.pdf","Nassar, Karim - CV.pdf","Omar_Haddad_CV.pdf","PatriciaGomes_Resume_2026.pdf","RaniaKhoury_Resume_2026.docx","Resume - Amina Yusuf.pdf","Resume - Diego Herrera.docx","Resume - Elena Popescu.pdf","Resume - Grace Mwangi.pdf","Resume - Isabel Navarro.pdf","Resume - Juan Ortiz.pdf","Resume - Nicole Garcia.docx","Resume - Paolo Reyes.docx","Resume - Piotr Nowak.docx","Resume - Rafael Souza.pdf","Resume - Santiago López.docx","Resume - Sipho Dlamini.docx","Resume - Youssef El-Masri.docx","SaraMansour_Resume_2026.pdf","Tawfik, Ahmed - CV.pdf","Thabo_Nkosi_CV.docx","Valentina Rojas - Resume.docx","Valentina_Rojas_CV.pdf","ValeriaCruz_Resume_2026.pdf","Villanueva, Mark - CV.docx","Wiśniewska, Agnieszka - CV.pdf","Zein, Rami - CV.pdf","arjun mehta cv final.docx","kristine lopez cv final.pdf","maricel cruz cv final.docx","nadia fares cv final.docx","tomás aguirre cv final.pdf"];

// The dropdown text must match these keys exactly. Files are sent in this order.
const CASES = {
  'All 60 CVs': ALL_60.map((f) => 'cvs/' + f),
  'One normal CV (Mona Adel)': ['cvs/Adel, Mona - CV.pdf'],
  'Scanned CV (Joy Bautista)': ['cvs/Joy Bautista - scanned CV.pdf'],
  'Same file twice (Omar Haddad)': ['cvs/Omar_Haddad_CV.pdf', 'cvs/CV - Omar Haddad (1).pdf'],
  'Same CV as PDF and Word (Valentina Rojas)': ['cvs/Valentina_Rojas_CV.pdf', 'cvs/Valentina Rojas - Resume.docx'],
  'Same phone, different email (Mariana Silva)': ['cvs/Mariana_Silva_CV.pdf', 'cvs/Mariana S - Paid Media.docx'],
  'Updated CV arrives after the old one (Ali Raza)': ['cvs/Ali Raza CV.pdf', 'cvs/Ali-Raza-Resume.docx'],
  'Updated CV arrives before the old one (Hira Qureshi)': ['cvs/Hira Qureshi - Automation Engineer.pdf', 'cvs/Hira_Qureshi_CV.docx'],
  'CV with no email (Kofi Mensah)': ['cvs/Kofi_Mensah_CV.docx'],
  'Unreadable files (blurry photo + old .doc)': ['extra-tests/blurry-phone-photo-CV.pdf', 'extra-tests/old-word-format-CV.doc'],
};

const form = $input.first().json;
const env = String(form['Environment'] || '').trim();
const pick = String(form['Test case'] || '').trim();

if (env !== 'Test' && env !== 'Production') throw new Error('Environment must be Test or Production, got: ' + env);
if (!CASES[pick]) throw new Error('Unknown test case: ' + pick + '. Allowed: ' + Object.keys(CASES).join(' | '));

// Test = n8n's test URL: AA-RC-1 must be open with "Listen for test event" clicked.
// n8n's test URL takes ONE call per click, so Test mode sends only the first file.
// Production = the live URL: AA-RC-1 must be Active. Every file of the case is sent.
const webhook = N8N + (env === 'Test' ? '/webhook-test/aa-rc-cv' : '/webhook/aa-rc-cv');
const files = env === 'Test' ? CASES[pick].slice(0, 1) : CASES[pick];

return files.map((p) => {
  const file_name = p.split('/').pop();
  const folder = p.slice(0, p.length - file_name.length);
  return { json: { environment: env, test_case: pick, file_name, url: REPO + folder + encodeURIComponent(file_name), webhook } };
});
