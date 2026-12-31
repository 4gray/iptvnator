import {
    setTvLanguage,
    tvLanguage,
    tvLanguages,
    TvSelect,
} from '@iptvnator/tv/ui';
import {
    applyTvTheme,
    normalizeTvTheme,
    tvThemes,
    type UserData,
} from '@iptvnator/tv/util';
import { samsungFilePlayer } from '@iptvnator/tv/data-access';
import { useEffect, useState } from 'preact/hooks';
import type { TvModel } from './use-tv';

type Toggle = 'epg' | 'seriesAutoplay' | 'playerUpNextCard';
type Category = 'layout' | 'epg' | 'playback';
type Values = Partial<Pick<UserData, 'layout' | 'theme' | Toggle>>;

const copy: Record<
    Category,
    {
        title: string;
        description: string;
        toggles: { field: Toggle; label: string }[];
    }
> = {
    layout: {
        title: 'Appearance',
        description: 'Choose the colours and how titles appear on Home.',
        toggles: [],
    },
    epg: {
        title: 'Programme guide',
        description: 'Show programme information supplied by your TV provider.',
        toggles: [{ field: 'epg', label: 'Show provider programme guide' }],
    },
    playback: {
        title: 'Playback',
        description:
            'When an episode ends, the next one plays. The Up next card shows it shortly before the end.',
        // Same names, labels and defaults as the desktop and web settings.
        toggles: [
            { field: 'seriesAutoplay', label: 'Autoplay next episode' },
            { field: 'playerUpNextCard', label: '"Up next" card' },
        ],
    },
};

/** The category's switches, read through `value` (no Object.fromEntries on TV). */
function toggleValues(
    category: Category,
    value: (field: Toggle) => boolean
): Values {
    const values: Values = {};
    for (const { field } of copy[category].toggles)
        values[field] = value(field);
    return values;
}

function persistedValues(data: UserData, category: Category): Values {
    if (category === 'layout')
        return { layout: data.layout, theme: data.theme };
    return toggleValues(category, (field) => data[field]);
}

// Each form owns its category's persisted fields. Saving one category must
// never commit another category's draft, including after a phone settings
// update.
export function SettingsPreferences({
    tv,
    category,
}: {
    tv: TvModel;
    category: Category;
}) {
    const persisted = persistedValues(tv.data, category);
    const persistedKey = JSON.stringify(persisted);
    const [values, setValues] = useState<Values>(persisted);
    const [saved, setSaved] = useState(false);
    const [saving, setSaving] = useState(false);
    const [language, setLanguage] = useState(tvLanguage);
    useEffect(() => {
        setValues(persisted);
    }, [persistedKey]);
    // The chosen theme shows at once; leaving without saving restores the
    // saved one.
    const savedTheme = tv.data.theme;
    useEffect(() => {
        if (category !== 'layout') return;
        const style = document.documentElement.style;
        applyTvTheme(normalizeTvTheme(values.theme), style);
        return () => applyTvTheme(savedTheme, style);
    }, [category, values.theme, savedTheme]);
    const change = (next: Values) => {
        setValues((current) => ({ ...current, ...next }));
        setSaved(false);
    };
    const save = (event: SubmitEvent) => {
        event.preventDefault();
        const draft = values;
        const form = event.currentTarget as HTMLFormElement;
        const persist = async () => {
            setSaving(true);
            try {
                await tv.update((data) =>
                    category === 'layout'
                        ? {
                              ...data,
                              layout:
                                  draft.layout === 'shelf' ? 'shelf' : 'cinema',
                              theme: normalizeTvTheme(draft.theme),
                          }
                        : {
                              ...data,
                              ...toggleValues(
                                  category,
                                  (field) => draft[field] === true
                              ),
                          }
                );
                saveSamsungFilePlayer(form);
                setSaved(true);
                tv.setError('');
                // Restarts the app in the new language.
                if (language !== tvLanguage()) setTvLanguage(language);
            } catch {
                tv.setError(
                    'Settings could not be saved.',
                    () => void persist(),
                    'Retry saving settings'
                );
            } finally {
                setSaving(false);
            }
        };
        setSaved(false);
        void persist();
    };
    return (
        <form class="source-form" onSubmit={save}>
            <h2>{copy[category].title}</h2>
            <p class="muted">{copy[category].description}</p>
            {category === 'layout' ? (
                <label>
                    Home composition
                    <TvSelect
                        label="Home composition"
                        focusKey="settings:layout:value"
                        value={String(values.layout)}
                        options={[
                            { value: 'cinema', label: 'Cinema' },
                            { value: 'shelf', label: 'Showcase' },
                        ]}
                        onChange={(next) =>
                            change({
                                layout: next === 'shelf' ? 'shelf' : 'cinema',
                            })
                        }
                    />
                </label>
            ) : (
                copy[category].toggles.map(({ field, label }) => (
                    <label class="check" key={field}>
                        <input
                            type="checkbox"
                            name={field}
                            data-focus={`settings:${field}:value`}
                            checked={values[field] === true}
                            onChange={(event) =>
                                change({ [field]: event.currentTarget.checked })
                            }
                        />
                        {label}
                    </label>
                ))
            )}
            {category === 'layout' ? (
                <label>
                    Theme
                    <TvSelect
                        label="Theme"
                        focusKey="settings:theme:value"
                        value={normalizeTvTheme(values.theme)}
                        options={tvThemes.map(({ id, label }) => ({
                            value: id,
                            label,
                        }))}
                        onChange={(next) =>
                            change({ theme: normalizeTvTheme(next) })
                        }
                    />
                </label>
            ) : null}
            {category === 'layout' ? (
                <label>
                    Language
                    <TvSelect
                        label="Language"
                        focusKey="settings:language:value"
                        value={language}
                        options={tvLanguages}
                        onChange={(next) => {
                            setLanguage(next);
                            setSaved(false);
                        }}
                    />
                </label>
            ) : null}
            <FilePlayerSetting tab={category} changed={() => setSaved(false)} />
            <button
                class="primary"
                disabled={saving}
                data-focus={`settings:${category}:save`}
            >
                {saving ? 'Saving…' : 'Save settings'}
            </button>
            {saved ? <p role="status">Settings saved on this TV.</p> : null}
        </form>
    );
}

const FILE_PLAYER_FIELD = 'samsungFilePlayer';
function saveSamsungFilePlayer(form: HTMLFormElement) {
    const box = form.elements.namedItem(FILE_PLAYER_FIELD);
    if (box instanceof HTMLInputElement) samsungFilePlayer.set(box.checked);
}
/** Samsung TVs only. HTML video there never shows the subtitles inside a file. */
function FilePlayerSetting({
    tab,
    changed,
}: {
    tab: Category;
    changed: () => void;
}) {
    if (tab !== 'playback' || !samsungFilePlayer.available()) return null;
    return (
        <>
            <label class="check">
                <input
                    type="checkbox"
                    name={FILE_PLAYER_FIELD}
                    data-focus={`settings:${FILE_PLAYER_FIELD}:value`}
                    defaultChecked={samsungFilePlayer.enabled()}
                    onChange={changed}
                />
                Samsung player for films and episodes
            </label>
            <p class="muted">
                Shows the subtitles and audio languages stored in MKV and MP4
                files. Turn it off if a title does not play.
            </p>
        </>
    );
}
