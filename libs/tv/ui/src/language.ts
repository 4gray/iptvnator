import { tvStorageKey } from '@iptvnator/tv/util';
import { Fragment, options, type VNode } from 'preact';
import de from './languages/de.json';
import fr from './languages/fr.json';
import es from './languages/es.json';
import pt from './languages/pt.json';
import ru from './languages/ru.json';
import tr from './languages/tr.json';

const has = Object.prototype.hasOwnProperty;
const KEY = tvStorageKey('iptvnator-tv-language');
const texts: Record<
    string,
    { words: Record<string, string>; patterns: string[][] }
> = { de, fr, es, pt, ru, tr };
export type TvLanguage = string;
export const tvLanguages = [
    { value: 'en', label: 'English' },
    { value: 'de', label: 'Deutsch' },
    { value: 'fr', label: 'Français' },
    { value: 'es', label: 'Español' },
    { value: 'pt', label: 'Português' },
    { value: 'ru', label: 'Русский' },
    { value: 'tr', label: 'Türkçe' },
];

/** The saved choice, otherwise the TV's own language. */
export function tvLanguage(): TvLanguage {
    let saved: string | null = null;
    try {
        saved = window.localStorage.getItem(KEY);
    } catch {
        // Fall back to the TV language.
    }
    const known = (code: string | null) =>
        !!code && (code === 'en' || has.call(texts, code));
    if (known(saved)) return saved!;
    const system = (navigator.language || '').slice(0, 2).toLowerCase();
    return known(system) ? system : 'en';
}
export function setTvLanguage(language: TvLanguage) {
    window.localStorage.setItem(KEY, language);
    window.location.reload();
}

let words: Record<string, string> = {};
let patterns: [RegExp, string][] = [];
const cache = new Map<string, string>();
/** Invisible mark in front of a name; it never reaches the screen. */
const NAME = '\u2060';
/** Keeps the name of a film, channel, source or person out of translation. */
export function asName<T extends string | undefined>(name: T): T {
    return (
        name && patterns.length
            ? NAME + name.split(' · ').join(` · ${NAME}`)
            : name
    ) as T;
}
function find(text: string): string {
    if (text[0] === NAME) return text;
    if (has.call(words, text)) return words[text];
    for (const [pattern, build] of patterns) {
        const match = pattern.exec(text);
        if (match)
            return build.replace(/\{(t?)(\d)\}/g, (_, again, group) =>
                again ? find(match[+group] || '') : match[+group] || ''
            );
    }
    // "41 min watched · 20 min left" is several phrases in one string.
    return text.indexOf(' · ') > 0
        ? text.split(' · ').map(find).join(' · ')
        : text;
}
/** For code that compares texts with what is on screen. */
export function translate(text: string): string {
    const known = cache.get(text);
    if (known !== undefined) return known;
    if (has.call(words, text)) return words[text];
    const core = text.replace(/\s+/g, ' ').trim();
    const found = core && find(core);
    const shown =
        found === core
            ? text
            : (/^\s/.test(text) ? ' ' : '') +
              found +
              (/\s$/.test(text) ? ' ' : '');
    const result = shown.split(NAME).join('');
    if (cache.size > 3000) cache.clear();
    cache.set(text, result);
    return result;
}
const attributes = [
    'aria-label',
    'aria-valuetext',
    'data-tip',
    'placeholder',
    'title',
    'alt',
];
/** Translates texts as elements are created; unknown texts stay as they are. */
export function startTvLanguage() {
    const language = tvLanguage();
    if (language === 'en') return;
    words = texts[language].words;
    patterns = texts[language].patterns.map(([source, build]) => [
        new RegExp(source),
        build,
    ]);
    document.documentElement.lang = language;
    const previous = options.vnode;
    options.vnode = (vnode: VNode) => {
        if (typeof vnode.type === 'string' || vnode.type === Fragment) {
            const props = vnode.props as Record<string, unknown>;
            for (const name of attributes)
                if (typeof props[name] === 'string')
                    props[name] = translate(props[name] as string);
            const children = props['children'];
            if (typeof children === 'string')
                props['children'] = translate(children);
            else if (Array.isArray(children))
                props['children'] = children.map((child) =>
                    typeof child === 'string' ? translate(child) : child
                );
        }
        previous?.(vnode);
    };
}
