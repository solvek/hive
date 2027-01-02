/** Props of the shared components. Pages use these components and add no copies of them. */
import type { Child } from "hono/jsx";
import type { Actor, Attrs, Counts, Trend } from "../core/types.js";
import type { Lang } from "./i18n/dictionary.js";

export type Theme = "light" | "dark" | "auto";

export interface View {
  lang: Lang;
  theme: Theme;
  actor?: Actor & { email: string };
}
export interface LayoutProps {
  view: View;
  title: string;
  crumbs?: { label: string; href: string }[];
  children: Child;
}
export interface ProgressBlockProps {
  view: View;
  counts: Counts; // "completed" adds up the final statuses of byStatus
}
export interface TrendChartProps {
  view: View;
  trend: Trend;
}
export interface AttributeTableProps {
  view: View;
  attrs: Attrs;
}
export interface ConfirmButtonProps {
  view: View;
  action: string; // form POST target
  label: string;
  question: string;
}

export interface CopyFieldProps {
  view: View;
  value: string; // shown as is and put on the clipboard
}

/** What page modules get from the app, so tests can pass fakes. */
export interface WebVariables {
  db: import("../db/contract.js").Db;
  view: View;
}
