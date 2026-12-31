# Deploying Hive: step by step

[Українською](deploy.uk.md)

For the owner. About 30 to 40 minutes. Placeholders such as `<domain>` stand for your values; never commit real ones.

Checked on 2026-12-31 against the code on `main` and the sources of the libraries in `pnpm-lock.yaml` (for example, how `pg` reads `sslmode`). The pages of Vercel and Supabase could not be read from the build environment, so a step marked **†** is unverified: a button may be named differently. Nobody has deployed Hive yet.

## 0. Before you start
- [ ] The code is on `main`: the application and `.github/workflows/release.yml` for releasing by tag (part 6).
- [ ] On your computer: Git, Node.js 26, pnpm (`npm install --global pnpm@10.28.0`).
- [ ] Accounts: GitHub (owner of `solvek/hive`), Supabase, Vercel, the Cloudflare account that holds the domain.

```sh
git clone https://github.com/solvek/hive.git
cd hive
pnpm install
cp .env.example .env      # ignored by git; you fill it in below
```

## 1. Supabase: the database
1. Open https://supabase.com/dashboard/new (sign in with GitHub).
2. Fill in:
   - **Project name**: `hive`.
   - **Database password**: generate one and save it in your password manager. It is not shown again.
   - **Region**: Frankfurt (`eu-central-1`). It must match `regions` in `vercel.json` (`fra1`).
   - **Automatically expose new tables**: leave it unchecked.
   - Plan: **Free** (at most 2 active free projects per account).
3. Create the project and wait until it is ready.
4. **Turn the Data API off.** Hive talks to PostgreSQL directly and never uses Supabase's REST API. Open https://supabase.com/dashboard/project/_/integrations/data_api/overview (pick the project) and switch **Enable Data API** off.
5. **Copy two connection strings.** Press **Connect** at the top of the project page.
   - **Transaction pooler** (port 6543) → `DATABASE_URL`.
   - **Session pooler** (port 5432) → `MIGRATIONS_DATABASE_URL`.
6. In both, replace `[YOUR-DATABASE-PASSWORD]` with the password. Characters such as `& # ? @ : /` or a space must be percent-encoded (`#` is `%23`). A password of letters and digits avoids this.
7. Add to the end of both strings: `?uselibpqcompat=true&sslmode=require`
   - It encrypts the connection without checking the server certificate. Plain `sslmode=require` makes the Node driver check the certificate, which **†** usually fails for Supabase's pooler with `SELF_SIGNED_CERT_IN_CHAIN`. Without any `sslmode` the connection is not encrypted.

Forgot the password: **Connect → Reset database password**. Then update both strings everywhere.

## 2. Fill in `.env`
Make two secrets:

```sh
openssl rand -base64 32   # BETTER_AUTH_SECRET
openssl rand -hex 32      # CRON_SECRET
```

| Name | Value |
| --- | --- |
| `DATABASE_URL` | transaction pooler string with the ending from 1.7 |
| `MIGRATIONS_DATABASE_URL` | session pooler string with the same ending |
| `APP_URL` | `https://<domain>`, no slash at the end |
| `BETTER_AUTH_SECRET` | first secret (at least 32 characters) |
| `CRON_SECRET` | second secret (at least 32 characters) |
| `ADMIN_EMAIL` | your e-mail: the superadmin's login |

## 3. Create the tables and the superadmin
From the repository folder:

```sh
pnpm exec tsx --env-file=.env scripts/migrate.ts
```
Expected: `Applied: 0001_hive.sql, ...`. A second run says `No pending migrations.`

```sh
pnpm exec tsx --env-file=.env scripts/bootstrap.ts
```
Expected: `Created <e-mail>. Password, shown only now: ...`. **Save the password at once.** A second run says `An admin already exists.`

In Supabase, **Table Editor** now shows `projects`, `pages`, `user` and the other tables.

## 4. Vercel: the site
1. Sign up at https://vercel.com/signup with GitHub, plan **Hobby** (free, **non-commercial use only**).
2. Create the project from your computer. Do **not** import the repository in the web interface: releases go through GitHub (part 6), and a connected repository is not needed.

```sh
npm install --global vercel@69.12.0
vercel login
vercel link          # answer: set up, your account, create a new project named hive, directory ./
cat .vercel/project.json   # keep orgId and projectId for part 6
```
3. Add the variables. Open https://vercel.com/dashboard → project **hive** → **Environment Variables** in the sidebar. For each, enter **Name** and **Value**, choose the environment **Production** only, keep the type **Secret** **†**, press **Save**.
   - `DATABASE_URL`
   - `APP_URL`
   - `BETTER_AUTH_SECRET`
   - `CRON_SECRET`

   `MIGRATIONS_DATABASE_URL` and `ADMIN_EMAIL` are not needed on Vercel.
