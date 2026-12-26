import { TestBed } from '@angular/core/testing';
import type {
    PlaylistMeta,
    StalkerCatalogTypeState,
} from '@iptvnator/shared/interfaces';
import { runDueStalkerCatalogChecks } from './stalker-catalog-auto-check';
import {
    isStalkerCatalogCheckDue,
    STALKER_CATALOG_CHECKS_STORAGE_KEY,
    StalkerCatalogChecksService,
} from './stalker-catalog-checks.service';

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse('2026-12-24T12:00:00.000Z');
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();

const state = (
    type: 'vod' | 'series',
    change: Partial<StalkerCatalogTypeState> = {}
): StalkerCatalogTypeState => ({
    type,
    status: 'complete',
    run: 1,
    nextPage: 1,
    total: 10,
    loaded: 10,
    stored: 10,
    completedAt: ago(2),
    checkedAt: ago(2),
    ...change,
});

describe('StalkerCatalogChecksService', () => {
    let service: StalkerCatalogChecksService;

    beforeEach(() => {
        localStorage.clear();
        TestBed.configureTestingModule({});
        service = TestBed.inject(StalkerCatalogChecksService);
    });

    it('leaves a source on manual checks until an interval is chosen', () => {
        expect(service.record('portal').intervalDays).toBe(0);

        service.setInterval('portal', 3);
        service.setInterval('portal', 2);

        expect(service.record('portal').intervalDays).toBe(3);
        expect(
            JSON.parse(
                localStorage.getItem(STALKER_CATALOG_CHECKS_STORAGE_KEY) ?? ''
            )
        ).toEqual({ portal: { intervalDays: 3 } });
    });

    it('reports what a check found once its last type has ended', () => {
        service.begin('portal');
        expect(service.checking()).toEqual(['portal']);
        service.found('portal', 'vod', 14);
        service.found('portal', 'vod', 0);
        service.ended('portal', 'complete', false);
        expect(service.record('portal').last).toBeUndefined();
        service.found('portal', 'series', 2);
        service.ended('portal', 'complete', true);

        const last = service.record('portal').last;
        expect(last).toMatchObject({
            outcome: 'complete',
            added: { vod: 14, series: 2 },
            scheduled: false,
            seen: false,
        });
        expect(service.checking()).toEqual([]);

        service.markSeen('portal');
        expect(service.record('portal').last?.seen).toBe(true);

        service.dismiss('portal');
        expect(service.record('portal').last).toMatchObject({
            added: { vod: 14, series: 2 },
            seen: true,
            dismissed: true,
        });
    });

    it('ends a check at the first type that fails and names the schedule', () => {
        service.expectScheduled('portal');
        service.begin('portal');
        service.ended('portal', 'failed', false);

        expect(service.record('portal').last).toMatchObject({
            outcome: 'failed',
            scheduled: true,
        });
    });

    it('reports nothing for a pass that is not a check, or a stopped one', () => {
        service.found('portal', 'vod', 5);
        service.ended('portal', 'complete', true);
        service.begin('portal');
        service.cancel('portal');
        service.ended('portal', 'complete', true);

        expect(service.record('portal').last).toBeUndefined();
    });

    it('keeps what an interrupted check had found for the pass that resumes it', () => {
        service.expectScheduled('portal');
        service.begin('portal');
        service.found('portal', 'vod', 4);

        // The app is closed and opened again.
        TestBed.resetTestingModule();
        const reopened = TestBed.inject(StalkerCatalogChecksService);
        reopened.begin('portal', true);
        reopened.found('portal', 'vod', 3);
        reopened.ended('portal', 'complete', true);

        expect(reopened.record('portal')).toEqual({
            intervalDays: 0,
            last: expect.objectContaining({
                outcome: 'complete',
                added: { vod: 7 },
                scheduled: true,
            }),
        });
    });

    it('forgets the schedule and the result with the copy', () => {
        service.setInterval('portal', 1);
        service.setInterval('other', 7);
        service.forget('portal');

        expect(service.record('portal').intervalDays).toBe(0);
        expect(service.record('other').intervalDays).toBe(7);
    });
});

