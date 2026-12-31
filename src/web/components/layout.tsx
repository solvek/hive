import { raw } from "hono/html";
import type { LayoutProps, Theme } from "../contract.js";
import { layoutWords, LANG_NAMES } from "../i18n/layout.js";
import { LANGS } from "../i18n/lang.js";
import type { Lang } from "../i18n/dictionary.js";

/** Where the shared links go. Pages mounted under these paths must match. */
export const NAV_PATHS = {
  home: "/projects",
  projects: "/projects",
  batches: "/batches",
  account: "/password",
  users: "/admin",
  signOut: "/logout",
} as const;

const THEMES: readonly Theme[] = ["auto", "light", "dark"];

/** The page frame: head, header with navigation and preferences, breadcrumbs and the content. */
export function Layout(props: LayoutProps) {
  const { view, title, crumbs = [], children } = props;
  const words = layoutWords[view.lang];
  const actor = view.actor;
  const lastCrumb = crumbs.length - 1;

  return (
    <>
      {raw("<!doctype html>")}
      <html lang={view.lang} data-theme={view.theme}>
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <title>{`${title} · ${words.brand}`}</title>
          <link rel="icon" href="/favicon.ico" sizes="32x32" />
          <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
          <link rel="stylesheet" href="/app.css" />
          <script src="/app.js" defer />
        </head>
        <body>
          <header class="top">
            <a class="brand" href={NAV_PATHS.home}>
              <img src="/logo.svg" alt={words.logo} width="32" height="32" />
              <span>{words.brand}</span>
            </a>
            {actor !== undefined && (
              <nav aria-label={words.menu} class="menu">
                <ul>
                  <li>
                    <a href={NAV_PATHS.projects}>{words.projects}</a>
                  </li>
                  <li>
                    <a href={NAV_PATHS.batches}>{words.batches}</a>
                  </li>
                  <li>
                    <a href={NAV_PATHS.account}>{words.account}</a>
                  </li>
                  {actor.isAdmin && (
                    <li>
                      <a href={NAV_PATHS.users}>{words.users}</a>
                    </li>
                  )}
                  <li>
                    <form method="post" action={NAV_PATHS.signOut}>
                      <button type="submit">{words.signOut}</button>
                    </form>
                  </li>
                </ul>
                <p class="who">
                  {words.signedInAs} <span>{actor.email}</span>
                </p>
              </nav>
            )}
            <div class="prefs">
              <label>
                {words.language}{" "}
                <select name="lang" data-cookie="lang">
                  {LANGS.map((code: Lang) => (
                    <option value={code} selected={code === view.lang}>
                      {LANG_NAMES[code]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {words.theme}{" "}
                <select name="theme" data-cookie="theme">
                  {THEMES.map((value) => (
                    <option value={value} selected={value === view.theme}>
                      {value === "auto" ? words.themeAuto : value === "light" ? words.themeLight : words.themeDark}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </header>
          <main>
            {crumbs.length > 0 && (
              <nav aria-label={words.crumbs}>
                <ol class="crumbs">
                  {crumbs.map((crumb, index) => (
                    <li>
                      <a href={crumb.href} aria-current={index === lastCrumb ? "page" : undefined}>
                        {crumb.label}
                      </a>
                    </li>
                  ))}
                </ol>
              </nav>
            )}
            <h1>{title}</h1>
            {children}
          </main>
        </body>
      </html>
    </>
  );
}
