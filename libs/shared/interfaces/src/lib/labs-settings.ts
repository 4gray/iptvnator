/**
 * Settings → Labs: experimental features, all off by default. A lab is
 * switched on and off immediately (it is not part of the staged settings
 * form), and a lab with options gets its own settings page while it is on.
 *
 * `LAB_DEFINITIONS` is the registry: the Labs page, the settings navigation
 * and search, the workspace rail, the route guard and the stored-settings
 * normalization all read it. Adding a lab: docs/architecture/labs.md.
 */

/** How many links the Explore map draws around its centre. */
export type ExploreMaxLinks = 8 | 12 | 16;

export const EXPLORE_MAX_LINKS_OPTIONS: readonly ExploreMaxLinks[] = [
    8, 12, 16,
];

export interface ExploreLabOptions {
    maxLinks: ExploreMaxLinks;
    /** Hide titles none of the user's sources has (people always stay). */
    availableOnly: boolean;
}

interface LiveBackupStreamLabOptions {
    /** Look for a working copy by itself when the live stream fails. */
    autoSwitch: boolean;
}

/**
 * The stored shape: `<id>: boolean` per lab plus `<id>Options` for a lab
 * with options. Flat on purpose, so settings written before the registry
 * keep their meaning.
 */
export interface LabsSettings {
    /** Explore: a map of how titles, people and sources connect. */
    explore: boolean;
    exploreOptions: ExploreLabOptions;
    /** Sports: matches found in the imported XMLTV guide. */
    sports: boolean;
    /** For you: what to watch next, built from the watch history. */
    forYou: boolean;
    /** Library: movies and series of every Xtream source as one catalog. */
    library: boolean;
    /** Stalker catalog copy: movies and series of a portal kept on disk. */
    stalkerCatalog: boolean;
    /** Xtream catch-up in the browser and self-hosted web version. */
    webCatchUp: boolean;
    /** Channel frames: covers kept from live channels while watched. */
    channelFrames: boolean;
    /** Backup stream: a live channel's copies in the other sources. */
    liveBackupStream: boolean;
    liveBackupStreamOptions: LiveBackupStreamLabOptions;
    /** Sound converted on the server for streams the browser plays silent. */
    serverAudio: boolean;
}

/** Ids of the labs: the boolean keys of the stored shape. */
export type LabId = {
    [K in keyof LabsSettings]: LabsSettings[K] extends boolean ? K : never;
}[keyof LabsSettings];

/** `required`: the lab does nothing without it. `recommended`: it does more. */
type LabRequirementLevel = 'required' | 'recommended';

/**
 * One thing a lab needs. The live status is looked up by `check` in the
 * app's requirement checks (`apps/web/src/app/settings/lab-requirements.ts`).
 */
export interface LabRequirementDefinition {
    readonly check: string;
    readonly level: LabRequirementLevel;
    readonly labelKey: string;
    readonly hintKey: string;
    /** Route that fixes it, e.g. `/workspace/settings/tmdb`. */
    readonly link?: string;
}

export interface LabDefinition<Options = unknown> {
    readonly id: LabId;
    /** Material icon ligature. */
    readonly icon: string;
    readonly titleKey: string;
    readonly descriptionKey: string;
    /** Where the lab lives; guarded and linked from the rail while on. */
    readonly route?: string;
    readonly openLabelKey?: string;
    readonly railLabelKey?: string;
    /** Settings section id of its options page (`/workspace/settings/<id>`). */
    readonly optionsSection?: string;
    readonly optionsNavLabelKey?: string;
    readonly requirements: readonly LabRequirementDefinition[];
    /** Extra words the settings search finds the lab by (English). */
    readonly searchKeywords?: readonly string[];
    readonly defaultOptions?: Options;
    /** Stored options → valid options; unknown values fall back. */
    readonly normalizeOptions?: (value: unknown) => Options;
    /**
     * `web`: the lab exists only in the browser and self-hosted web version,
     * because the desktop app has the feature built in. The Labs page and
     * the settings search leave it out on the desktop.
     */
    readonly runtime?: 'web';
}