describe('isStalkerCatalogCheckDue', () => {
    const types = [state('vod'), state('series')];

    it('is never due on manual checks or without a finished copy', () => {
        expect(isStalkerCatalogCheckDue({ intervalDays: 0 }, types, NOW)).toBe(
            false
        );
        expect(isStalkerCatalogCheckDue({ intervalDays: 1 }, [], NOW)).toBe(
            false
        );
        expect(
            isStalkerCatalogCheckDue(
                { intervalDays: 1 },
                [state('vod'), state('series', { completedAt: null })],
                NOW
            )
        ).toBe(false);
        expect(
            isStalkerCatalogCheckDue(
                { intervalDays: 1 },
                [state('vod', { status: 'running' }), state('series')],
                NOW
            )
        ).toBe(false);
    });

    it('is due once the interval has passed since the last look', () => {
        expect(isStalkerCatalogCheckDue({ intervalDays: 1 }, types, NOW)).toBe(
            true
        );
        expect(isStalkerCatalogCheckDue({ intervalDays: 3 }, types, NOW)).toBe(
            false
        );
    });

    it('waits one interval after a check that failed', () => {
        const failed = [state('vod', { status: 'failed' }), state('series')];
        const last = {
            at: ago(0.5),
            outcome: 'failed' as const,
            added: {},
            scheduled: true,
            seen: false,
        };

        expect(
            isStalkerCatalogCheckDue({ intervalDays: 1, last }, failed, NOW)
        ).toBe(false);
        expect(
            isStalkerCatalogCheckDue(
                { intervalDays: 1, last: { ...last, at: ago(1.5) } },
                failed,
                NOW
            )
        ).toBe(true);
    });
});

describe('runDueStalkerCatalogChecks', () => {
    const playlist = (id: string) => ({ _id: id }) as PlaylistMeta;

    it('starts only the copies whose schedule is due', async () => {
        const snapshots: Record<string, StalkerCatalogTypeState[]> = {
            due: [state('vod'), state('series')],
            fresh: [
                state('vod', { checkedAt: ago(0.2) }),
                state('series', { checkedAt: ago(0.2) }),
            ],
        };
        const sync = {
            open: jest.fn<Promise<void>, [PlaylistMeta, () => boolean]>(
                async () => undefined
            ),
            snapshot: jest.fn((id: string) =>
                snapshots[id]
                    ? { types: snapshots[id], activeType: null }
                    : null
            ),
            start: jest.fn(async () => undefined),
        };
        const intervals: Record<string, 0 | 1> = { due: 1, fresh: 1 };
        const checks = {
            record: (id: string) => ({ intervalDays: intervals[id] ?? 0 }),
            expectScheduled: jest.fn(),
        };

        await runDueStalkerCatalogChecks(
            sync,
            checks,
            [playlist('due'), playlist('fresh'), playlist('manual')],
            () => true,
            NOW
        );

        expect(sync.open).toHaveBeenCalledTimes(2);
        // An interrupted check may resume, an interrupted first copy not.
        expect(sync.open.mock.calls[0][1]()).toBe(true);
        snapshots['due'] = [
            state('vod'),
            state('series', { completedAt: null }),
        ];
        expect(sync.open.mock.calls[0][1]()).toBe(false);
        expect(checks.expectScheduled).toHaveBeenCalledWith('due');
        expect(sync.start).toHaveBeenCalledTimes(1);
        expect(sync.start).toHaveBeenCalledWith(playlist('due'));
    });

    it('starts nothing once the experiment is switched off during a read', async () => {
        let isEnabled = true;
        const sync = {
            open: jest.fn<Promise<void>, [PlaylistMeta, () => boolean]>(
                async () => {
                    isEnabled = false;
                }
            ),
            snapshot: jest.fn(() => ({
                types: [state('vod'), state('series')],
                activeType: null,
            })),
            start: jest.fn(async () => undefined),
        };
        const checks = {
            record: () => ({ intervalDays: 1 as const }),
            expectScheduled: jest.fn(),
        };

        await runDueStalkerCatalogChecks(
            sync,
            checks,
            [playlist('first'), playlist('second')],
            () => isEnabled,
            NOW
        );

        expect(sync.open).toHaveBeenCalledTimes(1);
        expect(sync.open.mock.calls[0][1]()).toBe(false);
        expect(sync.start).not.toHaveBeenCalled();
    });
});
