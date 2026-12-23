import { createApp } from "../dist/app.js";

// Vercel serverless entry. `npm run build` compiles src/ to dist/ before this file is bundled.
const app = createApp();

export default app;
