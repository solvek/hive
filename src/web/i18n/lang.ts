import { z } from "zod";
import type { Lang } from "./dictionary.js";

export const LANGS = ["en", "uk", "pl"] as const satisfies readonly Lang[];

const langCookie = z.enum(LANGS);

interface LangItem {
  lang: Lang;
  q: number;
}

/** Chooses the interface language: a valid cookie, else the best Accept-Language, else English. */
export function pickLang(cookie: string | undefined, acceptLanguage: string | undefined): Lang {
  const fromCookie = langCookie.safeParse(cookie);
  if (fromCookie.success) return fromCookie.data;
  return bestFromAcceptLanguage(acceptLanguage) ?? "en";
}

function bestFromAcceptLanguage(header: string | undefined): Lang | undefined {
  if (header === undefined) return undefined;
  const items: LangItem[] = [];
  for (const raw of header.split(",")) {
    const item = parseItem(raw);
    if (item !== undefined) items.push(item);
  }
  // Array.prototype.sort is stable, so equal q values keep the header order.
  items.sort((a, b) => b.q - a.q);
  return items[0]?.lang;
}

function parseItem(raw: string): LangItem | undefined {
  const [tag = "", ...params] = raw.split(";");
  const primary = tag.trim().toLowerCase().split("-")[0] ?? "";
  const lang = LANGS.find((supported) => supported === primary);
  if (lang === undefined) return undefined;
  let q = 1;
  for (const param of params) {
    const [name = "", value = ""] = param.trim().split("=");
    if (name.trim().toLowerCase() !== "q") continue;
    q = Number(value.trim());
  }
  if (!Number.isFinite(q) || q <= 0) return undefined;
  return { lang, q };
}
