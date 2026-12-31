import { Layout } from "../components/layout.js";
import type { View } from "../contract.js";
import { type ErrorMessage, appWords } from "../i18n/app.js";

/** The page of a failed request: the layout with the reason in the page language. */
export function ErrorPage({ view, message }: { view: View; message: ErrorMessage }) {
  const words = appWords[view.lang];
  return (
    <Layout view={view} title={words.errorTitle}>
      <p role="alert">{words[message]}</p>
    </Layout>
  );
}

/** The page of a project, chapter or page that is missing or hidden from the actor; each page passes its own words. */
export function NotFoundPage({ view, title, text }: { view: View; title: string; text: string }) {
  return (
    <Layout view={view} title={title}>
      <p>{text}</p>
    </Layout>
  );
}
