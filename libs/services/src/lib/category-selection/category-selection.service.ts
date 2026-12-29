import {
    DestroyRef,
    inject,
    Injectable,
    Injector,
    signal,
} from '@angular/core';
import {
    CATEGORY_SELECTION_CAPABILITY,
    type CategorySelectionPatch,
    type CategorySelectionProvider,
    type CategorySelectionSection,
    type CategorySelectionSnapshot,
    parseCategorySelectionSnapshot,
} from '@iptvnator/shared/interfaces/category-selection';
import type { PersonalScope } from '@iptvnator/shared/interfaces/profiles';
import type { SourceServerResponse } from '@iptvnator/shared/interfaces';
import {
    activePersonalScope,
    capturePersonalScopeGuard,
    personalScopeGeneration,
    observePersonalScope,
} from '../profiles/active-scope';
import { requestSourceServer } from '../source-sync/source-api';
import {
    sourceConnection,
    sourceVerificationEpoch,
    onSourceVerificationInvalidated,
} from '../source-sync/source-connection';
import {
    hasLocalCategoriesHint,
    sourceVerificationRefusal,
} from '../source-sync/source-authorization';
import { SourceSyncService } from '../source-sync/source-sync.service';
import { categorySelectionUsesServer } from './category-selection-draft';

export * from './category-selection-draft';

export interface CategorySelectionTarget {
    readonly sourceId: string;
    readonly provider: CategorySelectionProvider;
    readonly section: CategorySelectionSection;
}

interface CachedSelection {
    readonly snapshot: CategorySelectionSnapshot;
    readonly inventoryStamp: number | null;
    readonly scopeGeneration: number;
    readonly verificationEpoch: number;
}

/** The renderer keeps remote selections separate from legacy local source metadata. */
@Injectable({ providedIn: 'root' })
export class CategorySelectionService {
    private readonly source = inject(SourceSyncService);
    private readonly cache = new Map<string, CachedSelection>();
    private readonly latest = new Map<string, number>();
    private readonly pending = new Map<
        string,
        {
            generation: number;
            epoch: number;
            promise: Promise<CategorySelectionSnapshot>;
        }
    >();
    private sequence = 0;
    readonly version = signal(0);

    constructor() {
        const subscription = this.source.changes.subscribe(() => {
            // A reused playlist id may be a new server source incarnation.
            this.cache.clear();
            this.latest.clear();
            this.pending.clear();
            this.version.update((value) => value + 1);
        });
        inject(DestroyRef).onDestroy(() => subscription.unsubscribe());
    }
    /** Track refresh inputs without publishing an old profile's cached choice. */
    observe(): PersonalScope {
        this.source.lastSync();
        this.source.capabilities();
        this.source.sourceIds();
        this.source.state();
        this.version();
        return observePersonalScope();
    }

    private get discovered(): boolean {
        return (
            this.source.connection === sourceConnection() &&
            !sourceVerificationRefusal() &&
            (this.source.lastSync() !== null ||
                (this.source.state() === 'offline' &&
                    this.source.hasCachedLibrary &&
                    this.source.errorKey() === 'SOURCE_SYNC.OFFLINE' &&
                    !this.source
                        .capabilities()
                        .has(CATEGORY_SELECTION_CAPABILITY) &&
                    hasLocalCategoriesHint()))
        );
    }

    mayRequireSelection(sourceId: string): boolean {
        return !this.discovered || this.supports(sourceId);
    }

    supports(sourceId: string): boolean {
        return (
            !!sourceConnection() &&
            this.discovered &&
            this.source.sourceIds().has(sourceId) &&
            this.source.capabilities().has(CATEGORY_SELECTION_CAPABILITY)
        );
    }

    private key(target: CategorySelectionTarget, scope: PersonalScope): string {
        return JSON.stringify([
            sourceConnection()?.instanceId,
            target.sourceId,
            target.provider,
            target.section,
            scope,
        ]);
    }

