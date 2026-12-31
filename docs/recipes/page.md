# A page module

Copy `src/web/pages/account/routes.tsx`, its words and its test.

- `src/web/pages/<name>/routes.tsx` exports `<name>Routes(...)`, a Hono app with full paths; the app mounts it at `/`.
- `c.get("view")` (lang, theme, actor) and `c.get("db")` come from the app. No `view.actor`: not signed in.
- Words: `src/web/i18n/<name>.ts` with `dictionary()`, all of `en`, `uk`, `pl`.
- Frame: `Layout` with `view`, `title`, `crumbs`. No own page frame and no copies of components.
- Every POST route takes `csrf` as its own argument. Never `use()` it: that would also guard `/mcp` and `/api/auth`.
- Input goes through Zod. Success: redirect 303. Rejected form: the page again with status 400 and `role="alert"`.

```tsx
export function thingRoutes(auth: Auth) {
  const sameOrigin = csrf({ origin: new URL(auth.options.baseURL).origin });
  return new Hono<{ Variables: WebVariables }>().post("/things", sameOrigin, async (c) => {
    const view = c.get("view");
    if (view.actor === undefined) return c.redirect("/login", 303);
    const form = ThingForm.safeParse(await c.req.parseBody());
    if (!form.success) return c.html(<ThingPage view={view} error="badName" />, 400);
    // ... call a function of src/services with c.get("db") and view.actor
    return c.redirect("/things", 303);
  });
}
```

Test (`test/<name>.test.ts`): `testDb("<name>")`, a Hono app whose middleware sets `view` (and `db`), then
`app.route("/", thingRoutes(auth))` and `app.request(...)`. A form POST sends
`content-type: application/x-www-form-urlencoded` and `origin: APP_URL`; also test a foreign origin (403).
See `test/account.test.ts`.
