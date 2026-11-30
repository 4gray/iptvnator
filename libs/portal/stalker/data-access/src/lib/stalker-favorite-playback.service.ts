import { inject, Injectable } from '@angular/core';
import { DataService, ParentalLockService } from '@iptvnator/services';
import {
    getStalkerLiveRowGenre,
    isStalkerRadioItem,
} from '@iptvnator/shared/interfaces';
import type {
    PlaylistMeta,
    StalkerPortalItem,
} from '@iptvnator/shared/interfaces';
import {
    favoriteReferenceKey,
    hasStalkerRadioTypeConflict,
    stalkerFavoriteReference,
    type FavoriteReference,
} from '@iptvnator/shared/interfaces/favorites-sync';
import { StalkerSessionService } from './stalker-session.service';
import { StalkerPortalRepairService } from './stalker-portal-repair.service';
import { getStalkerRequestErrorStatus } from './stalker-portal-discovery.utils';
import { executeStalkerRequest } from './stores/utils/stalker-request.utils';
import { firstNonBlankStalkerId } from './stalker-vod.utils';
import {
    completeStalkerBulkRows,
    stalkerBulkRows,
    stalkerFavoritePageComplete,
    StalkerPagedCatalog,
} from './stalker-paged-client';

/** Resolve commands on the receiving device; commands never enter sync snapshots. */
@Injectable({ providedIn: 'root' })
export class StalkerFavoritePlaybackResolver {
    private readonly deps = {
        dataService: inject(DataService),
        stalkerSession: inject(StalkerSessionService),
        portalRepair: inject(StalkerPortalRepairService),
    };
    private readonly parental = inject(ParentalLockService);

    async resolve(
        playlist: PlaylistMeta,
        item: StalkerPortalItem & { info?: { name?: string } }
    ): Promise<StalkerPortalItem> {
        if (item.cmd) return item;
        return this.lookup(playlist, item, true);
    }

    metadata(
        playlist: PlaylistMeta,
        item: StalkerPortalItem & { info?: { name?: string } }
    ): Promise<StalkerPortalItem> {
        return this.lookup(playlist, item, false);
    }

    private async lookup(
        playlist: PlaylistMeta,
        item: StalkerPortalItem & { info?: { name?: string } },
        requireCommand: boolean
    ): Promise<StalkerPortalItem> {
        playlist = {
            ...playlist,
            portalUrl: playlist.portalUrl ?? playlist.url,
        };
        if (!playlist.portalUrl || !playlist.macAddress)
            throw new Error('nothing_to_play');
        const reference = stalkerFavoriteReference(item);
        if (!reference) throw new Error('nothing_to_play');
        const type =
            reference.kind === 'live'
                ? 'itv'
                : reference.kind === 'radio'
                  ? 'radio'
                  : reference.kind === 'series' && reference.mode === 'regular'
                    ? 'series'
                    : 'vod';
        const match = await this.lookupEndpoint(
            playlist,
            item,
            reference,
            type,
            requireCommand
        ).catch((failure: unknown) => {
            // The normal request pipeline has already handled session and transport errors.
            if (
                type === 'radio' &&
                getStalkerRequestErrorStatus(failure) === 501
            )
                return undefined;
            throw failure;
        });
        if (match) return match;
        if (reference.kind === 'radio') {
            const itvRadio = await this.lookupEndpoint(
                playlist,
                item,
                reference,
                'itv',
                requireCommand
            );
            if (itvRadio) return itvRadio;
        }
        throw new Error('nothing_to_play');
    }