    private currentOwner(
        target: CategorySelectionTarget,
        scope: PersonalScope
    ): () => void {
        const connection = sourceConnection();
        const epoch = sourceVerificationEpoch();
        const requireScope = capturePersonalScopeGuard();
        return () => {
            requireScope();
            if (
                !connection ||
                connection !== sourceConnection() ||
                epoch !== sourceVerificationEpoch() ||
                scope !== activePersonalScope() ||
                !this.supports(target.sourceId)
            ) {
                throw new Error('Category selection owner changed');
            }
        };
    }

    private discardRefused(key: string, status: number): void {
        if (
            [401, 403, 404, 409, 412].includes(status) &&
            this.cache.delete(key)
        )
            this.version.update((value) => value + 1);
    }

    private parse(
        response: SourceServerResponse,
        target: CategorySelectionTarget,
        scope: PersonalScope,
        expectedIncarnation?: string
    ): CategorySelectionSnapshot {
        if (response.status !== 200)
            throw new Error(
                `Category selection request failed (${response.status})`
            );
        const result = parseCategorySelectionSnapshot(response.body);
        const address = result.address;
        if (
            address.instanceId !== sourceConnection()?.instanceId ||
            address.sourceId !== target.sourceId ||
            address.provider !== target.provider ||
            address.section !== target.section ||
            address.scope !== scope ||
            (expectedIncarnation &&
                address.sourceIncarnation !== expectedIncarnation) ||
            response.etag !== result.etag
        )
            throw new Error('Category selection identity changed');
        return result;
    }

    private remember(key: string, snapshot: CategorySelectionSnapshot): void {
        const previous = this.cache.get(key)?.snapshot;
        this.cache.set(key, {
            snapshot,
            inventoryStamp: this.source.lastSync(),
            scopeGeneration: personalScopeGeneration(),
            verificationEpoch: sourceVerificationEpoch(),
        });
        if (
            !previous ||
            previous.etag !== snapshot.etag ||
            previous.address.sourceIncarnation !==
                snapshot.address.sourceIncarnation
        )
            this.version.update((value) => value + 1);
    }

    /** A cached projection may be read synchronously by UI selectors, never used
     * for mutation, and is scoped to the verified identity/active generation. */
    peek(
        target: CategorySelectionTarget
    ): CategorySelectionSnapshot | undefined {
        if (!this.supports(target.sourceId)) return undefined;
        const entry = this.cache.get(this.key(target, activePersonalScope()));
        return entry &&
            entry.scopeGeneration === personalScopeGeneration() &&
            entry.verificationEpoch === sourceVerificationEpoch()
            ? entry.snapshot
            : undefined;
    }

    /** A first-page projection is valid only for the current verified inventory,
     * scope generation and revision. Unlike peek(), stale cached choices cannot
     * authorize a provisional fast catalogue page. */
    catalogHeadStamp(target: CategorySelectionTarget): string | null {
        const scope = this.observe();
        if (
            !this.supports(target.sourceId) ||
            this.source.state() !== 'connected'
        )
            return null;
        const entry = this.cache.get(this.key(target, scope));
        if (
            !entry ||
            entry.inventoryStamp !== this.source.lastSync() ||
            entry.scopeGeneration !== personalScopeGeneration() ||
            entry.verificationEpoch !== sourceVerificationEpoch()
        )
            return null;
        return JSON.stringify([
            entry.snapshot.address,
            entry.snapshot.etag,
            entry.scopeGeneration,
            entry.verificationEpoch,
            entry.inventoryStamp,
        ]);
    }

    async read(
        target: CategorySelectionTarget,
        fresh = false
    ): Promise<CategorySelectionSnapshot | undefined> {
        if (!this.discovered) {
            // A cached library can open during the initial, coalesced refresh.
            const requireScope = capturePersonalScopeGuard();
            if (this.source.state() === 'connecting')
                await this.source.refresh();
            requireScope();
            if (!this.discovered)
                throw new Error('Category selection support unknown');
        }
        if (!this.supports(target.sourceId)) return undefined;
        const scope = activePersonalScope();
        const key = this.key(target, scope);
        const cached = this.peek(target);
        if (
            !fresh &&
            cached &&
            this.cache.get(key)?.inventoryStamp === this.source.lastSync()
        )
            return cached;
        if (this.source.state() !== 'connected')
            throw new Error('Category selection is offline');
        const generation = personalScopeGeneration();
        const epoch = sourceVerificationEpoch();
        const pending = this.pending.get(key);
        if (
            pending &&
            pending.generation === generation &&
            pending.epoch === epoch
        )
            return pending.promise;
        const assertCurrent = this.currentOwner(target, scope);
        const sequence = ++this.sequence;
        this.latest.set(key, sequence);
        const promise = this.load(
            target,
            scope,
            key,
            sequence,
            assertCurrent
        ).finally(() => {
            if (this.pending.get(key)?.promise === promise)
                this.pending.delete(key);
        });
        this.pending.set(key, { generation, epoch, promise });
        return promise;
    }

