// The skill and language vocabulary. One canonical name per skill, with the
// spellings people actually use in CVs and questions ("GHL", "QBO", "NodeJS"...).
// Code (not the AI) decides what a word means, so "Salesforce CPQ" can never be
// quietly widened to "Salesforce".

export const SKILLS = {
  "GoHighLevel": ["gohighlevel", "go high level", "go highlevel", "highlevel", "high level crm", "ghl", "leadconnector"],
  "Zapier": ["zapier"],
  "Make": ["make.com", "integromat"],
  "n8n": ["n8n"],
  "ClickFunnels": ["clickfunnels", "click funnels"],
  "Kajabi": ["kajabi"],
  "ActiveCampaign": ["activecampaign", "active campaign"],
  "HubSpot": ["hubspot", "hub spot"],
  "Twilio": ["twilio"],
  "Webhooks": ["webhooks", "webhook", "rest apis", "rest api"],
  "Email marketing": ["email marketing", "drip campaigns", "newsletters", "email sequences"],
  "WordPress": ["wordpress"],
  "Customer Success": ["customer success", "customer success manager", "csm"],
  "Zendesk": ["zendesk"],
  "Intercom": ["intercom"],
  "Salesforce": ["salesforce", "sfdc"],
  "Freshdesk": ["freshdesk"],
  "Onboarding": ["onboarding", "onboarded"],
  "Account management": ["account management", "account manager", "book of accounts"],
  "Gainsight": ["gainsight"],
  "Jira": ["jira"],
  "React": ["react", "react.js", "reactjs", "react js"],
  "Node.js": ["node.js", "nodejs", "node js"],
  "TypeScript": ["typescript"],
  "PostgreSQL": ["postgresql", "postgres", "psql"],
  "AWS": ["aws", "amazon web services"],
  "Python": ["python"],
  "Django": ["django"],
  "Next.js": ["next.js", "nextjs"],
  "Docker": ["docker"],
  "MongoDB": ["mongodb", "mongo"],
  "GraphQL": ["graphql"],
  "Vue.js": ["vue.js", "vuejs", "vue"],
  "PHP": ["php"],
  "Laravel": ["laravel"],
  "JavaScript": ["javascript"],
  "Meta Ads": ["meta ads", "meta ad", "facebook ads", "facebook ad", "facebook & instagram ads", "facebook and instagram ads", "fb ads", "instagram ads", "meta advertising"],
  "Google Ads": ["google ads", "google ad", "google adwords", "adwords", "local services ads"],
  "TikTok Ads": ["tiktok ads", "tik tok ads"],
  "Google Analytics": ["google analytics", "ga4"],
  "Looker Studio": ["looker studio", "google data studio", "data studio"],
  "Copywriting": ["copywriting", "ad copy", "copywriter"],
  "Shopify": ["shopify"],
  "LinkedIn Ads": ["linkedin ads"],
  "Executive Assistant": ["executive assistant", "exec assistant", "executive assistants"],
  "QuickBooks Online": ["quickbooks online", "quickbooks", "qbo", "quick books"],
  "Xero": ["xero"],
  "Calendar management": ["calendar management", "managed calendars", "calendars across"],
  "Google Workspace": ["google workspace", "g suite", "gsuite"],
  "Microsoft Office": ["microsoft office", "ms office", "excel"],
  "Bookkeeping": ["bookkeeping", "bookkeeper", "keep our books", "kept the books"],
  "Data entry": ["data entry"],
  "Clio": ["clio"],
};

// "Make" is also an ordinary English verb, so it only counts in these shapes:
// "Make.com", "Integromat", "Make scenarios", or as an item in a list ("Tools: Make, Zapier").
const SPECIAL = {
  "Make": /([Mm]ake\.com|[Ii]ntegromat|\bMake\b(?=\s+scenarios?)|(?:^|[,:|•\n]\s*|[-–]\s+)Make\b(?=\s*(?:[,|)\n(]|$)))/m,
};

