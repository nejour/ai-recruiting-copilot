// Vercel function: /api/upload-cv (see lib/portal-server.mjs)
import { createApi } from "../lib/portal-server.mjs";
const api = createApi();
export default (req, res) => api.uploadCv(req, res);