    private async load(
        target: CategorySelectionTarget,
        scope: PersonalScope,
        key: string,
        sequence: number,
        assertCurrent: () => void
    ): Promise<CategorySelectionSnapshot> {
        const context = await requestSourceServer({
            operation: 'favorites-context',
            id: target.sourceId,
        });
        assertCurrent();
        if (this.latest.get(key) !== sequence)
            throw new Error('Category selection read superseded');
        this.discardRefused(key, context.status);
        const identity = context.body as
            | {
                  sourceId?: unknown;
                  provider?: unknown;
                  sourceIncarnation?: unknown;
              }
            | undefined;
        if (
            context.status !== 200 ||
            identity?.sourceId !== target.sourceId ||
            identity.provider !== target.provider ||
            typeof identity.sourceIncarnation !== 'string' ||
            !identity.sourceIncarnation
        )
            throw new Error('Category selection source is unavailable');
        const response = await requestSourceServer({
            operation: 'category-selection-read',
            id: target.sourceId,
            scope,
            categorySelection: { section: target.section },
        });
        assertCurrent();
        if (this.latest.get(key) !== sequence)
            throw new Error('Category selection read superseded');
        this.discardRefused(key, response.status);
        const snapshot = this.parse(
            response,
            target,
            scope,
            identity.sourceIncarnation
        );
        const previous = this.peek(target);
        if (
            previous?.address.sourceIncarnation ===
                snapshot.address.sourceIncarnation &&
            (snapshot.baseline.revision < previous.baseline.revision ||
                (snapshot.overrides?.revision ?? 0) <
                    (previous.overrides?.revision ?? 0))
        )
            throw new Error('Category selection revision regressed');
        this.remember(key, snapshot);
        return snapshot;
    }

    /** Only a user-confirmed editor calls this. Never fall back to the household
     * or the old device-local store on a failed/stale profile PATCH. */
    async save(
        snapshot: CategorySelectionSnapshot,
        patch: CategorySelectionPatch
    ): Promise<CategorySelectionSnapshot> {
        const { address } = snapshot;
        const target: CategorySelectionTarget = address;
        const scope = activePersonalScope();
        const requireOwner = this.currentOwner(target, scope);
        requireOwner();
        const current = this.peek(target);
        if (
            address.scope !== scope ||
            address.instanceId !== sourceConnection()?.instanceId ||
            current?.etag !== snapshot.etag ||
            current.address.sourceIncarnation !== address.sourceIncarnation ||
            patch.sourceIncarnation !== address.sourceIncarnation ||
            this.source.state() !== 'connected'
        )
            throw new Error('Category selection editor is stale');
        // A lock-only edit may have no selection changes. The first explicit
        // household Save still writes defaultEnabled to establish revision 1.
        if (!patch.changes.length && patch.defaultEnabled === undefined)
            return current;
        const key = this.key(target, scope);
        const sequence = ++this.sequence;
        this.latest.set(key, sequence);
        const response = await requestSourceServer({
            operation: 'category-selection-update',
            id: address.sourceId,
            scope,
            revision: snapshot.etag,
            categorySelection: { section: address.section, patch },
        });
        requireOwner();
        if (this.latest.get(key) !== sequence)
            throw new Error('Category selection update superseded');
        this.discardRefused(key, response.status);
        const result = this.parse(
            response,
            target,
            scope,
            address.sourceIncarnation
        );
        this.remember(key, result);
        return result;
    }
}

