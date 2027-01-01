// The portal's test page: 10 questions with known right answers, graded strictly.
// A question passes only if the bot returns exactly the expected people (order doesn't
// matter), or says "no good match" when nobody is expected. Extra or missing people fail it.

// Names are compared without capitals or accents ("ALI RAZA" = "Ali Raza", "Lucia" = "Lucía").
const key = (n) => String(n || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

export function gradeAnswer(q, ans) {
  const a = ans || {};
  const got = (a.matches || []).map((m) => m.name).sort();
  const want = [...(q.expected || [])].sort();
  const gotK = got.map(key), wantK = want.map(key);
  const same = gotK.length === wantK.length && [...gotK].sort().every((x, i) => x === [...wantK].sort()[i]);
  const pass = q.no_match ? a.no_match === true && got.length === 0 : !a.error && same;
  return {
    n: q.n, question: q.question, expected: want, no_match: !!q.no_match, why: q.why || "",
    got, pass, extra: got.filter((x) => !wantK.includes(key(x))), missing: want.filter((x) => !gotK.includes(key(x))),
    how: a.how || null, understood: a.understood || "", message: a.error ? "Error: " + a.error : a.message || "",
    matches: (a.matches || []).map((m) => ({ name: m.name, score: m.score, reason1: m.reason1, reason2: m.reason2, cv: m.cv })),
  };
}

export function gradeRun(questions, answers) {
  const details = questions.map((q, i) => gradeAnswer(q, answers[i]));
  return { score: details.filter((d) => d.pass).length, total: questions.length, details };
}
