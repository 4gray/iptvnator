import { useEffect, useRef, useState } from 'preact/hooks';
import { subtitleEvent, subtitlesOf } from '@iptvnator/tv/data-access';
import { TvDialog } from '@iptvnator/tv/ui';
import { audioLanguage, audioTrackName } from '@iptvnator/tv/util';
import { PlayerButton } from './player-bar';

const LANGUAGE_KEY = 'iptvnator-tv-subtitle-language';

function storedLanguage() {
    try {
        return window.localStorage.getItem(LANGUAGE_KEY);
    } catch {
        return null;
    }
}
function storeLanguage(language: string) {
    try {
        window.localStorage.setItem(LANGUAGE_KEY, language);
    } catch {
        // The choice still applies to this title.
    }
}
/** Files often hold several tracks per language: "Türkçe", "Türkçe 2". */
function trackNames(languages: string[]) {
    const seen: Record<string, number> = {};
    return languages.map((language, index) => {
        const name = audioTrackName(
            { language, label: '', enabled: false },
            index
        );
        seen[name] = (seen[name] ?? 0) + 1;
        return seen[name] > 1 ? `${name} ${seen[name]}` : name;
    });
}
/** Lists the file's own subtitles and turns the last chosen language back on. */
function useSubtitles(element: HTMLVideoElement | null) {
    const [, update] = useState(0);
    const refresh = () => update((count) => count + 1);
    useEffect(() => {
        if (!element) return;
        const loaded = () => {
            const subtitles = subtitlesOf(element);
            const wanted = storedLanguage();
            if (subtitles && wanted && subtitles.active < 0) {
                const position = subtitles.languages.findIndex(
                    (language) => audioLanguage(language) === wanted
                );
                if (position >= 0) subtitles.select(position);
            }
            refresh();
        };
        loaded();
        element.addEventListener('loadeddata', loaded);
        element.addEventListener('emptied', refresh);
        return () => {
            element.removeEventListener('loadeddata', loaded);
            element.removeEventListener('emptied', refresh);
        };
    }, [element]);
    const subtitles = subtitlesOf(element);
    const languages = subtitles?.languages ?? [];
    const active = subtitles?.active ?? -1;
    return {
        names: trackNames(languages),
        active,
        code: active >= 0 ? audioLanguage(languages[active]).toUpperCase() : '',
        select: (position: number) => {
            subtitles?.select(position);
            storeLanguage(
                position >= 0 ? audioLanguage(languages[position]) : ''
            );
            refresh();
        },
    };
}

/** Shown only when the file carries subtitles this TV can read. */
export function SubtitleButton({
    element,
    reveal,
}: {
    element: HTMLVideoElement | null;
    reveal: () => void;
}) {
    const { names, active, code, select } = useSubtitles(element);
    const [open, setOpen] = useState(false);
    if (!names.length) return null;
    const options = ['Off', ...names];
    return (
        <>
            <PlayerButton
                icon="subtitles"
                label={`Subtitles · ${options[active + 1]}`}
                badge={code}
                data-focus="player-subtitles"
                onFocus={reveal}
                onClick={() => setOpen(true)}
            />
            {open ? (
                <TvDialog title="Subtitles" close={() => setOpen(false)}>
                    <div
                        class="tv-picker-options"
                        role="listbox"
                        aria-label="Subtitles"
                    >
                        {options.map((name, index) => (
                            <button
                                key={name}
                                type="button"
                                role="option"
                                aria-selected={index === active + 1}
                                data-dialog-initial={
                                    index === active + 1 || undefined
                                }
                                onClick={() => {
                                    setOpen(false);
                                    select(index - 1);
                                }}
                            >
                                <span>{name}</span>
                            </button>
                        ))}
                    </div>
                </TvDialog>
            ) : null}
        </>
    );
}

/** The current line, above the controls while they are visible. */
export function SubtitleText({
    element,
    raised,
    shown,
}: {
    element: HTMLVideoElement | null;
    raised: boolean;
    shown: boolean;
}) {
    const text = useRef<HTMLSpanElement>(null);
    useEffect(() => {
        if (!element) return;
        // Written directly: the words belong to the film, not to the interface.
        const show = (event: Event) => {
            if (text.current)
                text.current.textContent =
                    (event as CustomEvent<string>).detail ?? '';
        };
        element.addEventListener(subtitleEvent, show);
        return () => element.removeEventListener(subtitleEvent, show);
    }, [element]);
    return (
        <p
            class={`player-subtitles ${raised ? 'raised' : ''}`}
            dir="auto"
            hidden={!shown}
        >
            <span ref={text} />
        </p>
    );
}
