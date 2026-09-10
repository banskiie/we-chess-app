import { useEffect } from 'react';
import { I18nManager } from 'react-native';
import { create } from 'zustand';
import { I18n } from 'i18n-js';
import * as Localization from 'expo-localization';
import * as SecureStore from 'expo-secure-store';

import { en } from './locales/en-US';
import { es } from './locales/es-ES';
import { de } from './locales/de-DE';
import { ru } from './locales/ru-RU';
import { fr } from './locales/fr-FR';
import { ar } from './locales/ar-SA';
import { tl } from './locales/tl-PH';
import { tr } from './locales/tr-TR';
import { zh } from './locales/zh-CN';
import { hi } from './locales/hi-IN';
import {
  DEFAULT_LANGUAGE,
  isLanguageTag,
  languageOf,
  pickLanguage,
  type LanguageTag,
} from './languages';

const LANGUAGE_KEY = 'app_language';

const i18n = new I18n({
  'en-US': en,
  'es-ES': es,
  'de-DE': de,
  'ru-RU': ru,
  'fr-FR': fr,
  'ar-SA': ar,
  'tl-PH': tl,
  'tr-TR': tr,
  'zh-CN': zh,
  'hi-IN': hi,
});

// A key missing from a translation falls back to English rather than rendering
// the key itself. A reader seeing "settings.privacy" learns nothing; seeing the
// English word at least tells them what the row does.
i18n.enableFallback = true;
i18n.defaultLocale = DEFAULT_LANGUAGE;
i18n.locale = DEFAULT_LANGUAGE;

type LanguageState = {
  language: LanguageTag;
  /** Read from storage yet? Screens wait on this so none renders English first. */
  ready: boolean;
  hydrate: () => Promise<void>;
  /** Returns true when the change needs an app restart (an RTL flip). */
  setLanguage: (tag: LanguageTag) => Promise<boolean>;
};

/**
 * The direction this launch is actually laid out in.
 *
 * Read ONCE, here, because `I18nManager.isRTL` is a native constant captured
 * when the module loads — calling forceRTL() does not update it for the rest of
 * the session. Comparing against it after a change therefore compares against a
 * value that is already out of date, which is a bug worth spelling out because
 * it is invisible until the second change:
 *
 *   • Launch left-to-right. isRTL is false, and stays false all session.
 *   • Pick Arabic. isRTL(false) !== true, so forceRTL(true) runs. The native
 *     preference now says right-to-left.
 *   • Pick English again. isRTL is STILL false, so a guard of
 *     `isRTL === wantRtl` sees false === false and returns early — forceRTL is
 *     never called, and the pending right-to-left preference survives.
 *   • Restart. The app comes up right-to-left, in English.
 *
 * So the native call below is never gated on it. Only the RESTART question is,
 * and that is what this constant is genuinely the right answer to: "is the
 * direction we want different from the one already on screen?"
 */
const LAUNCHED_RTL = I18nManager.isRTL;

/**
 * Applying a language means two separate things.
 *
 * i18n.locale decides which strings come out, and takes effect on the next
 * render. Writing direction does NOT: React Native fixes left-to-right or
 * right-to-left when the view hierarchy is created, so I18nManager.forceRTL
 * only takes hold on the next launch.
 *
 * Returns whether the app has to be restarted for the direction to match.
 */
function apply(tag: LanguageTag): boolean {
  i18n.locale = tag;
  const wantRtl = !!languageOf(tag).rtl;
  // Always, unconditionally. Both calls are idempotent, and skipping them is
  // what strands a stale preference (see above).
  I18nManager.allowRTL(wantRtl);
  I18nManager.forceRTL(wantRtl);
  // Compared against what this launch was BUILT with, not against a value
  // forceRTL has since invalidated. Picking Arabic and then changing your mind
  // back to English before restarting therefore correctly asks for no restart:
  // the direction on screen was right all along.
  return wantRtl !== LAUNCHED_RTL;
}

export const useLanguage = create<LanguageState>((set) => ({
  language: DEFAULT_LANGUAGE,
  ready: false,
  hydrate: async () => {
    let tag: LanguageTag;
    try {
      const saved = await SecureStore.getItemAsync(LANGUAGE_KEY);
      // A saved choice always wins. Only a device that has never chosen falls
      // back to the phone's own languages — someone who deliberately picked
      // English on a Spanish phone must not be switched back by the system.
      tag = isLanguageTag(saved)
        ? saved
        : pickLanguage(Localization.getLocales().map((l) => l.languageTag));
    } catch {
      tag = DEFAULT_LANGUAGE;
    }
    apply(tag);
    set({ language: tag, ready: true });
  },
  setLanguage: async (tag) => {
    const needsRestart = apply(tag);
    set({ language: tag });
    // Stored after applying, so a storage failure still changes this session
    // rather than leaving the app in the old language AND unsaved.
    await SecureStore.setItemAsync(LANGUAGE_KEY, tag).catch(() => {});
    return needsRestart;
  },
}));

/**
 * Translate a key.
 *
 * Subscribes to the language so every screen using it re-renders on a change —
 * calling i18n.t directly would translate correctly but not repaint, leaving
 * the old language on screen until something else happened to re-render.
 */
export function useT() {
  const language = useLanguage((s) => s.language);
  return (key: string, options?: Record<string, unknown>) =>
    i18n.t(key, { locale: language, ...options });
}

/** For code outside React (alerts raised from services, socket handlers). */
export function t(key: string, options?: Record<string, unknown>): string {
  return i18n.t(key, options);
}

/** Loads the saved language once, at startup. */
export function useLanguageBootstrap() {
  const hydrate = useLanguage((s) => s.hydrate);
  useEffect(() => {
    void hydrate();
  }, [hydrate]);
}

export { LANGUAGES, languageOf, type LanguageTag } from './languages';
