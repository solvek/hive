import { dictionary } from "./dictionary.js";

/** Words of the error page the app shows for a failed request. */
export const appWords = dictionary({
  en: {
    errorTitle: "Error",
    notFound: "The page was not found, or you cannot see it.",
    invalid: "The request is not valid.",
    conflict: "The change conflicts with the current state. Reload the page and try again.",
    paused: "The project is paused.",
    forbidden: "You are not allowed to do this.",
  },
  uk: {
    errorTitle: "Помилка",
    notFound: "Сторінку не знайдено, або до неї немає доступу.",
    invalid: "Запит некоректний.",
    conflict: "Дія суперечить поточному стану. Оновіть сторінку і спробуйте ще раз.",
    paused: "Проєкт призупинено.",
    forbidden: "Немає доступу до цієї дії.",
  },
  pl: {
    errorTitle: "Błąd",
    notFound: "Nie znaleziono strony albo nie masz do niej dostępu.",
    invalid: "Zapytanie jest nieprawidłowe.",
    conflict: "Zmiana koliduje z obecnym stanem. Odśwież stronę i spróbuj ponownie.",
    paused: "Projekt jest wstrzymany.",
    forbidden: "Nie masz uprawnień do tej czynności.",
  },
});

/** The key of the words that explain a failed request. */
export type ErrorMessage = Exclude<keyof (typeof appWords)["en"], "errorTitle">;