const DEFAULT_EXPLORE_LAB_OPTIONS: ExploreLabOptions = {
    maxLinks: 12,
    availableOnly: false,
};

function normalizeExploreLabOptions(value: unknown): ExploreLabOptions {
    const options = isRecord(value) ? value : {};
    const maxLinks = options['maxLinks'];
    return {
        maxLinks: EXPLORE_MAX_LINKS_OPTIONS.includes(
            maxLinks as ExploreMaxLinks
        )
            ? (maxLinks as ExploreMaxLinks)
            : DEFAULT_EXPLORE_LAB_OPTIONS.maxLinks,
        availableOnly: options['availableOnly'] === true,
    };
}

const REQUIREMENTS = 'SETTINGS.LABS.REQUIREMENTS';

export const EXPLORE_LAB: LabDefinition<ExploreLabOptions> = {
    id: 'explore',
    icon: 'hub',
    titleKey: 'SETTINGS.LABS.EXPLORE',
    descriptionKey: 'SETTINGS.LABS.EXPLORE_DESCRIPTION',
    route: '/workspace/explore',
    openLabelKey: 'SETTINGS.LABS.OPEN_EXPLORE',
    railLabelKey: 'WORKSPACE.SHELL.RAIL_EXPLORE',
    optionsSection: 'explore',
    optionsNavLabelKey: 'SETTINGS.NAV_EXPLORE',
    requirements: [
        {
            check: 'tmdb',
            level: 'required',
            labelKey: `${REQUIREMENTS}.TMDB`,
            hintKey: `${REQUIREMENTS}.TMDB_HINT`,
            link: '/workspace/settings/tmdb',
        },
        {
            check: 'network',
            level: 'required',
            labelKey: `${REQUIREMENTS}.NETWORK`,
            hintKey: `${REQUIREMENTS}.NETWORK_HINT`,
        },
        {
            check: 'library',
            level: 'recommended',
            labelKey: `${REQUIREMENTS}.LIBRARY`,
            hintKey: `${REQUIREMENTS}.LIBRARY_HINT`,
            link: '/workspace/sources',
        },
        {
            check: 'epg',
            level: 'recommended',
            labelKey: `${REQUIREMENTS}.EPG`,
            hintKey: `${REQUIREMENTS}.EPG_HINT`,
            link: '/workspace/settings/epg',
        },
        {
            check: 'history',
            level: 'recommended',
            labelKey: `${REQUIREMENTS}.HISTORY`,
            hintKey: `${REQUIREMENTS}.HISTORY_HINT`,
        },
    ],
    searchKeywords: ['graph', 'connections', 'map', 'people', 'filmography'],
    defaultOptions: DEFAULT_EXPLORE_LAB_OPTIONS,
    normalizeOptions: normalizeExploreLabOptions,
};

/**
 * Sports reads only what is already on disk: the imported XMLTV guide and
 * the saved M3U and Xtream channel lists. No network, no key.
 */
export const SPORTS_LAB: LabDefinition = {
    id: 'sports',
    icon: 'scoreboard',
    titleKey: 'SETTINGS.LABS.SPORTS',
    descriptionKey: 'SETTINGS.LABS.SPORTS_DESCRIPTION',
    route: '/workspace/sports',
    openLabelKey: 'SETTINGS.LABS.OPEN_SPORTS',
    railLabelKey: 'WORKSPACE.SHELL.RAIL_SPORTS',
    requirements: [
        {
            check: 'sports-runtime',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SPORTS_RUNTIME`,
            hintKey: `${REQUIREMENTS}.SPORTS_RUNTIME_HINT`,
        },
        {
            check: 'sports-guide',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SPORTS_GUIDE`,
            hintKey: `${REQUIREMENTS}.SPORTS_GUIDE_HINT`,
            link: '/workspace/settings/epg',
        },
        {
            check: 'sports-channels',
            level: 'recommended',
            labelKey: `${REQUIREMENTS}.SPORTS_CHANNELS`,
            hintKey: `${REQUIREMENTS}.SPORTS_CHANNELS_HINT`,
            link: '/workspace/sources',
        },
    ],
    searchKeywords: [
        'sport',
        'match',
        'football',
        'live',
        'replay',
        'schedule',
        'fixtures',
    ],
};

