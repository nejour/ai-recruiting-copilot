// Vercel function: /api/portal (see lib/portal-server.mjs)
import { createApi } from "../lib/portal-server.mjs";
const api = createApi();
export default (req, res) => api.portal(req, res);