4. A changed variable reaches the site only with the next deployment.
5. **Settings → Deployment Protection**: keep **Standard Protection** (it leaves the production domain public). If visitors are asked to sign in to Vercel, this setting is **All Deployments**; change it.

## 5. The domain
1. In the Vercel project: **Settings → Domains → Add Existing**, enter `<domain>` (for example a subdomain such as `hive.example.org`).
2. Vercel shows the record to create. For a subdomain it is a **CNAME** with a target unique to your project.
3. Open https://dash.cloudflare.com, switch to the account that holds the domain, choose the domain, then **DNS → Records → Add record**:

| Field | Value |
| --- | --- |
| Type | `CNAME` (an apex domain uses the `A` record Vercel shows) |
| Name | the subdomain part, for example `hive` |
| Target | copy from Vercel |
| Proxy status | **DNS only** (grey cloud) **†** |

4. If Vercel also shows a **TXT** record (the domain is used by another Vercel account), add it in the same place: name `_vercel`, value from Vercel.
5. Back in Vercel wait until the domain shows as valid. The certificate is issued automatically.

## 6. Release
`vercel.json` turns automatic deployment of `main` off, because the agents push straight to `main`. The site changes only when you push a tag `v*`; `.github/workflows/release.yml` checks the code, applies migrations and deploys.

1. Make a token: https://vercel.com/account/tokens **†** → **Create**. Copy it now.
2. Open https://github.com/solvek/hive/settings/secrets/actions **†** → **New repository secret**, four times:

| Secret | Value |
| --- | --- |
| `VERCEL_TOKEN` | the token |
| `VERCEL_ORG_ID` | `orgId` from `.vercel/project.json` |
| `VERCEL_PROJECT_ID` | `projectId` from the same file |
| `MIGRATIONS_DATABASE_URL` | session pooler string with the ending from 1.7 |

3. Release:

```sh
git pull
git tag v0.1.0
git push origin v0.1.0
```
4. Watch https://github.com/solvek/hive/actions. The last step prints the address of the deployment. Next releases: `v0.1.1`, `v0.2.0` and so on.


## 7. Check that it works
- [ ] `https://<domain>` opens and leads to the sign-in page.
- [ ] Sign in with `ADMIN_EMAIL` and the password from part 3, then change the password.
- [ ] Add a second user; the site shows their password once.
- [ ] The keepalive route refuses strangers and accepts the secret:

```sh
curl -i https://<domain>/api/cron/keepalive                                        # 401
curl -i -H "Authorization: Bearer <CRON_SECRET>" https://<domain>/api/cron/keepalive   # 200
```
- [ ] Vercel project → **Cron Jobs** (or **Schedules**) lists one daily job **†**. It keeps Supabase from pausing.
- [ ] Sign-in does not time out; errors are under the project's **Logs** (Hobby keeps them 1 hour).

## 8. Connect an agent
- Claude in the browser or app: https://claude.ai/customize/connectors → add a custom connector with the address `https://<domain>/mcp` **†**, then sign in on your site and allow access.
- Claude Code: `claude mcp add --transport http hive https://<domain>/mcp`, then `/mcp` in a session to sign in.

## Changing things later
| You want | Do |
| --- | --- |
| Every push to `main` goes live | delete `"git"` from `vercel.json`, connect the repository in Vercel (**Settings → Git**), run migrations yourself before pushing |
| Another region | change `regions` in `vercel.json` and create the Supabase project in the matching region |
| Another domain | add it in Vercel, create its DNS record, change `APP_URL`, release |
| New secret or database password | change it in Vercel (and in GitHub for `MIGRATIONS_DATABASE_URL`), then release |

## When something goes wrong
| Sign | Likely cause |
| --- | --- |
| `SELF_SIGNED_CERT_IN_CHAIN` | the ending from 1.7 is missing |
| `password authentication failed` | wrong password, or not percent-encoded |
| `ENETUNREACH` or a timeout | you used the direct connection (IPv6); use a pooler string |
| Site worked, now every page fails | Supabase paused the project after a week without activity: open the dashboard and restore it |
| Sign-in loops or "invalid origin" | `APP_URL` differs from the address in the browser |
| Deployment fails on a cron expression | Hobby allows a cron job at most once a day |

## Sources
- https://supabase.com/docs/guides/database/connecting-to-postgres
- https://supabase.com/docs/guides/database/data-api
- https://supabase.com/changelog/45329-breaking-change-tables-not-exposed-to-data-and-graphql-api-automatically
- https://vercel.com/docs/environment-variables/managing-environment-variables
- https://vercel.com/docs/domains/working-with-domains/add-a-domain
- https://vercel.com/docs/deployment-protection
- https://vercel.com/kb/guide/can-you-deploy-based-on-tags-releases-on-vercel
- https://developers.cloudflare.com/dns/manage-dns-records/how-to/create-dns-records/
