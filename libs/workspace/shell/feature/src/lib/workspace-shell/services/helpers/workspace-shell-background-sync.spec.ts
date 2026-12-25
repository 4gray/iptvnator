import type { StalkerCatalogTypeState } from '@iptvnator/shared/interfaces';
import type { CatalogSyncJob, CatalogSyncView } from '@iptvnator/ui/components';
import {
    buildStalkerBackgroundJob,
    isStalkerCopyInProgress,
    stalkerCopyEnding,
    withBackgroundSync,
} from './workspace-shell-background-sync';

const translate = (key: string, params?: Record<string, string | number>) =>
    params ? `${key} ${JSON.stringify(params)}` : key;

function type(
    patch: Partial<StalkerCatalogTypeState> = {}
): StalkerCatalogTypeState {
    return {
        type: 'vod',
        status: 'running',
        run: 1,
        nextPage: 3,
        total: 200,
        loaded: 50,
        stored: 50,
        completedAt: null,
        ...patch,
    };
}

function job(patch: Partial<Parameters<typeof buildStalkerBackgroundJob>[0]>) {
    return buildStalkerBackgroundJob({
        playlistId: 'portal-2',
        sourceTitle: 'Second Portal',
        types: [type(), type({ type: 'series', status: 'queued', loaded: 0 })],
        activeType: 'vod',
        ending: null,
        runningTitle: 'Second Portal',
        formatTime: (iso) => iso,
        translate,
        formatNumber: String,
        ...patch,
    });
}

