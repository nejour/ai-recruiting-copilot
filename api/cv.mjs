// Vercel function: /api/cv?f=<file name> (see lib/portal-server.mjs)
import { createApi } from "../lib/portal-server.mjs";
const api = createApi();
export default (req, res) => api.cv(req, res);
