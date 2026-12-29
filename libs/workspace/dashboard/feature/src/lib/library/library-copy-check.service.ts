import { inject, Injectable } from '@angular/core';
import {
    SecondStreamVodService,
    VodSourceProbeCacheService,
    VodSourceResolverService,
} from '@iptvnator/portal/shared/data-access';
import {
    formatStreamQuality,
    qualityFromDimensions,
    readStreamInfo,
    type UnifiedCollectionItem,
} from '@iptvnator/portal/shared/util';
import { StreamProbeService } from '@iptvnator/services/stream-probe';
import type {
    LibraryCopy,
    LibraryKind,
    ResolvedPortalPlayback,
    VodSourceProbeResult,
} from '@iptvnator/shared/interfaces';
import { LibraryCatalogService } from '@iptvnator/workspace/dashboard/data-access';

/** What a check found out about one copy. */
export interface LibraryCopyCheck {
    readonly probe: VodSourceProbeResult;
    /** The picture the source states, "4K" or "1080p"; null when it does not. */
    readonly quality: string | null;
}

interface ResolvedCopy {
    readonly playback: ResolvedPortalPlayback;
    readonly quality: string | null;
}

/** Sources asked at the same time. */
const SOURCES_AT_ONCE = 4;
const UNKNOWN: LibraryCopyCheck = {
    probe: { status: 'unknown' },
    quality: null,
};

export function libraryCopyId(kind: LibraryKind, copy: LibraryCopy): string {
    // The film page's id of an Xtream copy: both share the kept verdicts.
    if (!copy.stalker && kind === 'movie') {
        return `${copy.playlistId}:xtream:${copy.xtreamId}`;
    }
    return copy.stalker
        ? `${copy.playlistId}:stalker:${copy.stalker.section}:${copy.stalker.providerId}`
        : `${copy.playlistId}:xtream:series:${copy.xtreamId}`;
}

/**
 * The availability check of the copies dialog, run only when asked for: it
 * builds the stream address as Play would, asks the server for its headers
 * and takes the picture size the source states. A series is judged by its
 * first episode.
 */
@Injectable({ providedIn: 'root' })
export class LibraryCopyCheckService {
    private readonly movies = inject(VodSourceResolverService);
    private readonly titles = inject(SecondStreamVodService);
    private readonly probes = inject(StreamProbeService);
    private readonly verdicts = inject(VodSourceProbeCacheService);
    private readonly catalog = inject(LibraryCatalogService);
    private readonly qualities = new Map<string, string>();

    /** The result of a recent check, if there is one. */
    known(kind: LibraryKind, copy: LibraryCopy): LibraryCopyCheck | null {
        const id = libraryCopyId(kind, copy);
        const probe = this.verdicts.get(id);
        return probe && { probe, quality: this.qualities.get(id) ?? null };
    }

    /**
     * Checks every copy and reports each one as it is known. The copies of
     * one source go one after another, as many accounts allow a single
     * connection and would refuse the second.
     */
    async checkAll(
        kind: LibraryKind,
        copies: readonly LibraryCopy[],
        signal: AbortSignal,
        report: (copy: LibraryCopy, result: LibraryCopyCheck) => void
    ): Promise<void> {
        const bySource = new Map<string, LibraryCopy[]>();
        for (const copy of copies) {
            const group = bySource.get(copy.playlistId);
            if (group) group.push(copy);
            else bySource.set(copy.playlistId, [copy]);
        }
        const waiting = [...bySource.values()];
        const work = async (): Promise<void> => {
            for (let group = waiting.shift(); group; group = waiting.shift()) {
                for (const copy of group) {
                    if (signal.aborted) return;
                    const result = await this.check(kind, copy, signal);
                    if (!signal.aborted) report(copy, result);
                }
            }
        };
        await Promise.all(Array.from({ length: SOURCES_AT_ONCE }, work));
    }

    private async check(
        kind: LibraryKind,
        copy: LibraryCopy,
        signal: AbortSignal
    ): Promise<LibraryCopyCheck> {
        // No address could be built: that is "cannot tell", not "dead".
        const resolved = await this.resolve(kind, copy, signal).catch(
            () => null
        );
        if (!resolved || signal.aborted) return UNKNOWN;
        const { playback, quality } = resolved;
        const headers = playback.headers ?? {};
        let probe = await this.probes.probe(playback.streamUrl, 'HEAD', {
            userAgent: playback.userAgent ?? headers['User-Agent'],
            referer: playback.referer ?? headers['Referer'],
            origin: playback.origin ?? headers['Origin'],
        });
        // The probe cannot send a portal's cookie or token, playback does.
        const refused = probe.httpStatus === 401 || probe.httpStatus === 403;
        if (refused && (headers['Cookie'] || headers['Authorization'])) {
            probe = { status: 'unknown' };
        }
        const id = libraryCopyId(kind, copy);
        this.verdicts.store(id, probe);
        if (quality) this.qualities.set(id, quality);
        return { probe, quality };
    }

    private async resolve(
        kind: LibraryKind,
        copy: LibraryCopy,
        signal: AbortSignal
    ): Promise<ResolvedCopy | null> {
        if (kind === 'movie' && !copy.stalker) {
            const resolved = await this.movies.resolve(
                {
                    id: libraryCopyId(kind, copy),
                    playlistId: copy.playlistId,
                    playlistName: copy.playlistName,
                    portalType: 'xtream',
                    contentId: copy.xtreamId,
                    rawTitle: copy.rawTitle,
                    matchConfidence: 'exact',
                },
                {
                    categoryId: copy.categoryId,
                    isCurrent: () => !signal.aborted,
                }
            );
            return (
                resolved && {
                    playback: resolved.playback,
                    quality: formatStreamQuality(
                        resolved.candidate.quality?.value,
                        null
                    ),
                }
            );
        }
        const item = await this.collectionItem(kind, copy);
        if (!item) return null;
        if (kind === 'movie') {
            const { playback } = await this.titles.resolveMovie(item);
            return { playback, quality: null };
        }
        const episodes = await this.titles.episodes(item, signal);
        // Season 0 holds the specials.
        const first = episodes.find((row) => row.season > 0) ?? episodes[0];
        if (!first) return null;
        const { playback } = await this.titles.resolveEpisode(item, first);
        const info = first.episode.info;
        const video = readStreamInfo(
            info && !Array.isArray(info) ? info.video : null
        );
        return {
            playback,
            quality: formatStreamQuality(
                qualityFromDimensions(video?.width, video?.height),
                null
            ),
        };
    }

    private async collectionItem(
        kind: LibraryKind,
        copy: LibraryCopy
    ): Promise<UnifiedCollectionItem | null> {
        const base = {
            uid: libraryCopyId(kind, copy),
            name: copy.rawTitle,
            contentType: kind,
            playlistId: copy.playlistId,
            playlistName: copy.playlistName,
        };
        if (!copy.stalker) {
            return {
                ...base,
                sourceType: 'xtream',
                xtreamId: copy.xtreamId,
                categoryId: copy.categoryId,
            };
        }
        const { section, providerId, categoryId } = copy.stalker;
        const row = await this.catalog.stalkerItem(
            copy.playlistId,
            section,
            providerId
        );
        return (
            row && {
                ...base,
                sourceType: 'stalker',
                stalkerId: providerId,
                categoryId: categoryId ?? undefined,
                stalkerItem: {
                    ...row,
                    id: providerId,
                    favoriteContentType: section,
                },
            }
        );
    }
}
