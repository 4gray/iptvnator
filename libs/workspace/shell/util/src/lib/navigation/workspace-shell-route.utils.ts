import type {
    PortalProvider,
    PortalRailSection,
} from '@iptvnator/portal/shared/util';

import { isLibraryOrigin } from '@iptvnator/shared/interfaces';

export type WorkspaceShellPageKind =
    | 'dashboard'
    | 'downloads'
    | 'global-favorites'
    | 'global-recent'
    | 'global-search'
    | 'library'
    | 'portal'
    | 'settings'
    | 'sources'
    | 'sports'
    | 'unknown';

export type WorkspaceShellContextPanel =
    | 'none'
    | 'sources'
    | 'settings'
    | 'category'
    | 'collection'
    | 'favorite-folders';

export interface WorkspacePortalContext {
    provider: PortalProvider;
    playlistId: string;
}

export type WorkspaceShellSearchMode =
    'none' | 'local-filter' | 'remote-search' | 'advanced-only';

export interface WorkspaceShellRoute {
    kind: WorkspaceShellPageKind;
    context: WorkspacePortalContext | null;
    section: PortalRailSection | null;
    isPortalFavoritesAllScope: boolean;
    searchMode: WorkspaceShellSearchMode;
    usesQuerySearch: boolean;
    contextPanel: WorkspaceShellContextPanel;
    /** A movie or series opened from the Library page. */
    isLibraryDetail?: boolean;
}

const PORTAL_PROVIDERS: readonly PortalProvider[] = [
    'xtreams',
    'stalker',
    'playlists',
];

const PORTAL_SECTIONS: readonly PortalRailSection[] = [
    'all',
    'downloads',
    'favorites',
    'groups',
    'itv',
    'library',
    'live',
    'recent',
    'recently-added',
    'radio',
    'search',
    'series',
    'vod',
];

const XTREAM_ROUTE_QUERY_SEARCH_SECTIONS = new Set<PortalRailSection>([
    'favorites',
    'downloads',
    'recent',
    'recently-added',
]);

const STALKER_ROUTE_QUERY_SEARCH_SECTIONS = new Set<PortalRailSection>([
    'favorites',
    'recent',
]);

const XTREAM_CATEGORY_CONTEXT_SECTIONS = new Set<PortalRailSection>([
    'vod',
    'series',
    'live',
]);

const STALKER_CATEGORY_CONTEXT_SECTIONS = new Set<PortalRailSection>([
    'vod',
    'series',
    'itv',
    'radio',
]);

/** `/workspace/<page>` pages that are not a portal. */
const PAGE_KINDS: ReadonlyMap<string, WorkspaceShellPageKind> = new Map([
    ['dashboard', 'dashboard'],
    ['sources', 'sources'],
    ['settings', 'settings'],
    ['global-favorites', 'global-favorites'],
    ['global-recent', 'global-recent'],
    ['search', 'global-search'],
    ['downloads', 'downloads'],
    ['sports', 'sports'],
    ['library', 'library'],
]);

function normalizePath(url: string): {
    segments: string[];
    queryParams: URLSearchParams;
} {
    const [urlWithoutFragment] = url.split('#');
    const [path, query = ''] = urlWithoutFragment.split('?');
    return {
        segments: path.split('/').filter(Boolean),
        queryParams: new URLSearchParams(query),
    };
}

function asPortalProvider(value?: string): PortalProvider | null {
    if (!value) {
        return null;
    }

    return PORTAL_PROVIDERS.includes(value as PortalProvider)
        ? (value as PortalProvider)
        : null;
}

function asPortalRailSection(value?: string): PortalRailSection | null {
    if (!value) {
        return null;
    }

    return PORTAL_SECTIONS.includes(value as PortalRailSection)
        ? (value as PortalRailSection)
        : null;
}

export function usesWorkspaceRouteQuerySearch(
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): boolean {
    return resolvePortalSearchMode(context, section) !== 'none';
}

function resolvePortalSearchMode(
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): Exclude<WorkspaceShellSearchMode, 'advanced-only'> {
    if (!context || !section) {
        return 'none';
    }

    if (context.provider === 'playlists') {
        return section === 'all' ||
            section === 'groups' ||
            section === 'favorites' ||
            section === 'recent'
            ? 'local-filter'
            : 'none';
    }

    if (context.provider === 'xtreams') {
        if (section === 'search') {
            return 'remote-search';
        }

        return section === 'vod' ||
            section === 'series' ||
            section === 'live' ||
            XTREAM_ROUTE_QUERY_SEARCH_SECTIONS.has(section)
            ? 'local-filter'
            : 'none';
    }

    if (context.provider === 'stalker') {
        if (
            section === 'vod' ||
            section === 'series' ||
            section === 'itv' ||
            section === 'radio' ||
            section === 'search'
        ) {
            return 'remote-search';
        }

        return STALKER_ROUTE_QUERY_SEARCH_SECTIONS.has(section) ||
            section === 'downloads'
            ? 'local-filter'
            : 'none';
    }

    return 'none';
}

