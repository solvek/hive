import { Hono } from "hono";

const app = new Hono();

app.get("/", (c) => c.text("Hive"));

export default app;
