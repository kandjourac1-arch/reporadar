export type ThemeMode = "paper" | "carbon";

const THEME_STORAGE_KEY = "reporadar-theme";

export function getInitialTheme(): ThemeMode {
  if (typeof window === "undefined") return "carbon";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "carbon" || stored === "paper") return stored;
  } catch {
    // Ignore storage access errors in restricted contexts
  }
  return "carbon";
}

export function applyTheme(mode: ThemeMode): void {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", mode === "carbon");
  try {
    window.localStorage.setItem(THEME_STORAGE_KEY, mode);
  } catch {
    // Ignore storage access errors
  }
}
