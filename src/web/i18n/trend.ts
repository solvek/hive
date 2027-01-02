import { dictionary } from "./dictionary.js";

/** Words of the chart of the last day. "Completed" is the word of the progress block. */
export const trendWords = dictionary({
  en: {
    heading: "Last 24 hours",
    choice: "Figure shown",
    none: "No data yet.",
  },
  uk: {
    heading: "Остання доба",
    choice: "Показник",
    none: "Даних ще немає.",
  },
  pl: {
    heading: "Ostatnia doba",
    choice: "Wskaźnik",
    none: "Brak danych.",
  },
});
