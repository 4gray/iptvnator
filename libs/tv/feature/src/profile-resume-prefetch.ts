import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import {
    ResumePrefetch,
    ResumeArtworkMemory,
    resumePrefetchTrace,
    activitySourceSetKey,
    tvLibraryReadOptimizations,
    validResumePrefetchGrant,
    warmableResumeSource,
    sameActivitySource,
    type ResumePrefetchContext,
    type ResumePrefetchEligibility,
    type UserDataStorage,
} from '@iptvnator/tv/data-access';
import type { ServerProfileList } from '@iptvnator/shared/interfaces/profiles';
import type { Source, UserData } from '@iptvnator/tv/util';
import { initialResumeDemand } from './continue-watching-rail';

export type VerifiedResumeSelection = { id: string; revision: number };
type PrefetchHandle = Pick<
    ResumePrefetch,
    'take' | 'discard' | 'settled' | 'ready'
>;
type Started = {
    eligibility: ResumePrefetchEligibility;
    handle: PrefetchHandle;
};

/** A volatile cold-picker lane. It never exposes a profile page until its normal verified selection owns the view. */
export class ProfileResumePrefetch {
    private controller?: AbortController;
    private metadataReady?: Promise<void>;
    private pages = new Map<string, Started>();
    private selected?: VerifiedResumeSelection;
    private claimed = false;
    private claimedArtwork?: PrefetchHandle;
    private artworkMemory = new ResumeArtworkMemory();
    private artworkGrant?: string;
    constructor(
        private create = (
            context: ResumePrefetchContext,
            current: () => ResumePrefetchContext | undefined
        ) =>
            new ResumePrefetch(
                context,
                current,
                initialResumeDemand,
                undefined,
                this.artworkMemory
            ) as PrefetchHandle
    ) {}
    discard() {
        this.controller?.abort();
        this.claimedArtwork?.discard();
        this.claimedArtwork = undefined;
        this.metadataReady = undefined;
        for (const { handle } of this.pages.values()) handle.discard();
        this.pages.clear();
        this.selected = undefined;
        this.claimed = false;
    }
    async prepare(
        storage: Pick<UserDataStorage, 'readResumePrefetchEligibility'>,
        list: ServerProfileList,
        current: () => UserData,
        listCurrent: () => boolean
    ) {
        this.discard();
        const data = current();
        const library = data.library;
        const source = warmableResumeSource(data);
        const grant = validResumePrefetchGrant(library);
        this.checkArtworkGrant(grant?.generation);
        if (
            !tvLibraryReadOptimizations() ||
            !library ||
            !grant ||
            !source ||
            !list.enabled ||
            !listCurrent()
        ) {
            resumePrefetchTrace('prepare-ineligible');
            return;
        }
        resumePrefetchTrace('prepare-start');
        const controller = new AbortController();
        this.controller = controller;
        const stillCurrent = () =>
            !controller.signal.aborted &&
            tvLibraryReadOptimizations() &&
            listCurrent() &&
            current().activeId === source.id &&
            sameActivitySource(current(), source) &&
            validResumePrefetchGrant(current().library)?.generation ===
                grant.generation;
        this.metadataReady = storage
            .readResumePrefetchEligibility(
                library,
                list,
                controller.signal,
                stillCurrent
            )
            .then((eligible) => {
                if (!stillCurrent()) return;
                resumePrefetchTrace('eligibility-count', eligible.length);
                for (const entry of eligible) {
                    if (this.selected && !this.matches(entry, this.selected))
                        continue;
                    const context = { eligibility: entry, library, source };
                    const live = () =>
                        stillCurrent() &&
                        (!this.selected || this.matches(entry, this.selected))
                            ? { ...context, library: current().library! }
                            : undefined;
                    this.pages.set(entry.profileId, {
                        eligibility: entry,
                        handle: this.create(context, live),
                    });
                }
            })
            .catch(() => resumePrefetchTrace('eligibility-failed'));
        await this.metadataReady;
        if (!stillCurrent()) return;
        await Promise.all(
            Array.from(this.pages.values(), ({ handle }) => handle.ready())
        ).catch(() => resumePrefetchTrace('eligibility-failed'));
    }
    checkArtworkGrant(generation?: string) {
        if (this.artworkGrant !== generation) this.artworkMemory.clear();
        this.artworkGrant = generation;
    }
    private matches(
        entry: ResumePrefetchEligibility,
        selected: VerifiedResumeSelection
    ) {
        return (
            entry.profileId === selected.id &&
            entry.profilesRevision === selected.revision
        );
    }
    accept(selected?: VerifiedResumeSelection) {
        if (!selected) {
            resumePrefetchTrace('selection-no-receipt');
            this.discard();
            return;
        }
        this.selected = selected;
        resumePrefetchTrace('selection-receipt');
        for (const [id, page] of this.pages) {
            if (!this.matches(page.eligibility, selected)) {
                page.handle.discard();
                this.pages.delete(id);
            }
        }
    }
    async take(source: Source, current: () => UserData, signal: AbortSignal) {
        const selected = this.selected;
        const controller = this.controller;
        if (
            !selected ||
            this.claimed ||
            current().activeId !== source.id ||
            signal.aborted
        ) {
            resumePrefetchTrace('claim-miss');
            return;
        }
        this.claimed = true;
        const cancel = () => {
            if (controller === this.controller) this.discard();
        };
        signal.addEventListener('abort', cancel);
        try {
            if (!this.pages.has(selected.id) && this.metadataReady) {
                resumePrefetchTrace('claim-wait-metadata');
                await this.metadataReady;
            }
            if (
                signal.aborted ||
                controller !== this.controller ||
                this.selected !== selected
            )
                return;
            const page = this.pages.get(selected.id);
            if (!page || !this.matches(page.eligibility, selected)) {
                resumePrefetchTrace('claim-miss');
                return;
            }
            this.pages.delete(selected.id);
            let continuation: Awaited<ReturnType<PrefetchHandle['take']>> =
                undefined;
            try {
                const value = (continuation = await page.handle.take(
                    current,
                    signal
                ));
                if (value)
                    resumePrefetchTrace(
                        'claim-page',
                        value.entries.length,
                        value.artwork?.size
                    );
                else resumePrefetchTrace('claim-miss');
                return value;
            } finally {
                if (continuation?.artworkContinuation) {
                    this.claimedArtwork = page.handle;
                    // Keep final poster metadata until selected subscription or view retirement.
                } else page.handle.discard();
            }
        } finally {
            signal.removeEventListener('abort', cancel);
        }
    }
}

