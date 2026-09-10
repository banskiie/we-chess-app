/**
 * The languages We Chess ships in.
 *
 * `tag` is the BCP-47 code the app stores and matches on. `label` is the
 * language's name IN that language — someone looking for their own language
 * scans for a word they recognise, and "German" is no help to a reader who only
 * knows "Deutsch". `english` is alongside it purely so the list is navigable by
 * someone who picked the wrong one by accident and needs to find their way back.
 */
export type LanguageTag =
  | 'en-US'
  | 'es-ES'
  | 'de-DE'
  | 'ru-RU'
  | 'fr-FR'
  | 'ar-SA'
  | 'tl-PH'
  | 'tr-TR'
  | 'zh-CN'
  | 'hi-IN';

export type Language = {
  tag: LanguageTag;
  label: string;
  english: string;
  /** Written right-to-left. Arabic is the only one here, but the flag is what
   *  the layout switch keys on rather than a hardcoded comparison. */
  rtl?: boolean;
};

/**
 * The languages offered in the picker.
 *
 * Arabic is TEMPORARILY WITHHELD. Its translation is complete and still
 * shipped (see locales/ar-SA.ts), and the direction handling is fixed — but
 * right-to-left rebuilds the entire layout, and none of the screens have been
 * checked in that direction yet. Shipping it half-checked is worse than not
 * offering it. Put the entry back once the RTL layout pass is done; nothing
 * else needs changing.
 *
 * Withholding it is also safe for anyone who already picked it: isLanguageTag
 * now rejects the saved value, so the next launch falls back to the device
 * language and applies left-to-right on the way through.
 */
export const LANGUAGES: readonly Language[] = [
  { tag: 'en-US', label: 'English', english: 'English' },
  { tag: 'es-ES', label: 'Español', english: 'Spanish' },
  { tag: 'de-DE', label: 'Deutsch', english: 'German' },
  { tag: 'ru-RU', label: 'Русский', english: 'Russian' },
  { tag: 'fr-FR', label: 'Français', english: 'French' },
  // { tag: 'ar-SA', label: 'العربية', english: 'Arabic', rtl: true },
  { tag: 'tl-PH', label: 'Tagalog', english: 'Tagalog' },
  { tag: 'tr-TR', label: 'Türkçe', english: 'Turkish' },
  { tag: 'zh-CN', label: '中文', english: 'Chinese' },
  { tag: 'hi-IN', label: 'हिन्दी', english: 'Hindi' },
] as const;

export const DEFAULT_LANGUAGE: LanguageTag = 'en-US';

export function isLanguageTag(v: unknown): v is LanguageTag {
  return typeof v === 'string' && LANGUAGES.some((l) => l.tag === v);
}

export function languageOf(tag: LanguageTag): Language {
  return LANGUAGES.find((l) => l.tag === tag) ?? LANGUAGES[0];
}

/**
 * Best available language for a device's preference list.
 *
 * Matches on the LANGUAGE subtag, not the whole tag, so a phone set to
 * "es-MX" or "fr-CA" gets Spanish or French rather than falling back to
 * English over a region we do not ship a variant for. Region-specific wording
 * is not worth failing a match over.
 */
export function pickLanguage(preferred: readonly string[]): LanguageTag {
  for (const p of preferred) {
    const base = p.toLowerCase().split(/[-_]/)[0];
    const hit = LANGUAGES.find((l) => l.tag.toLowerCase().split('-')[0] === base);
    if (hit) return hit.tag;
  }
  return DEFAULT_LANGUAGE;
}