export const LANGUAGES = {
  "English": ["english"], "Arabic": ["arabic", "arabe"], "French": ["french", "français", "francais"],
  "Spanish": ["spanish", "español", "espanol", "castellano"], "Portuguese": ["portuguese", "português", "portugues"],
  "Tagalog": ["tagalog", "filipino"], "Urdu": ["urdu"], "Hindi": ["hindi"], "Malayalam": ["malayalam"],
  "Swahili": ["swahili", "kiswahili"], "Zulu": ["zulu", "isizulu"], "Polish": ["polish"], "Romanian": ["romanian"],
  "Twi": ["twi"], "German": ["german", "deutsch"], "Italian": ["italian"], "Turkish": ["turkish"], "Russian": ["russian"],
  "Mandarin": ["mandarin", "chinese"], "Japanese": ["japanese"], "Dutch": ["dutch"], "Bengali": ["bengali"],
};

export const LEVEL_RANK = { basic: 1, professional: 2, fluent: 3, native: 4 };
export const LEVEL_WORDS = { basic: "basic", professional: "conversational", fluent: "fluent", native: "native" };

// "C1", "mother tongue", "B2", "conversational"... -> native | fluent | professional | basic
export function normalizeLevel(raw) {
  const s = String(raw || "").toLowerCase();
  if (!s.trim()) return "professional";
  if (/native|mother tongue|first language|bilingual/.test(s)) return "native";
  if (/\bc2\b|\bc1\b|fluent|full professional|advanced|proficient|excellent/.test(s)) return "fluent";
  if (/\ba1\b|\ba2\b|basic|beginner|elementary|limited|some\b|learning/.test(s)) return "basic";
  return "professional"; // b1/b2, intermediate, conversational, good, working proficiency
}

export function normText(s) {
  return " " + String(s || "").toLowerCase()
    .normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9+#.&]+/g, " ")
    .replace(/\.(\s|$)/g, " ")
    .replace(/\s+/g, " ").trim() + " ";
}

const ALIAS_INDEX = (() => {
  const idx = [];
  for (const [name, aliases] of Object.entries(SKILLS)) for (const a of [name, ...aliases]) idx.push([normText(a).trim(), name]);
  return idx.sort((x, y) => y[0].length - x[0].length);
})();

// Exact term -> canonical skill name, or null. "GHL" -> "GoHighLevel"; "Salesforce CPQ" -> null.
export function canonicalSkill(term) {
  const t = normText(term).trim();
  if (!t) return null;
  for (const [a, name] of ALIAS_INDEX) if (a === t) return name;
  return null;
}

export function canonicalLanguage(term) {
  const t = normText(term).trim();
  for (const [name, aliases] of Object.entries(LANGUAGES)) if (t === normText(name).trim() || aliases.some((a) => normText(a).trim() === t)) return name;
  return null;
}

// Does this text mention the skill (any spelling)? Used to check the AI did not invent a skill.
export function textMentionsSkill(text, skill) {
  if (SPECIAL[skill]) return SPECIAL[skill].test(String(text || ""));
  const n = normText(text);
  const aliases = [skill, ...(SKILLS[skill] || [])];
  return aliases.some((a) => {
    const t = normText(a).trim();
    // very short aliases ("ts", "js", "csm") only count as whole words in a list-like context
    if (t.length <= 3 && !/\d/.test(t)) return new RegExp(`(?:^|[\\s,(/|])${t}(?:$|[\\s,)/|])`).test(n) && n.includes(` ${t} `);
    return n.includes(` ${t} `);
  });
}

// All canonical skills a text mentions.
export function skillsInText(text) {
  return Object.keys(SKILLS).filter((s) => textMentionsSkill(text, s));
}

export function textHasPhrase(text, phrase) {
  const p = normText(phrase).trim();
  return !!p && normText(text).includes(` ${p} `);
}
