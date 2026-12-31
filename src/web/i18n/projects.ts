import { dictionary } from "./dictionary.js";

/** Words of the project list: its title, its notes and the priority names. */
export const projectsWords = dictionary({
  en: {
    title: "Projects",
    empty: "No projects yet.",
    paused: "Paused",
    priority: "Priority",
    priorityLow: "Low",
    priorityNormal: "Normal",
    priorityHigh: "High",
    badOwner: "The owner in the address is not valid.",
    forbidden: "Only an admin may list the projects of another user.",
  },
  uk: {
    title: "Проєкти",
    empty: "Проєктів ще немає.",
    paused: "Призупинено",
    priority: "Пріоритет",
    priorityLow: "Низький",
    priorityNormal: "Звичайний",
    priorityHigh: "Високий",
    badOwner: "Власника в адресі не розпізнано.",
    forbidden: "Лише адміністратор може переглядати проєкти іншого користувача.",
  },
  pl: {
    title: "Projekty",
    empty: "Nie ma jeszcze projektów.",
    paused: "Wstrzymany",
    priority: "Priorytet",
    priorityLow: "Niski",
    priorityNormal: "Zwykły",
    priorityHigh: "Wysoki",
    badOwner: "Nieprawidłowy właściciel w adresie.",
    forbidden: "Tylko administrator może przeglądać projekty innego użytkownika.",
  },
});
