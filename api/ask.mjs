// Vercel function: /api/ask (see lib/portal-server.mjs)
import { createApi } from "../lib/portal-server.mjs";
const api = createApi();
export default (req, res) => api.ask(req, res);
