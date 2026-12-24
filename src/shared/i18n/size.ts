import type { Language } from "../preferences.ts";

const UNITS: Record<Language, readonly string[]> = { en: ["B", "KB", "MB", "GB"], fr: ["o", "Ko", "Mo", "Go"] };

/** "7.9 KB", "48 MB". One decimal under 10. */
export function sizeText(language: Language, bytes: number): string {
  let unit = 0;
  let value = bytes;
  const shown = () => (unit === 0 || value >= 9.95 ? Math.round(value) : Math.round(value * 10) / 10);
  while (shown() >= 1024 && unit < 3) {
    value /= 1024;
    unit++;
  }
  const text = unit === 0 || value >= 9.95 ? String(shown()) : shown().toFixed(1);
  return language === "fr" ? `${text.replace(".", ",")}\u202f${UNITS.fr[unit]}` : `${text} ${UNITS.en[unit]}`;
}
