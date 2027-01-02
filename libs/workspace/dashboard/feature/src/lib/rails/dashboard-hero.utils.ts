import type { CollectionContentType } from '@iptvnator/portal/shared/util';
import { TMDB_IMAGE_BASE_URL } from '@iptvnator/shared/tmdb-runtime';
import type { DashboardAddedArtwork } from '@iptvnator/workspace/dashboard/data-access';
import type { DashboardRemainingLabel } from './dashboard-playback.utils';
import type {
    DashboardHeroSlideKind,
    DashboardHeroSource,
} from './dashboard-hero-slides.utils';
import type { DashboardHeroTmdbService } from './dashboard-hero-tmdb.service';

/** A hero call to action: a router link, never an in-place side effect. */
export interface DashboardHeroAction {
    readonly labelKey: string;
    readonly icon: string;
    readonly link: string[];
    readonly state?: Record<string, unknown>;
    /** Appended as "· 22m left" on a resume action. */
    readonly remainingLabel?: DashboardRemainingLabel | null;
    readonly testId: string;
}

/** One rotation slide of the cinematic dashboard hero. */
export interface DashboardHeroSlide extends DashboardHeroArtwork {
    /** Stable across data refreshes: the active slide is tracked by it. */
    readonly id: string;
    readonly kind: DashboardHeroSlideKind;
    readonly contentType: CollectionContentType;
    readonly title: string;
    /** "Movie" / "Series" / "Live" */
    readonly typeLabelKey: string;
    /** Why the slide is here: "Continue watching", "Favourite channel"… */
    readonly reasonLabelKey: string;
    readonly episodeBadge: string | null;
    /** TMDB vote average ("8.1"), patched in async when available */
    readonly rating: string | null;
    /** Up to two TMDB genre names, patched in async when available */
    readonly genres: readonly string[];
    readonly year: number | null;
    /** Source name (playlist label), never a raw URL or credentials */
    readonly source: string;
    /** Live: programme on air now, its guide category and "HH:mm – HH:mm" */
    readonly programmeTitle: string | null;
    readonly category: string | null;
    readonly timeRange: string | null;
    /** TMDB overview for titles, guide synopsis for live programmes */
    readonly description: string | null;
    /** 0-100: watched share, or elapsed share of the live programme */
    readonly progress: number | null;
    /** Title-derived hue (0-359): the live glow and the no-artwork gradient */
    readonly accentHue: number;
    /**
     * Live channel shown with a frame captured while it was watched: the
     * frame is the backdrop and this says when it was taken.
     */
    readonly frameLabel: string | null;
    readonly primaryAction: DashboardHeroAction;
    readonly secondaryAction: DashboardHeroAction | null;
}

type DashboardHeroBackdropSource = 'backdrop' | 'poster' | 'fallback';

export interface DashboardHeroArtworkInput {
    readonly backdropUrl?: string | null;
    readonly tmdbBackdropUrl?: string | null;
    readonly provider?: DashboardAddedArtwork;
    readonly recoveredBackdropUrl?: string | null;
    readonly posterUrl?: string | null;
}

export interface DashboardHeroArtwork {
    readonly backdropUrl?: string;
    readonly backdropSource: DashboardHeroBackdropSource;
    readonly hasBackdrop: boolean;
    readonly posterUrl?: string;
}

/** A first-saved TMDB backdrop may predate the viewer's current match. */
export function savedHeroBackdrop(
    source: DashboardHeroSource,
    tmdb: Pick<DashboardHeroTmdbService, 'isEnabled' | 'choiceFor'>
): string | undefined {
    const url = source.item.backdrop_url;
    if (
        source.kind === 'added' &&
        url?.startsWith(`${TMDB_IMAGE_BASE_URL}/`) &&
        tmdb.isEnabled() &&
        tmdb.choiceFor(source.item) !== null
    ) {
        return undefined;
    }
    return url;
}

export function resolveDashboardHeroArtwork(
    item: DashboardHeroArtworkInput,
    failedImages: Record<string, true>
): DashboardHeroArtwork {
    const available = (url: string | null | undefined): url is string =>
        !!url && !failedImages[url];
    const posterUrl = available(item.posterUrl)
        ? item.posterUrl
        : item.provider?.posters.find(available);
    const candidateBackdrop =
        item.recoveredBackdropUrl &&
        !failedImages[item.recoveredBackdropUrl] &&
        item.backdropUrl?.startsWith(`${TMDB_IMAGE_BASE_URL}/`)
            ? item.recoveredBackdropUrl
            : item.backdropUrl;
    const explicitBackdropUrl =
        [candidateBackdrop, item.tmdbBackdropUrl].find(available) ??
        item.provider?.backdrops.find(available);
    const backdropUrl = explicitBackdropUrl ?? posterUrl;
    const backdropSource: DashboardHeroBackdropSource = explicitBackdropUrl
        ? 'backdrop'
        : posterUrl
          ? 'poster'
          : 'fallback';

    return {
        backdropUrl,
        backdropSource,
        hasBackdrop: backdropSource === 'backdrop',
        posterUrl,
    };
}

/** Stable hue for a title, shared by every generated fallback surface. */
export function dashboardHeroHue(text: string): number {
    const key = text || 'placeholder';
    let hash = 0;
    for (let i = 0; i < key.length; i++) {
        hash = key.charCodeAt(i) + ((hash << 5) - hash);
        hash = hash & hash;
    }
    return Math.abs(hash) % 360;
}

/** A finger's position on the hero, in viewport pixels. */
export interface HeroTouchPoint {
    readonly x: number;
    readonly y: number;
}

const HERO_SWIPE_MIN_PX = 40;
/** The screen edges belong to the system's back and forward gestures. */
const HERO_SWIPE_EDGE_PX = 24;

/**
 * The slide step of a finished touch: 1 for a swipe toward the inline
 * start (the next slide), -1 toward the inline end, 0 for a tap, a vertical
 * scroll or a drag that began on a screen edge.
 */
export function heroSwipeStep(
    start: HeroTouchPoint,
    end: HeroTouchPoint,
    viewportWidth: number,
    rtl: boolean
): -1 | 0 | 1 {
    if (
        start.x < HERO_SWIPE_EDGE_PX ||
        start.x > viewportWidth - HERO_SWIPE_EDGE_PX
    ) {
        return 0;
    }
    const dx = end.x - start.x;
    const dy = end.y - start.y;
    if (Math.abs(dx) < HERO_SWIPE_MIN_PX || Math.abs(dx) < Math.abs(dy) * 1.5) {
        return 0;
    }
    const forward = rtl ? dx > 0 : dx < 0;
    return forward ? 1 : -1;
}
