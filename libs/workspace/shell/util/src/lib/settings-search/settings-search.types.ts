import type { LabId } from '@iptvnator/shared/interfaces';

/**
 * Runtime capabilities a settings row can depend on. The settings search
 * index must hide rows the settings page itself never renders on this
 * runtime, otherwise search would "find" settings the user cannot reach.
 */
export type SettingsSearchRequirement =
    | 'desktop'
    /** XMLTV sources: import and data management (desktop today). */
    | 'epg'
    /** Any guide, XMLTV or a portal's own: the EPG page's display rows. */
    | 'epg-display'
    | 'remote-control'
    | 'android-settings'
    | 'startup-window-mode'
    | 'custom-window-controls'
    | 'portal-connectivity-guard'
    | 'couch-mode'
    | 'managed-external-players'
    | 'external-player-paths'
    | 'vod-multi-source'
    /** Probed lazily; false until `ensureEmbeddedMpvSupportLoaded` resolves. */
    | 'embedded-mpv'
    | 'embedded-mpv-frame-copy'
    /** The PWA runs against self-hosted server storage. */
    | 'server-storage'
    /** Household profiles: a connected server supports them, whether they are off or on. */
    | 'profiles'
    /** The desktop measures and cleans its own disk usage. */
    | 'storage-usage'
    /** The browser PWA or self-hosted web version, not the desktop app. */
    | 'web-version'
    /** Household profiles are turned on. */
    | 'profiles-on'
    /** A Settings → Labs experiment is on: its options page exists. */
    | `lab-${LabId}`;

export type SettingsSearchCapabilities = Readonly<
    Record<SettingsSearchRequirement, boolean>
>;

/** Settings navigation groups; About has none and sits in the footer. */
export type SettingsNavGroup = 'app' | 'library' | 'devices' | 'labs' | 'data';

/** One routed settings section page (`/workspace/settings/:id`). */
export interface SettingsSectionDefinition {
    readonly id: string;
    /** Short label used by the section navigation. */
    readonly navLabelKey: string;
    readonly icon: string;
    readonly requires?: readonly SettingsSearchRequirement[];
    /** Navigation group; omitted for sections pinned to the footer. */
    readonly group?: SettingsNavGroup;
}

/**
 * One searchable settings row. `id` is also the row's `data-setting-id`
 * anchor on the settings page, which is how a search result scrolls to and
 * highlights the row.
 */
export interface SettingsSearchEntry {
    readonly id: string;
    readonly section: string;
    readonly labelKey: string;
    readonly descriptionKey?: string;
    /**
     * Untranslated synonyms. They are matched in addition to the translated
     * label and description, so English terms ("dark", "mpv", "subtitles")
     * keep working under every UI language.
     */
    readonly keywords?: readonly string[];
    readonly requires?: readonly SettingsSearchRequirement[];
    /**
     * Row to reveal when this one is not rendered for the current form
     * state, e.g. the VLC path row while another player is selected: the
     * user lands on the control that makes the searched row appear.
     */
    readonly fallbackId?: string;
}

/** A matched entry with its translated texts, ready to render. */
export interface SettingsSearchResult {
    readonly entry: SettingsSearchEntry;
    readonly section: SettingsSectionDefinition;
    readonly label: string;
    readonly description: string;
    readonly sectionLabel: string;
    readonly score: number;
}

/** Pending "scroll to and highlight this row" request for the settings page. */
export interface SettingsRevealRequest {
    readonly id: string;
    readonly section: string;
    readonly fallbackId?: string;
    /** Distinguishes repeated requests for the same row. */
    readonly nonce: number;
}
