import { useState } from 'preact/hooks';
import { LibrarySettings } from './library-settings';
import { CategorySelectionSettings } from './category-selection-settings';
import { PageHeader } from './page-header';
import { PhoneSetup } from './phone-setup';
import { BackendConnection } from './backend-connection';
import { DirectAccessProbe } from './direct-probe';
import { TmdbSettings } from './tmdb-settings';
import { SettingsPreferences } from './settings-preferences';
import {
    settingsCategories,
    SettingsMemory,
    useSettingsNavigation,
} from './settings-navigation';
import type { TvModel } from './use-tv';
import { About, type TvBuildInfo } from './about';
import { Diagnostics } from './diagnostics';

export function Settings({
    tv,
    memory,
    buildInfo,
    cancelOpening,
}: {
    tv: TvModel;
    memory: SettingsMemory;
    buildInfo: TvBuildInfo;
    cancelOpening: () => void;
}) {
    const navigation = useSettingsNavigation(memory);
    const [phoneRevision, setPhoneRevision] = useState(0);
    return (
        <div
            class="settings-screen"
            ref={navigation.root}
            onFocusCapture={navigation.onFocus}
            onKeyDown={navigation.onKeyDown}
        >
            <PageHeader tv={tv} cancelOpening={cancelOpening}>
                <PhoneSetup
                    tv={tv}
                    purpose="settings"
                    compact
                    onSettingsApplied={() =>
                        setPhoneRevision((value) => value + 1)
                    }
                />
            </PageHeader>
            <div class="settings-workspace">
                <div
                    class="settings-categories"
                    role="tablist"
                    aria-label="Settings categories"
                    aria-orientation="vertical"
                >
                    {settingsCategories.map(([id, title, subtitle]) => (
                        <button
                            key={id}
                            id={`settings-tab-${id}`}
                            role="tab"
                            aria-selected={navigation.category === id}
                            aria-controls={`settings-panel-${id}`}
                            data-focus={`settings:${id}`}
                            onFocus={() => navigation.select(id)}
                            onClick={() => navigation.select(id)}
                        >
                            <span id={`settings-label-${id}`}>{title}</span>
                            <small>{subtitle}</small>
                        </button>
                    ))}
                </div>
                {settingsCategories.map(([id]) => (
                    <div
                        key={id}
                        id={`settings-panel-${id}`}
                        role="tabpanel"
                        aria-labelledby={`settings-label-${id}`}
                        data-settings-panel
                        tabIndex={-1}
                        data-focus={`settings-panel:${id}`}
                        hidden={navigation.category !== id}
                        onScroll={(event) => {
                            memory.scroll[id] = event.currentTarget.scrollTop;
                        }}
                    >
                        {id === 'connection' ? (
                            <>
                                <BackendConnection
                                    tv={tv}
                                    label="Backend URL"
                                />
                                <DirectAccessProbe tv={tv} />
                            </>
                        ) : id === 'library' ? (
                            <LibrarySettings tv={tv} />
                        ) : id === 'categories' ? (
                            navigation.category === id ? (
                                <CategorySelectionSettings
                                    selection={tv.categorySelection}
                                    client={tv.guideClient}
                                    m3u={
                                        tv.data.sources.find(
                                            (s) => s.id === tv.data.activeId
                                        )?.provider === 'm3u'
                                    }
                                />
                            ) : null
                        ) : id === 'appearance' ? (
                            <SettingsPreferences
                                key={`layout:${phoneRevision}`}
                                tv={tv}
                                category="layout"
                            />
                        ) : id === 'epg' ? (
                            <SettingsPreferences
                                key={`epg:${phoneRevision}`}
                                tv={tv}
                                category="epg"
                            />
                        ) : id === 'playback' ? (
                            <SettingsPreferences
                                key={`playback:${phoneRevision}`}
                                tv={tv}
                                category="playback"
                            />
                        ) : id === 'metadata' ? (
                            <TmdbSettings
                                key={`tmdb:${phoneRevision}`}
                                tv={tv}
                            />
                        ) : id === 'about' ? (
                            <About build={buildInfo} />
                        ) : id === 'diagnostics' ? (
                            navigation.category === id ? (
                                <Diagnostics tv={tv} />
                            ) : null
                        ) : (
                            <>
                                <h2>Your remote</h2>
                                <p class="muted">
                                    Arrows move focus. OK selects. Back returns
                                    to categories, then to your last title.
                                </p>
                                <p class="muted">
                                    Right or OK opens a category. Left returns
                                    to categories. Text fields keep Left / Right
                                    for the caret; Up / Down leaves the field.
                                    Select lists keep Up / Down for choices.
                                </p>
                                <p class="muted">
                                    Live: first OK starts preview; OK again
                                    opens fullscreen. Playback: Play / Pause,
                                    Rewind and Fast Forward are supported.
                                </p>
                                <p class="muted">
                                    Favorites can stay on this TV or sync with
                                    the server library. Viewing progress stays
                                    on this TV. Native media compatibility must
                                    be checked on your device.
                                </p>
                            </>
                        )}
                    </div>
                ))}
            </div>
        </div>
    );
}
