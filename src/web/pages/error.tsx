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