/**
 * For you: the dashboard's "Because you watched" rail as a page. It shows
 * the watched titles the recommendations start from, lets the viewer switch
 * one off and hide a card (docs/architecture/labs.md, "The For you lab").
 */
const FOR_YOU_LAB: LabDefinition = {
    id: 'forYou',
    icon: 'recommend',
    titleKey: 'SETTINGS.LABS.FOR_YOU',
    descriptionKey: 'SETTINGS.LABS.FOR_YOU_DESCRIPTION',
    route: '/workspace/for-you',
    openLabelKey: 'SETTINGS.LABS.OPEN_FOR_YOU',
    // The rail names the page as the Labs page does.
    railLabelKey: 'SETTINGS.LABS.FOR_YOU',
    requirements: [
        {
            check: 'for-you-runtime',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SPORTS_RUNTIME`,
            hintKey: `${REQUIREMENTS}.FOR_YOU_RUNTIME_HINT`,
        },
        {
            check: 'tmdb',
            level: 'required',
            labelKey: `${REQUIREMENTS}.TMDB`,
            hintKey: `${REQUIREMENTS}.FOR_YOU_TMDB_HINT`,
            link: '/workspace/settings/tmdb',
        },
        {
            check: 'history',
            level: 'recommended',
            labelKey: `${REQUIREMENTS}.HISTORY`,
            hintKey: `${REQUIREMENTS}.FOR_YOU_HISTORY_HINT`,
        },
    ],
    searchKeywords: [
        'recommendations',
        'recommended',
        'suggestions',
        'watch next',
        'taste',
    ],
};

/**
 * Library: the movies and series of every saved Xtream source, and of
 * Stalker sources with a local catalog copy, as one catalog, one card per title, with language, genre, year and quality
 * filters. Turning it on builds a derived index in the desktop database
 * (docs/architecture/labs.md, "The Library lab").
 */
const LIBRARY_LAB: LabDefinition = {
    id: 'library',
    icon: 'video_library',
    titleKey: 'SETTINGS.LABS.LIBRARY',
    descriptionKey: 'SETTINGS.LABS.LIBRARY_DESCRIPTION',
    route: '/workspace/library',
    openLabelKey: 'SETTINGS.LABS.OPEN_LIBRARY',
    railLabelKey: 'SETTINGS.LABS.LIBRARY',
    requirements: [
        {
            check: 'library-runtime',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SPORTS_RUNTIME`,
            hintKey: `${REQUIREMENTS}.LIBRARY_RUNTIME_HINT`,
        },
        {
            check: 'library-source',
            level: 'required',
            labelKey: `${REQUIREMENTS}.LIBRARY_SOURCE`,
            hintKey: `${REQUIREMENTS}.LIBRARY_SOURCE_HINT`,
            link: '/workspace/sources',
        },
    ],
    searchKeywords: [
        'library',
        'all sources',
        'all playlists',
        'catalog',
        'language',
        'duplicates',
        'movies',
        'series',
    ],
};

/**
 * Local copy of Stalker catalogs: a sync button on Stalker sources saves a
 * portal's movies and series in the desktop database, and search, similar
 * titles and the stream picker read it
 * (docs/architecture/stalker-portal.md, "Local Catalog Copy").
 */