describe('background sync of other sources', () => {
    it('tells a copy in progress from one that rests', () => {
        expect(isStalkerCopyInProgress([type()])).toBe(true);
        expect(isStalkerCopyInProgress([type({ status: 'queued' })])).toBe(
            true
        );
        expect(isStalkerCopyInProgress([type({ status: 'stopped' })])).toBe(
            false
        );
        expect(isStalkerCopyInProgress([])).toBe(false);
    });

    it('reports only endings the user did not cause', () => {
        expect(stalkerCopyEnding([type({ status: 'complete' })])).toBe('done');
        expect(
            stalkerCopyEnding([
                type({ status: 'complete' }),
                type({ type: 'series', status: 'refused' }),
            ])
        ).toBe('trouble');
        expect(stalkerCopyEnding([type({ status: 'failed' })])).toBe('trouble');
        expect(stalkerCopyEnding([type({ status: 'stopped' })])).toBeNull();
        // Removed: no state is left.
        expect(stalkerCopyEnding([])).toBeNull();
    });

    it('describes the type being read and the overall progress', () => {
        expect(job({})).toEqual({
            id: 'portal-2',
            title: 'Second Portal',
            tag: 'Stalker',
            state: 'running',
            // 25% of movies, series not started: half of that overall.
            percent: 13,
            detail: expect.stringContaining('"current":"50","total":"200"'),
            stopLabel:
                'WORKSPACE.SHELL.CATALOG_SYNC_STOP_SOURCE {"name":"Second Portal"}',
        });
    });

    it('names the source a waiting copy starts after', () => {
        const waiting = job({
            types: [type({ status: 'queued' })],
            activeType: null,
            runningTitle: 'First Portal',
        });
        expect(waiting).toMatchObject({
            state: 'queued',
            percent: null,
            detail: 'WORKSPACE.SHELL.CATALOG_SYNC_WAITING_FOR {"name":"First Portal"}',
        });
        expect(waiting.stopLabel).toBeDefined();
        expect(
            job({
                types: [type({ status: 'queued' })],
                activeType: null,
                runningTitle: null,
            }).detail
        ).toBe('WORKSPACE.SHELL.CATALOG_SYNC_QUEUED');
    });

    it('keeps an ended copy as a line without Stop', () => {
        const done = job({
            types: [type({ status: 'complete' })],
            ending: 'done',
        });
        expect(done).toMatchObject({
            state: 'done',
            detail: 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_SAVED',
        });
        expect(done.stopLabel).toBeUndefined();

        const refused = job({
            types: [type({ status: 'refused' })],
            ending: 'trouble',
        });
        expect(refused).toMatchObject({
            state: 'trouble',
            detail: 'WORKSPACE.SHELL.CATALOG_SYNC_LOCAL_REFUSED',
        });
        expect(refused.stopLabel).toBeUndefined();
    });

    describe('in the header button', () => {
        const running = job({}) as CatalogSyncJob;
        const waiting = job({
            playlistId: 'portal-3',
            types: [type({ status: 'queued' })],
            activeType: null,
        });
        const resting: CatalogSyncView = {
            state: 'idle',
            title: 'Demo Xtream',
            status: 'Synced',
            ariaLabel: 'Catalog sync',
            percent: 100,
            rows: [],
            actionLabel: 'Refresh',
        };

        it('changes nothing without other sources', () => {
            expect(withBackgroundSync(resting, [], translate)).toBe(resting);
            expect(withBackgroundSync(null, [], translate)).toBeNull();
        });

        it('exists for them alone away from any source', () => {
            expect(withBackgroundSync(null, [running], translate)).toEqual({
                state: 'syncing',
                title: 'WORKSPACE.SHELL.CATALOG_SYNC_BACKGROUND_TITLE',
                status: '',
                ariaLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_ARIA {"percent":13}',
                percent: 13,
                rows: [],
                jobs: [running],
                activity: { state: 'syncing', percent: 13, count: 1 },
                attention: false,
                stopAllLabel: undefined,
            });
        });

        it('marks the button when a copy of another source is in trouble', () => {
            const trouble = { ...running, state: 'trouble' as const };
            expect(
                withBackgroundSync(null, [trouble], translate)?.attention
            ).toBe(true);
        });

        it('keeps the panel of a resting source and adds a ring', () => {
            const view = withBackgroundSync(
                resting,
                [running, waiting],
                translate
            );
            expect(view).toMatchObject({
                state: 'idle',
                title: 'Demo Xtream',
                actionLabel: 'Refresh',
                ariaLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_ARIA {"percent":13}',
                jobsTitle: 'WORKSPACE.SHELL.CATALOG_SYNC_OTHER_SOURCES',
                stopAllLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_STOP_ALL',
                activity: { state: 'syncing', percent: 13, count: 2 },
            });
        });

        it('counts the sync of the source on screen too', () => {
            const view = withBackgroundSync(
                { ...resting, state: 'syncing', percent: 53 },
                [running],
                translate
            );
            expect(view?.activity).toEqual({
                state: 'syncing',
                percent: 33,
                count: 2,
            });
            expect(view?.stopAllLabel).toBeDefined();
            // The name follows the ring, not the open source alone.
            expect(view?.ariaLabel).toBe(
                'WORKSPACE.SHELL.CATALOG_SYNC_ARIA {"percent":33}'
            );
        });

        it('shows a check for a copy that ended elsewhere', () => {
            const done = job({
                types: [type({ status: 'complete' })],
                ending: 'done',
            });
            expect(withBackgroundSync(null, [done], translate)).toMatchObject({
                state: 'done',
                title: 'WORKSPACE.SHELL.CATALOG_SYNC_BACKGROUND_TITLE',
                ariaLabel: 'WORKSPACE.SHELL.CATALOG_SYNC_BACKGROUND_TITLE',
                activity: { state: 'done', percent: null, count: 0 },
            });
            const trouble = job({
                types: [type({ status: 'failed' })],
                ending: 'trouble',
            });
            expect(
                withBackgroundSync(resting, [trouble], translate)?.activity
            ).toEqual({ state: 'idle', percent: null, count: 0 });
            expect(
                withBackgroundSync(resting, [trouble], translate)?.ariaLabel
            ).toBe('Catalog sync');
        });
    });
});
