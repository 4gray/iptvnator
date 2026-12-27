import {
    inject,
    Injectable,
    Injector,
    signal,
    DestroyRef,
} from '@angular/core';
import {
    firstValueFrom,
    Subject,
    Observable,
    MonoTypeOperatorFunction,
    filter,
    takeUntil,
} from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { filterPlaylistEpgUrlsForFetch } from '@iptvnator/shared/m3u-utils';
import { EpgPreferencesService } from './epg-preferences.service';
import { EPG_RUNTIME_BACKEND } from './epg-runtime-backend.token';
import { PlaylistsService } from './playlists.service';

export class EpgSourceReconciliationError extends Error {
    constructor() {
        super('Failed to reconcile EPG sources');
    }
}

export function normalizeEpgSourceUrls(urls: unknown): string[] {
    return [
        ...new Set(
            (Array.isArray(urls) ? urls : [urls])
                .filter((url): url is string => typeof url === 'string')
                .map((url) => url.trim())
                .filter(Boolean)
        ),
    ];
}

export function epgSourceUrlsChanged(
    previous: string[] | string | undefined,
    next: string[] | string | undefined
): boolean {
    return (
        next !== undefined &&
        JSON.stringify(normalizeEpgSourceUrls(previous).sort()) !==
            JSON.stringify(normalizeEpgSourceUrls(next).sort())
    );
}

/** Synchronizes committed global XMLTV settings, never unsaved form edits. */
@Injectable({ providedIn: 'root' })
export class EpgSourceSettingsService {
    private readonly backend = inject(EPG_RUNTIME_BACKEND);
    private readonly injector = inject(Injector);
    private readonly preferences = inject(EpgPreferencesService);
    private activeUrls = new Set<string>();
    private fetchableUrls = new Set<string>();
    private reconciliation: Promise<void> | undefined;
    private failedReconciliation: { urls: string[] } | undefined;
    readonly revision = signal(0);
    readonly changed$ = new Subject<void>();

    constructor() {
        this.preferences.changed$
            .pipe(takeUntilDestroyed(inject(DestroyRef)))
            .subscribe(() => {
                this.revision.update((revision) => revision + 1);
                this.changed$.next();
            });
    }

    retainCurrentSources(urls: string[], requestedRevision: number): string[] {
        return requestedRevision === this.revision()
            ? urls
            : urls.filter((url) => this.activeUrls.has(url));
    }

    getFetchableSourceUrls(): string[] {
        return [...this.fetchableUrls];
    }

    guard<T>(): MonoTypeOperatorFunction<T> {
        const revision = this.revision();
        return (source: Observable<T>) =>
            source.pipe(
                takeUntil(this.changed$),
                filter(() => revision === this.revision())
            );
    }

    async waitForReconciliation(): Promise<void> {
        while (this.reconciliation) {
            await this.reconciliation.catch(() => undefined);
        }
    }

    /** A recovered inventory must finish any previously authorized cleanup. */
    async retryFailedReconciliation(): Promise<void> {
        // A save can start between the wait resolving and this continuation.
        // Recheck ownership before scheduling a retry of the failed URL set.
        do {
            await this.waitForReconciliation();
        } while (this.reconciliation);
        if (this.failedReconciliation) {
            await this.synchronize(this.failedReconciliation.urls);
        }
    }

    async synchronize(
        urls: string[] | string | undefined,
        epgEnabled?: boolean
    ): Promise<void> {
        if (typeof this.backend()?.reconcileEpgSources !== 'function') return;
        // Fence existing lookups before playlist migration or IPC can yield.
        this.revision.update((revision) => revision + 1);
        const previous = this.reconciliation;
        const operation = previous
            ? previous
                  .catch(() => undefined)
                  .then(() => this.reconcile(urls, epgEnabled))
            : this.reconcile(urls, epgEnabled);
        const pending = operation.finally(() => {
            if (this.reconciliation === pending)
                this.reconciliation = undefined;
        });
        this.reconciliation = pending;
        return pending;
    }

    private async reconcile(
        urls: string[] | string | undefined,
        epgEnabled?: boolean
    ): Promise<void> {
        const normalized = normalizeEpgSourceUrls(urls);
        // These globals are committed even if playlist ownership or cleanup
        // cannot be read. Never keep the previous global list on failure.
        this.activeUrls = new Set(normalized);
        this.fetchableUrls = new Set(normalized);
        try {
            // This includes the legacy IndexedDB → SQLite playlist migration.
            const playlists = await firstValueFrom(
                this.injector.get(PlaylistsService).getAllPlaylists()
            );
            for (const playlist of playlists) {
                if (playlist.serverUrl || playlist.macAddress) continue;
                for (const url of playlist.epgUrls ?? []) {
                    if (url.trim()) this.activeUrls.add(url.trim());
                }
                for (const url of filterPlaylistEpgUrlsForFetch(
                    playlist.epgUrls,
                    normalized,
                    playlist.manualEpgUrls
                )) {
                    this.fetchableUrls.add(url);
                }
            }
            const backend = this.backend();
            const reconcile = async () => {
                if (!backend?.reconcileEpgSources)
                    throw new Error('EPG source reconciliation unavailable');
                const result =
                    epgEnabled === undefined
                        ? await backend.reconcileEpgSources(normalized)
                        : await backend.reconcileEpgSources(
                              normalized,
                              epgEnabled
                          );
                if (!result.success)
                    throw new Error('EPG source reconciliation failed');
            };
            // Only the preload acknowledges the native scheduler preference.
            if (epgEnabled !== undefined && backend === globalThis.window?.electron)
                await this.preferences.synchronizeNative(epgEnabled, reconcile);
            else await reconcile();
            this.failedReconciliation = undefined;
        } catch {
            this.failedReconciliation = { urls: normalized };
            throw new EpgSourceReconciliationError();
        } finally {
            this.revision.update((revision) => revision + 1);
            this.changed$.next();
        }
    }
}