function resolveRouteSearchMode(
    kind: WorkspaceShellPageKind,
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): WorkspaceShellSearchMode {
    if (kind === 'dashboard') {
        return 'advanced-only';
    }

    if (
        kind === 'sources' ||
        kind === 'settings' ||
        kind === 'downloads' ||
        kind === 'sports' ||
        kind === 'library' ||
        kind === 'global-favorites' ||
        kind === 'global-recent'
    ) {
        return 'local-filter';
    }

    if (kind === 'global-search') {
        return 'remote-search';
    }

    if (kind === 'portal') {
        return resolvePortalSearchMode(context, section);
    }

    return 'none';
}

function resolveContextPanel(
    kind: WorkspaceShellPageKind,
    context: WorkspacePortalContext | null,
    section: PortalRailSection | null
): WorkspaceShellContextPanel {
    if (kind === 'sources') {
        return 'sources';
    }

    if (kind === 'settings') {
        return 'settings';
    }

    if (!context || !section) {
        return 'none';
    }

    if (
        (context.provider === 'xtreams' &&
            XTREAM_CATEGORY_CONTEXT_SECTIONS.has(section)) ||
        (context.provider === 'stalker' &&
            STALKER_CATEGORY_CONTEXT_SECTIONS.has(section))
    ) {
        return 'category';
    }

    if (
        (context.provider === 'xtreams' || context.provider === 'stalker') &&
        section === 'downloads'
    ) {
        return 'collection';
    }

    return 'none';
}

/**
 * Focused pages hide the context panel and route search:
 * /workspace/downloads/:downloadId (3 segments), the recording detail
 * /workspace/downloads/recording/:recordingId (4 segments) and the channel
 * editor /workspace/sources/:sourceId/channels.
 */
function isFocusedWorkspacePage(
    kind: WorkspaceShellPageKind,
    segments: readonly string[]
): boolean {
    if (kind === 'sources') return segments[3] === 'channels';
    if (kind !== 'downloads') return false;
    return segments[2] === 'recording'
        ? segments.length === 4
        : segments.length === 3;
}

function isDownloadDetailRoute(
    provider: PortalProvider,
    section: PortalRailSection | null,
    segments: readonly string[]
): boolean {
    return (
        (provider === 'xtreams' || provider === 'stalker') &&
        section === 'downloads' &&
        segments.length === 5 &&
        Boolean(segments[4])
    );
}

/**
 * /workspace/xtreams/:id/(vod|series)/:categoryId/:itemId opened from the
 * Library. A Stalker detail opens over its category list: `?item=` names it.
 */
function isLibraryDetailRoute(
    provider: PortalProvider,
    section: PortalRailSection | null,
    segments: readonly string[],
    queryParams: URLSearchParams
): boolean {
    if (section !== 'vod' && section !== 'series') return false;
    const isDetail =
        provider === 'xtreams'
            ? segments.length === 6
            : provider === 'stalker' && !!queryParams.get('item');
    return isDetail && isLibraryOrigin(queryParams.get('from'));
}

export function parseWorkspaceShellRoute(url: string): WorkspaceShellRoute {
    const { segments, queryParams } = normalizePath(url);

    if (segments[0] !== 'workspace') {
        return {
            kind: 'unknown',
            context: null,
            section: null,
            isPortalFavoritesAllScope: false,
            searchMode: 'none',
            usesQuerySearch: false,
            contextPanel: 'none',
        };
    }

    const sectionSegment = segments[3];
    const provider = asPortalProvider(segments[1]);

    if (provider && segments[2]) {
        const context: WorkspacePortalContext = {
            provider,
            playlistId: segments[2],
        };
        const section = asPortalRailSection(sectionSegment);
        const isFocusedDownloadDetail = isDownloadDetailRoute(
            provider,
            section,
            segments
        );
        const isLibraryDetail = isLibraryDetailRoute(
            provider,
            section,
            segments,
            queryParams
        );
        const isFocusedDetail = isFocusedDownloadDetail || isLibraryDetail;

        return {
            kind: 'portal',
            context,
            section,
            isPortalFavoritesAllScope:
                section === 'favorites' &&
                (provider === 'xtreams' || provider === 'stalker') &&
                queryParams.get('scope') === 'all',
            searchMode: isFocusedDetail
                ? 'none'
                : resolveRouteSearchMode('portal', context, section),
            usesQuerySearch: isFocusedDetail
                ? false
                : usesWorkspaceRouteQuerySearch(context, section),
            contextPanel: isFocusedDetail
                ? 'none'
                : resolveContextPanel('portal', context, section),
            ...(isLibraryDetail ? { isLibraryDetail } : {}),
        };
    }

    const page = segments[1];
    const kind: WorkspaceShellPageKind = page
        ? (PAGE_KINDS.get(page) ?? 'unknown')
        : 'dashboard';
    const isFocusedPage = isFocusedWorkspacePage(kind, segments);
    const searchMode = isFocusedPage
        ? 'none'
        : resolveRouteSearchMode(kind, null, null);

    return {
        kind,
        context: null,
        section: null,
        isPortalFavoritesAllScope: false,
        searchMode,
        usesQuerySearch:
            searchMode === 'local-filter' || searchMode === 'remote-search',
        contextPanel: isFocusedPage
            ? 'none'
            : resolveContextPanel(kind, null, null),
    };
}