/** Standalone clients need no server-selection service or remote dependencies. */
export function categorySelectionClientFor(
    injector: Injector
): CategorySelectionService | undefined {
    return sourceConnection()
        ? injector.get(CategorySelectionService)
        : undefined;
}

// Reactively retire published heads even when a request refuses the source
// without changing the library's sync state. The lightweight connection module
// stays independent of Angular.
const headVerificationEpoch = signal(sourceVerificationEpoch());
onSourceVerificationInvalidated((epoch) => headVerificationEpoch.set(epoch));

export function categoryHeadOwnerStamp(): string {
    observePersonalScope();
    headVerificationEpoch();
    const connection = sourceConnection();
    return JSON.stringify([
        connection?.instanceId,
        connection?.apiUrl,
        sourceVerificationEpoch(),
        personalScopeGeneration(),
    ]);
}

/** Capture a fast-page policy only after discovery. A false supports() result
 * before read() is not proof of an unscoped source, and the policy must remain
 * current across the native IPC and renderer publication. */
export async function prepareCategoryHeadSelection(
    injector: Injector,
    target: CategorySelectionTarget
) {
    const connection = sourceConnection();
    const epoch = sourceVerificationEpoch();
    const requireScope = capturePersonalScopeGuard();
    const client = categorySelectionClientFor(injector);
    const ownerStamp = categoryHeadOwnerStamp();
    const snapshot = await client?.read(target);
    requireScope();
    const linked = client?.supports(target.sourceId) === true;
    const stamp = linked
        ? (client!.catalogHeadStamp(target) ?? undefined)
        : undefined;
    const isCurrent = () => {
        requireScope();
        const current = categorySelectionClientFor(injector);
        if (
            connection !== sourceConnection() ||
            epoch !== sourceVerificationEpoch() ||
            client !== current ||
            (current?.supports(target.sourceId) === true) !== linked
        )
            return false;
        if (!linked)
            return !snapshot && !current?.mayRequireSelection(target.sourceId);
        const cached = current?.peek(target);
        return !!(
            snapshot &&
            stamp &&
            cached?.etag === snapshot.etag &&
            cached.address.sourceIncarnation ===
                snapshot.address.sourceIncarnation &&
            current?.catalogHeadStamp(target) === stamp
        );
    };
    return isCurrent() ? { snapshot, stamp, ownerStamp, isCurrent } : undefined;
}

/** Category edits do not mutate the old local sidecars. An uninitialized remote
 * selection is not silently adopted/uploaded; continue to use legacy choices. */
export async function linkedCategorySelection(
    injector: Injector,
    target: CategorySelectionTarget
): Promise<CategorySelectionSnapshot | undefined> {
    const snapshot = await categorySelectionClientFor(injector)?.read(target);
    return snapshot && categorySelectionUsesServer(snapshot)
        ? snapshot
        : undefined;
}

export type CategorySelectionSearchTarget = CategorySelectionTarget & {
    provider: 'xtream' | 'm3u';
    section: 'live' | 'movie' | 'series';
};

/** Resolve every requested section before a search can enter the database.
 * Uninitialized sections stay on their local choices; unresolved linked sections
 * reject the query rather than letting unfiltered rows consume the page. */
export async function categorySelectionSearchPolicy(
    injector: Injector,
    targets: readonly CategorySelectionSearchTarget[]
) {
    const client = categorySelectionClientFor(injector);
    if (
        !client ||
        !targets.some((target) => client.mayRequireSelection(target.sourceId))
    )
        return undefined;
    const requireScope = capturePersonalScopeGuard();
    const resolved = await Promise.all(
        targets.map(async (target) => ({
            target,
            snapshot: await client.read(target),
        }))
    );
    requireScope();
    const categorySelections: CategorySelectionSnapshot[] = [];
    const categorySelectionLegacySources: CategorySelectionSearchTarget[] = [];
    for (const { target, snapshot } of resolved) {
        if (snapshot && categorySelectionUsesServer(snapshot))
            categorySelections.push(snapshot);
        else categorySelectionLegacySources.push(target);
    }
    return { categorySelections, categorySelectionLegacySources };
}
