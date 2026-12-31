// Local server. On Vercel the app in src/index.ts is served directly and public/ comes from the CDN.
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { Hono } from "hono";
import app from "../src/index.js";

const server = new Hono().use(serveStatic({ root: "./public" })).route("/", app);
const port = Number(process.env.PORT ?? 8787);

serve({ fetch: server.fetch, port }, () => {
  console.log(`http://localhost:${String(port)}`);
});
