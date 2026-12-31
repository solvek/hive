import { dictionary } from "./dictionary.js";

/** Words of the page where a user lets an MCP client in. */
export const consentWords = dictionary({
  en: {
    title: "Connect an application",
    asks: "This application asks for access to Hive on your behalf:",
    name: "Name",
    unnamed: "no name",
    id: "Identifier",
    target: "Access goes to",
    account: "Your account",
    access: "It will be able to see and change everything you can see and change in your projects.",
    unverified:
      "Hive does not verify the name. Allow access only if you have just started connecting this application yourself.",
    allow: "Allow",
    deny: "Deny",
    invalid: "The request of the application is invalid or has expired. Start connecting it again.",
  },
  uk: {
    title: "Підключення застосунку",
    asks: "Цей застосунок просить доступ до Hive від вашого імені:",
    name: "Назва",
    unnamed: "без назви",
    id: "Ідентифікатор",
    target: "Доступ отримає",
    account: "Ваш обліковий запис",
    access: "Він зможе бачити й змінювати все, що можете бачити й змінювати ви у своїх проєктах.",
    unverified:
      "Hive не перевіряє назву. Дозволяйте доступ, лише якщо ви щойно самі почали підключати цей застосунок.",
    allow: "Дозволити",
    deny: "Відхилити",
    invalid: "Запит застосунку недійсний або застарів. Почніть підключення ще раз.",
  },
  pl: {
    title: "Łączenie aplikacji",
    asks: "Ta aplikacja prosi o dostęp do Hive w Twoim imieniu:",
    name: "Nazwa",
    unnamed: "bez nazwy",
    id: "Identyfikator",
    target: "Dostęp otrzyma",
    account: "Twoje konto",
    access: "Będzie mogła widzieć i zmieniać wszystko, co Ty możesz widzieć i zmieniać w swoich projektach.",
    unverified:
      "Hive nie sprawdza nazwy. Zezwól na dostęp tylko wtedy, gdy przed chwilą samodzielnie rozpoczęto łączenie tej aplikacji.",
    allow: "Zezwól",
    deny: "Odmów",
    invalid: "Żądanie aplikacji jest nieprawidłowe lub wygasło. Rozpocznij łączenie jeszcze raz.",
  },
});