const STALKER_CATALOG_LAB: LabDefinition = {
    id: 'stalkerCatalog',
    icon: 'cloud_sync',
    titleKey: 'SETTINGS.LABS.STALKER_CATALOG',
    descriptionKey: 'SETTINGS.LABS.STALKER_CATALOG_DESCRIPTION',
    requirements: [
        {
            check: 'stalker-catalog-runtime',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SPORTS_RUNTIME`,
            hintKey: `${REQUIREMENTS}.STALKER_CATALOG_RUNTIME_HINT`,
        },
        {
            check: 'stalker-source',
            level: 'required',
            labelKey: `${REQUIREMENTS}.STALKER_SOURCE`,
            hintKey: `${REQUIREMENTS}.STALKER_SOURCE_HINT`,
            link: '/workspace/sources',
        },
    ],
    searchKeywords: [
        'stalker',
        'portal',
        'local',
        'copy',
        'sync',
        'catalog',
        'offline',
    ],
};

/**
 * Xtream catch-up in the web version: archive playback, copy and download
 * from the guide (`ProviderCatchUpService`). Provider archive URLs do not
 * play in every web player, so the browser keeps it behind a lab; the
 * desktop app always offers catch-up.
 */
const WEB_CATCHUP_LAB: LabDefinition = {
    id: 'webCatchUp',
    icon: 'history',
    titleKey: 'SETTINGS.WEB_XTREAM_CATCHUP_TITLE',
    descriptionKey: 'SETTINGS.WEB_XTREAM_CATCHUP_HINT',
    requirements: [],
    searchKeywords: ['catch-up', 'catchup', 'archive', 'timeshift', 'xtream'],
    runtime: 'web',
};

/**
 * Covers from watched channels: once a day the player keeps one good frame
 * of a live channel being watched (local only, never synced) and the
 * Dashboard shows it instead of the bare logo.
 */
const CHANNEL_FRAMES_LAB: LabDefinition = {
    id: 'channelFrames',
    icon: 'wallpaper',
    titleKey: 'SETTINGS.CHANNEL_FRAME_COVERS',
    descriptionKey: 'SETTINGS.CHANNEL_FRAME_COVERS_DESCRIPTION',
    requirements: [],
    searchKeywords: ['frame', 'cover', 'screenshot', 'dashboard', 'live'],
};

/**
 * Backup stream: the live player lists the other Xtream sources that carry
 * the playing channel and can continue from one of them. Copies are found
 * in the local catalog, so the desktop app only.
 */
const DEFAULT_LIVE_BACKUP_STREAM_OPTIONS: LiveBackupStreamLabOptions = {
    autoSwitch: true,
};

function normalizeLiveBackupStreamOptions(
    value: unknown
): LiveBackupStreamLabOptions {
    const options = isRecord(value) ? value : {};
    return { autoSwitch: options['autoSwitch'] !== false };
}

const LIVE_BACKUP_STREAM_LAB: LabDefinition<LiveBackupStreamLabOptions> = {
    id: 'liveBackupStream',
    icon: 'swap_horiz',
    titleKey: 'SETTINGS.LABS.LIVE_BACKUP_STREAM',
    descriptionKey: 'SETTINGS.LABS.LIVE_BACKUP_STREAM_DESCRIPTION',
    requirements: [
        {
            check: 'live-backup-runtime',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SPORTS_RUNTIME`,
            hintKey: `${REQUIREMENTS}.LIVE_BACKUP_RUNTIME_HINT`,
        },
    ],
    searchKeywords: ['backup', 'failover', 'source', 'copy', 'live', 'stream'],
    defaultOptions: DEFAULT_LIVE_BACKUP_STREAM_OPTIONS,
    normalizeOptions: normalizeLiveBackupStreamOptions,
};

/**
 * Sound converted on the server: a live stream whose sound the browser cannot
 * decode (AC-3, E-AC-3, DTS) is replayed through the server's FFmpeg relay,
 * which copies the picture and turns the sound into AAC. The desktop app has
 * Embedded MPV for this, so the lab exists in the web version only.
 */
const SERVER_AUDIO_LAB: LabDefinition = {
    id: 'serverAudio',
    icon: 'volume_up',
    titleKey: 'SETTINGS.LABS.SERVER_AUDIO',
    descriptionKey: 'SETTINGS.LABS.SERVER_AUDIO_DESCRIPTION',
    requirements: [
        {
            check: 'server-audio',
            level: 'required',
            labelKey: `${REQUIREMENTS}.SERVER_AUDIO`,
            hintKey: `${REQUIREMENTS}.SERVER_AUDIO_HINT`,
        },
    ],
    searchKeywords: [
        'audio',
        'sound',
        'dolby',
        'ac3',
        'dts',
        'ffmpeg',
        'transcode',
    ],
    runtime: 'web',
};

