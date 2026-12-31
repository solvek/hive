import { dictionary } from "./dictionary.js";

/** Words of the progress block: its heading, the labels of its figures and the bar. */
export const progressWords = dictionary({
  en: {
    heading: "Progress",
    total: "Total pages",
    busy: "In work",
    completed: "Completed",
    bar: "Completed pages",
    byStatus: "By status",
  },
  uk: {
    heading: "Прогрес",
    total: "Усього сторінок",
    busy: "В роботі",
    completed: "Завершено",
    bar: "Завершені сторінки",
    byStatus: "За статусом",
  },
  pl: {
    heading: "Postęp",
    total: "Stron łącznie",
    busy: "W toku",
    completed: "Ukończono",
    bar: "Ukończone strony",
    byStatus: "Według statusu",
  },
});
