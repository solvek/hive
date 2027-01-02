import { dictionary } from "./dictionary.js";

/** Words of the chart of the last day. "Completed" is the word of the progress block. */
export const trendWords = dictionary({
  en: {
    heading: "Last 24 hours",
    choice: "Figure shown",
    hours: "h",
    minutes: "min",
    ago: "ago",
    now: "now",
    none: "No data yet.",
  },
  uk: {
    heading: "Остання доба",
    choice: "Показник",
    hours: "год",
    minutes: "хв",
    ago: "тому",
    now: "зараз",
    none: "Даних ще немає.",
  },
  pl: {
    heading: "Ostatnia doba",
    choice: "Wskaźnik",
    hours: "godz.",
    minutes: "min",
    ago: "temu",
    now: "teraz",
    none: "Brak danych.",
  },
});