/** Every lab, in the order the Labs page lists them. */
export const LAB_DEFINITIONS: readonly LabDefinition[] = [
    EXPLORE_LAB,
    SPORTS_LAB,
    FOR_YOU_LAB,
    LIBRARY_LAB,
    STALKER_CATALOG_LAB,
    WEB_CATCHUP_LAB,
    CHANNEL_FRAMES_LAB,
    LIVE_BACKUP_STREAM_LAB,
    SERVER_AUDIO_LAB,
];

/** The labs this runtime offers: web-only labs are left out on the desktop. */
export function labsForRuntime(
    webVersion: boolean,
    definitions: readonly LabDefinition[] = LAB_DEFINITIONS
): readonly LabDefinition[] {
    return definitions.filter((lab) => lab.runtime !== 'web' || webVersion);
}

export function findLabDefinition(id: string): LabDefinition | undefined {
    return LAB_DEFINITIONS.find((lab) => lab.id === id);
}

/** The stored key of a lab's options: `explore` → `exploreOptions`. */
export function labOptionsKey(id: LabId): `${LabId}Options` {
    return `${id}Options`;
}

/** The settings search/navigation capability of an enabled lab. */
export function labCapability(id: LabId): `lab-${LabId}` {
    return `lab-${id}`;
}

/** `lab-<id>` → whether that lab is on, for every registered lab. */
export function labCapabilities(
    labs: unknown,
    definitions: readonly LabDefinition[] = LAB_DEFINITIONS
): Record<`lab-${LabId}`, boolean> {
    const capabilities: Record<string, boolean> = {};
    for (const lab of definitions)
        capabilities[labCapability(lab.id)] = isLabEnabled(labs, lab.id);
    return capabilities as Record<`lab-${LabId}`, boolean>;
}

/** Whether a lab is on; anything but a stored `true` is off. */
export function isLabEnabled(labs: unknown, id: LabId): boolean {
    return isRecord(labs) && labs[id] === true;
}

/** Anything not explicitly on stays off; unknown option values fall back. */
export function normalizeLabsSettings(
    value: unknown,
    definitions: readonly LabDefinition[] = LAB_DEFINITIONS
): LabsSettings {
    const input = isRecord(value) ? value : {};
    const labs: Record<string, unknown> = {};
    for (const lab of definitions) {
        labs[lab.id] = input[lab.id] === true;
        if (lab.normalizeOptions) {
            labs[labOptionsKey(lab.id)] = lab.normalizeOptions(
                input[labOptionsKey(lab.id)]
            );
        }
    }
    return labs as unknown as LabsSettings;
}

/**
 * Stored settings from before a switch became a lab: whoever had it on keeps
 * it on, until the lab itself has been written either way.
 */
const LEGACY_LAB_SWITCHES = [
    // "Local copy of Stalker catalogs", in the general settings until 0.27.
    { legacy: 'stalkerLocalCatalog', lab: 'stalkerCatalog' },
    // "Catch-up in the web version", in the EPG settings until 0.27.
    { legacy: 'webXtreamCatchUp', lab: 'webCatchUp' },
] as const satisfies readonly { legacy: string; lab: LabId }[];

export function labsWithLegacySwitches(stored: {
    labs?: unknown;
    stalkerLocalCatalog?: unknown;
    webXtreamCatchUp?: unknown;
}): unknown {
    let labs = stored.labs;
    for (const { legacy, lab } of LEGACY_LAB_SWITCHES) {
        const current = isRecord(labs) ? labs : {};
        if (stored[legacy] === true && current[lab] === undefined) {
            labs = { ...current, [lab]: true };
        }
    }
    return labs;
}

export const DEFAULT_LABS_SETTINGS: LabsSettings =
    normalizeLabsSettings(undefined);

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}
