export type Lang = "en" | "uk" | "pl";

/** One dictionary per feature. `uk` and `pl` must have exactly the keys of `en`. */
export function dictionary<T extends Record<string, string>>(
  words: { en: T } & { uk: Record<keyof T, string>; pl: Record<keyof T, string> },
): Record<Lang, Record<keyof T, string>> {
  return words;
}
