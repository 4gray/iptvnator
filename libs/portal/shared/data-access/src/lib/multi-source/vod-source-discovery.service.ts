import { inject, Injectable, Injector } from '@angular/core';
import { ParentalLockService, SettingsStore } from '@iptvnator/services';
import {
    normalizeTitleKeys,
    releaseTagYear,
    titleYearsCompatible,
    unambiguousCategoryLanguage,
    type VodSourceCandidate,
    type VodSourceCandidateRow,
    type VodSourceMatchKind,
} from '@iptvnator/shared/interfaces';
import { createLogger } from '@iptvnator/portal/shared/util';
import { parseTitleMetadata } from './vod-source-metadata.util';

/**
 * Finds the same movie in the user's playlists, the current one
 * included: a portal can list HD and 4K versions side by side.
 *
 * Electron-only, and deliberately lazy: it runs when a detail page opens, not
 * as a background index. Xtream playlists are searched in the `content` table,
 * Stalker portals in the finished local copies of their catalogs (a lab); a
 * portal without one is not asked. Discovery returns rows those can prove
 * — title, ids, poster — and NOTHING about container, codec or audio, because
 * those columns do not exist. Everything a row shows at this stage is either a
 * hard id or a guess parsed off the title and marked as one.
 */

export interface VodSourceDiscoveryRequest {
    title: string;
    year?: number | null;
    /**
     * The film's name in its own catalog. Details often give another one, and
     * the versions listed beside it are found by the catalog name only: the
     * grouped catalog relies on every one of them being offered.
     */
    catalog?: { playlistId: string; title: string };
    /**
     * The row of the movie being viewed. A Stalker page goes by the original
     * title, and other sources may carry the name the portal lists it under.
     */
    ownCopyId?: string;
}

export interface VodSourceDiscoveryResult {
    sources: VodSourceCandidate[];
    /**
     * How the set was matched. v1 matches on normalized title + year — a TMDB
     * id is not stored in the `content` table, so it cannot drive the SQL.
     */
    matchKind: VodSourceMatchKind;
}

@Injectable({ providedIn: 'root' })
export class VodSourceDiscoveryService {
    private readonly logger = createLogger('VodSourceDiscovery');
    private readonly parentalLock = inject(ParentalLockService);
    private readonly injector = inject(Injector);

    get isAvailable(): boolean {
        return (
            typeof window !== 'undefined' &&
            typeof window.electron?.dbFindTitleSources === 'function'
        );
    }

    async discover(
        request: VodSourceDiscoveryRequest
    ): Promise<VodSourceDiscoveryResult> {
        const empty: VodSourceDiscoveryResult = {
            sources: [],
            matchKind: 'title-year',
        };

        // The worker withholds locked rows through its own lock state and
        // index; while the lock withholds everything (store unreadable, or
        // a bridge without the worker filter) neither can be trusted.
        if (
            !this.isAvailable ||
            !request.title?.trim() ||
            this.parentalLock.withholdsEverything()
        ) {
            return empty;
        }

        try {
            const rows = await window.electron.dbFindTitleSources({
                title: request.title,
                year: request.year ?? null,
                ...(this.readsStalkerCopies() ? { stalker: true } : {}),
            });

            const siblings = [
                ...(await this.findCatalogSiblings(request)),
                ...(await this.findUnderPortalTitle(request, rows ?? [])),
            ];
            const known = new Set((rows ?? []).map(rowId));
            return {
                sources: [
                    ...(rows ?? []).filter((row) => !this.isWithheld(row)),
                    ...siblings.filter(
                        (row) => !known.has(rowId(row)) && !this.isWithheld(row)
                    ),
                ].map(toCandidate),
                matchKind: 'title-year',
            };
        } catch (error) {
            this.logger.warn('VOD source discovery failed:', error);
            return empty;
        }
    }

    /** Stalker copies exist only while the "Stalker local catalog" lab is on. */
    private readsStalkerCopies(): boolean {
        return (
            this.injector.get(SettingsStore, null)?.stalkerCatalogLab?.() ===
            true
        );
    }

    /**
     * The worker filters locked Xtream categories itself but does not know
     * the Stalker ones. A copy without a category stays out while its portal
     * has any locked: it may belong to one of them.
     */
    private isWithheld({ playlistId, stalker }: VodSourceCandidateRow) {
        if (!stalker || !this.parentalLock.active()) {
            return false;
        }
        return stalker.categoryId === null
            ? this.parentalLock.lockedStalkerIds(playlistId, 'vod').length > 0
            : this.parentalLock.isStalkerCategoryLocked(
                  playlistId,
                  'vod',
                  stalker.categoryId
              );
    }

    /** Copies named as the portal lists the movie, not by its original title. */
    private async findUnderPortalTitle(
        { title, year, ownCopyId }: VodSourceDiscoveryRequest,
        rows: VodSourceCandidateRow[]
    ): Promise<VodSourceCandidateRow[]> {
        const own = ownCopyId
            ? rows.find((row) => rowId(row) === ownCopyId)
            : undefined;
        if (
            !own ||
            normalizeTitleKeys(own.title).base ===
                normalizeTitleKeys(title).base
        ) {
            return [];
        }
        return (
            (await window.electron.dbFindTitleSources({
                title: own.title,
                year: year ?? own.year,
                stalker: true,
            })) ?? []
        );
    }

    /** Versions the first search misses, because the details differ. */
    private async findCatalogSiblings({
        title,
        year,
        catalog,
    }: VodSourceDiscoveryRequest): Promise<VodSourceCandidateRow[]> {
        if (!catalog) {
            return [];
        }
        const statedYear = releaseTagYear(catalog.title);
        if (
            normalizeTitleKeys(catalog.title).base ===
                normalizeTitleKeys(title).base &&
            titleYearsCompatible(statedYear, year)
        ) {
            return [];
        }
        const rows = await window.electron.dbFindTitleSources({
            title: catalog.title,
            year: statedYear ?? year ?? null,
        });
        return (rows ?? []).filter(
            (row) => row.playlistId === catalog.playlistId
        );
    }
}

function rowId(row: VodSourceCandidateRow): string {
    return `${row.playlistId}:${row.stalker ? 'stalker' : 'xtream'}:${row.xtreamId}`;
}

function toCandidate(row: VodSourceCandidateRow): VodSourceCandidate {
    // Everything inferable at this point comes from the title string, so it is
    // all `provenance: 'parsed'`. Facts arrive later, from `get_vod_info`.
    const parsed = parseTitleMetadata(row.title);

    return {
        id: rowId(row),
        playlistId: row.playlistId,
        playlistName: row.playlistName,
        portalType: row.stalker ? 'stalker' : 'xtream',
        contentId: row.xtreamId,
        ...(row.stalker ? { stalker: row.stalker } : {}),
        rawTitle: row.title,
        matchConfidence: row.matchConfidence,
        year: row.year,
        posterUrl: row.posterUrl,
        quality: parsed.quality,
        codec: parsed.codec,
        audio: parsed.audio,
        // A guess like everything else here: the language the stream's
        // categories agree on, standing in when the title has no prefix.
        categoryLanguage: unambiguousCategoryLanguage(row.categoryNames),
    };
}