const STARTUP_MAX_MS = 5000;
export function useProfileResumePrefetch(options: {
    storage: UserDataStorage;
    list?: ServerProfileList;
    current: () => UserData;
    startup: boolean;
    pickerOpen: boolean;
    ready: boolean;
}) {
    const pool = useRef(new ProfileResumePrefetch());
    const latest = useRef(options);
    latest.current = options;
    const mounted = useRef(Date.now());
    const [settled, setSettled] = useState<ServerProfileList>();
    const list = options.list;
    const data = options.current();
    const grant = validResumePrefetchGrant(data.library);
    const source = warmableResumeSource(data);
    const sourceKey = activitySourceSetKey(source ? [source] : []);
    pool.current.checkArtworkGrant(grant?.generation);
    const canPrepare = !!(
        tvLibraryReadOptimizations() &&
        list &&
        options.pickerOpen &&
        options.ready &&
        grant &&
        source
    );
    const preparing = !!(
        canPrepare &&
        list !== settled &&
        options.startup &&
        Date.now() - mounted.current < STARTUP_MAX_MS
    );
    useEffect(() => () => pool.current.discard(), []);
    useLayoutEffect(() => {
        if (!list || !grant || !source || !options.ready) {
            pool.current.discard();
            return;
        }
        if (!canPrepare) return;
        const owner = pool.current;
        let cancelled = false;
        const finish = () => {
            if (!cancelled) setSettled(list);
        };
        const timer = setTimeout(
            finish,
            Math.max(0, STARTUP_MAX_MS - (Date.now() - mounted.current))
        );
        void owner
            .prepare(
                options.storage,
                list,
                () => latest.current.current(),
                () => latest.current.list === list
            )
            .finally(() => {
                clearTimeout(timer);
                finish();
            });
        return () => {
            cancelled = true;
            clearTimeout(timer);
            // Picker closure after verified selection cannot retire its in-flight claim.
        };
    }, [list, options.ready, options.pickerOpen, grant?.generation, sourceKey]);
    return { pool: pool.current, preparing };
}
