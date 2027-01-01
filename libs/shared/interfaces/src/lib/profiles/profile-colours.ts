import { THEME_ACCENTS } from '../theme-accent';

/**
 * The colours a profile can pick, and the ones the server hands out in turn
 * to new profiles. The theme accents come first, then five more so that
 * every one of up to `PROFILE_LIMIT` profiles can have its own. The ids name
 * the translation of each colour (`THEMES.ACCENT_<ID>`).
 *
 * Its own subpath, off the profiles barrel: the startup path imports that
 * barrel, and the list is only needed where a colour is picked or handed out.
 */
export const PROFILE_COLOURS = [
    ...THEME_ACCENTS,
    { id: 'red', hex: '#dc2626' },
    { id: 'cyan', hex: '#06b6d4' },
    { id: 'lime', hex: '#84cc16' },
    { id: 'slate', hex: '#64748b' },
    { id: 'brown', hex: '#92400e' },
] as const;
