// What Vercel runs. Its builder leaves out .tsx files, so the build command (vercel.json) compiles
// src/ to dist/ and this file loads the result. The name outranks src/app.ts, which Vercel would
// otherwise take for the entry, and the "hono" import is how Vercel recognises it.
import "hono";
import app from "./dist/index.js";

export default app;
