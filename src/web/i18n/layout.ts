import type { Lang } from "./dictionary.js";
import { dictionary } from "./dictionary.js";

/** Words of the shared layout: navigation, preferences and their labels. */
export const layoutWords = dictionary({
  en: {
    logo: "Hive logo",
    brand: "Hive",
    menu: "Main menu",
    crumbs: "Breadcrumbs",
    projects: "Projects",
    batches: "Batches",
    account: "Account",
    users: "Users",
    signOut: "Sign out",
    signedInAs: "Signed in as",
    language: "Language",
    theme: "Theme",
    themeAuto: "Automatic",
    themeLight: "Light",
    themeDark: "Dark",
  },
  uk: {
    logo: "Логотип Hive",
    brand: "Hive",
    menu: "Головне меню",
    crumbs: "Навігація",
    projects: "Проєкти",
    batches: "Батчі",
    account: "Обліковий запис",
    users: "Користувачі",
    signOut: "Вийти",
    signedInAs: "Ви увійшли як",
    language: "Мова",
    theme: "Тема",
    themeAuto: "Автоматично",
    themeLight: "Світла",
    themeDark: "Темна",
  },
  pl: {
    logo: "Logo Hive",
    brand: "Hive",
    menu: "Menu główne",
    crumbs: "Ścieżka",
    projects: "Projekty",
    batches: "Partie",
    account: "Konto",
    users: "Użytkownicy",
    signOut: "Wyloguj",
    signedInAs: "Zalogowano jako",
    language: "Język",
    theme: "Motyw",
    themeAuto: "Automatyczny",
    themeLight: "Jasny",
    themeDark: "Ciemny",
  },
});

/** Language names are shown in their own language, so they are not translated. */
export const LANG_NAMES: Record<Lang, string> = {
  en: "English",
  uk: "Українська",
  pl: "Polski",
};
