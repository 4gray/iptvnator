import { useEffect, useRef, useState } from 'preact/hooks';
import {
    ResumePrefetch,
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
    private pages = new Map<string, Started>();
    private selected?: VerifiedResumeSelection;
    private claimed = false;
    constructor(
        private create = (
            context: ResumePrefetchContext,
            current: () => ResumePrefetchContext | undefined
        ) =>
            new ResumePrefetch(
                context,
                current,
                initialResumeDemand
            ) as PrefetchHandle
    ) {}
    discard() {
        this.controller?.abort();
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
        if (
            !tvLibraryReadOptimizations() ||
            !library ||
            !grant ||
            !source ||
            !list.enabled ||
            !listCurrent()
        )
            return;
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
        try {
            const eligible = await storage.readResumePrefetchEligibility(
                library,
                list,
                controller.signal,
                stillCurrent
            );
            if (!stillCurrent() || this.claimed) return;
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
            await Promise.all(
                Array.from(this.pages.values(), ({ handle }) => handle.ready())
            );
        } catch {
            /* Failure falls back to ordinary selected preview. */
        }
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
            this.discard();
            return;
        }
        this.selected = selected;
        for (const [id, page] of this.pages) {
            if (!this.matches(page.eligibility, selected)) {
                page.handle.discard();
                this.pages.delete(id);
            }
        }
    }
    async take(source: Source, current: () => UserData, signal: AbortSignal) {
        const selected = this.selected;
        if (!selected || current().activeId !== source.id || signal.aborted)
            return;
        this.claimed = true;
        const page = this.pages.get(selected.id);
        if (!page || !this.matches(page.eligibility, selected)) return;
        if (!page.handle.settled()) {
            this.discard();
            return;
        }
        this.pages.delete(selected.id);
        try {
            return await page.handle.take(current, signal);
        } finally {
            page.handle.discard();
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
    const canPrepare = !!(
        tvLibraryReadOptimizations() &&
        list &&
        options.pickerOpen &&
        options.ready &&
        validResumePrefetchGrant(data.library) &&
        warmableResumeSource(data)
    );
    const preparing = !!(
        canPrepare &&
        list !== settled &&
        options.startup &&
        Date.now() - mounted.current < STARTUP_MAX_MS
    );
    useEffect(() => {
        if (!list || !canPrepare || (options.startup && !preparing)) return;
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
            owner.discard();
        };
    }, [list, options.ready]);
    return { pool: pool.current, preparing };
}
