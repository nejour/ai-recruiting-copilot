// GoHighLevel helpers used inside the workflows.

import { splitName } from "./util.mjs";

// Find the pipeline and stage ids by name, so nothing breaks if ids change.
export function pickStage(pipelinesResponse, pipelineName, stageName) {
  const norm = (s) => String(s || "").trim().toLowerCase();
  const pipelines = (pipelinesResponse && pipelinesResponse.pipelines) || [];
  const p = pipelines.find((x) => norm(x.name) === norm(pipelineName));
  if (!p) throw new Error(`GoHighLevel pipeline "${pipelineName}" not found. Create it (see the setup guide) or fix the ghl_pipeline_name setting.`);
  const st = (p.stages || []).find((x) => norm(x.name) === norm(stageName));
  if (!st) throw new Error(`Stage "${stageName}" not found in pipeline "${pipelineName}". It has: ${(p.stages || []).map((x) => x.name).join(", ")}.`);
  return { pipelineId: p.id, stageId: st.id };
}

// stage id -> stage name, for syncing manual moves back from GoHighLevel
export function stageNames(pipelinesResponse, pipelineName) {
  const p = ((pipelinesResponse && pipelinesResponse.pipelines) || []).find((x) => String(x.name).trim().toLowerCase() === String(pipelineName).trim().toLowerCase());
  const out = {};
  for (const s of (p && p.stages) || []) out[s.id] = s.name;
  return { pipelineId: p ? p.id : null, names: out };
}

const slug = (s) => String(s || "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40);

export function candidateContactBody(c, role, locationId) {
  const { first, last } = splitName(c.name);
  const body = {
    locationId, email: c.email || undefined, phone: c.phone || undefined,
    firstName: first || undefined, lastName: last || undefined, name: c.name,
    source: "AA Recruiting Copilot",
    tags: ["AA-rc-candidate", `AA-rc-role-${slug(role.slug || role.title)}`],
  };
  for (const k of Object.keys(body)) if (body[k] === undefined) delete body[k];
  return body;
}

export function candidateOpportunityBody({ pipelineId, stageId }, c, role, contactId, locationId) {
  return {
    pipelineId, locationId, contactId, pipelineStageId: stageId, status: "open",
    name: `AA-${c.name} → ${role.title}${role.client_company ? ` (${role.client_company})` : ""}`.slice(0, 120),
  };
}