    private async lookupEndpoint(
        playlist: PlaylistMeta,
        item: StalkerPortalItem & { info?: { name?: string } },
        reference: Extract<FavoriteReference, { provider: 'stalker' }>,
        type: 'itv' | 'radio' | 'series' | 'vod',
        requireCommand: boolean
    ): Promise<StalkerPortalItem | undefined> {
        const expectedKey = favoriteReferenceKey(reference);
        const itvRadio = type === 'itv' && reference.kind === 'radio';
        const endpointRow = (row: Record<string, unknown>) =>
            ({
                ...row,
                favoriteContentType:
                    type === 'itv' && isStalkerRadioItem(row) ? 'radio' : type,
                favoritePlaybackType: itvRadio ? 'itv' : undefined,
            }) as StalkerPortalItem;
        const referenceFor = (row: Record<string, unknown>) =>
            stalkerFavoriteReference(endpointRow(row));
        const match = (row: Record<string, unknown>) => {
            const candidate = endpointRow(row);
            if (
                reference.kind === 'radio' &&
                (candidate.favoriteContentType !== 'radio' ||
                    hasStalkerRadioTypeConflict(row))
            )
                return null;
            const keys = [
                candidate,
                {
                    ...candidate,
                    id: firstNonBlankStalkerId(
                        candidate.stream_id,
                        candidate.id
                    ),
                },
            ].map(stalkerFavoriteReference);
            if (
                !(itvRadio ? keys.slice(0, 1) : keys).some(
                    (key) => key && favoriteReferenceKey(key) === expectedKey
                )
            )
                return null;
            const category =
                type === 'itv' || type === 'radio'
                    ? (getStalkerLiveRowGenre(row) ?? undefined)
                    : candidate.category_id;
            if (
                this.parental.isStalkerCategoryLocked(
                    playlist._id,
                    type,
                    category
                )
            )
                throw new Error('nothing_to_play');
            return candidate;
        };
        const found = new Map<string, StalkerPortalItem>();
        let accepted: StalkerPortalItem | undefined;
        let canonicalFound = false;
        let plainFound = false;
        const command = (row: StalkerPortalItem) =>
            typeof row.cmd === 'string' ? row.cmd.trim() : '';
        const collect = (row: Record<string, unknown>, confirmed: boolean) => {
            const candidate = match(row);
            if (!candidate) return;
            const canonical = stalkerFavoriteReference({
                ...candidate,
                id: firstNonBlankStalkerId(candidate.stream_id, candidate.id),
            })!;
            const key = favoriteReferenceKey(canonical);
            const previous = found.get(key);
            if (
                (found.size && !previous) ||
                (previous &&
                    command(previous) &&
                    command(candidate) &&
                    command(previous) !== command(candidate))
            )
                throw new Error('nothing_to_play');
            if (!previous || command(candidate)) found.set(key, candidate);
            if (!confirmed) return;
            if (!accepted || command(candidate)) accepted = candidate;
            if (key === expectedKey) canonicalFound = true;
            if (
                key === expectedKey &&
                (!requireCommand || command(candidate)) &&
                favoriteReferenceKey(stalkerFavoriteReference(candidate)!) ===
                    key
            )
                plainFound = true;
        };
        const selected = () => {
            const candidate = accepted;
            return candidate && (!requireCommand || command(candidate))
                ? { ...candidate, id: reference.id }
                : undefined;
        };
        if (type === 'itv') {
            const result = await executeStalkerRequest<{ js?: unknown }>(
                this.deps,
                playlist,
                { type, action: 'get_all_channels' }
            ).catch(() => undefined);
            const complete =
                completeStalkerBulkRows(result, referenceFor).length > 0;
            for (const row of stalkerBulkRows(result)) collect(row, complete);
        }
        const bulk = selected();
        if (bulk) return bulk;
        const catalog = new StalkerPagedCatalog((params) =>
            executeStalkerRequest(this.deps, playlist, params)
        );
        const signal = new AbortController().signal;
        const title = String(
            item.title ?? item.name ?? item.info?.name ?? ''
        ).trim();
        for (const search of title ? [title, ''] : ['']) {
            let complete = false;
            let total: number | undefined;
            let received = 0;
            let incomplete = false;
            const seenRows = new Set<string>();
            for (let page = 0; page < 20; page++) {
                const result = await catalog.loadFavoritePage(
                    {
                        type,
                        category: '*',
                        genre: '0',
                        search,
                        sortby: 'added',
                    },
                    page,
                    signal
                );
                const observed = seenRows.size;
                const end = stalkerFavoritePageComplete(
                    result,
                    received,
                    total,
                    seenRows,
                    incomplete && result.data.length
                        ? page * result.pageSize
                        : received,
                    referenceFor
                );
                for (const row of result.data) collect(row, end !== undefined);
                if (end === undefined) {
                    incomplete = true;
                    // Only a well-formed short page advances its advertised range.
                    if (
                        result.totalKnown &&
                        (total === undefined || total === result.total) &&
                        result.data.length > 0 &&
                        result.data.length < result.pageSize &&
                        seenRows.size > observed
                    ) {
                        total = result.total;
                        received += result.pageSize;
                    }
                    continue;
                }
                if (result.totalKnown) total = result.total;
                received += result.data.length;
                const direct = plainFound ? selected() : undefined;
                if (direct) return direct;
                if (end) {
                    complete = true;
                    break;
                }
            }
            const resolved = selected();
            // shortcut: legacy-only aliases need a complete scan within 20 pages; use a direct ID endpoint when available.
            if (
                resolved &&
                !incomplete &&
                (canonicalFound || (!search && complete))
            )
                return resolved;
        }
        return undefined;
    }
}
