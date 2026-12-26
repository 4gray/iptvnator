import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    SourceChoiceService,
    SourceStatusService,
} from '@iptvnator/portal/shared/data-access';
import type { PortalStatusType } from '@iptvnator/portal/xtream/data-access';
import type { SourceStatus } from '@iptvnator/shared/interfaces';
import { keepSourceStatusInStep } from './xtream-source-status-sync';

describe('keepSourceStatusInStep', () => {
    const playlist = { _id: 'demo-a', title: 'Demo A' };
    const recheck = jest.fn();
    const status = signal<SourceStatus>({ reachability: 'ok' });
    const store = {
        playlistId: signal<string | null>('demo-a'),
        portalStatus: signal<PortalStatusType>('unavailable'),
        isPortalStatusKnown: signal(false),
    };

    beforeEach(() => {
        recheck.mockClear();
        status.set({ reachability: 'ok' });
        store.playlistId.set('demo-a');
        store.portalStatus.set('unavailable');
        store.isPortalStatusKnown.set(false);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SourceChoiceService,
                    useValue: {
                        sources: () =>
                            new Map([
                                ['demo-a', { playlist, status: status() }],
                            ]),
                    },
                },
                { provide: SourceStatusService, useValue: { recheck } },
            ],
        });
        TestBed.runInInjectionContext(() => keepSourceStatusInStep(store));
        TestBed.tick();
    });

    function answer(next: PortalStatusType): void {
        store.portalStatus.set(next);
        store.isPortalStatusKnown.set(true);
        TestBed.tick();
    }

    it('waits for the account check', () => {
        expect(recheck).not.toHaveBeenCalled();
    });

    it.each(['unavailable', 'expired', 'inactive'] as const)(
        'asks a source listed as available once when its account is %s',
        (next) => {
            answer(next);
            status.set({ reachability: 'ok', pending: true });
            TestBed.tick();
            expect(recheck).toHaveBeenCalledTimes(1);
            expect(recheck).toHaveBeenCalledWith(playlist);
        }
    );

    it.each([
        ['unavailable', { reachability: 'bad', reason: 'network' }],
        ['expired', { reachability: 'expired' }],
        ['inactive', { reachability: 'bad', reason: 'disabled' }],
    ] as [PortalStatusType, SourceStatus][])(
        'asks nothing when both say %s',
        (next, listed) => {
            status.set(listed);
            answer(next);
            expect(recheck).not.toHaveBeenCalled();
        }
    );

    it.each(['expired', 'inactive'] as const)(
        'asks a source that was only unreachable when its account is %s',
        (next) => {
            status.set({ reachability: 'bad', reason: 'network' });
            answer(next);
            expect(recheck).toHaveBeenCalledTimes(1);
        }
    );

    it('asks a source listed as failing when its account answers', () => {
        status.set({ reachability: 'bad' });
        answer('active');
        expect(recheck).toHaveBeenCalledTimes(1);
    });

    it.each(['ok', 'unknown'] as const)(
        'leaves a source that is %s alone when its account answers',
        (reachability) => {
            status.set({ reachability });
            answer('active');
            expect(recheck).not.toHaveBeenCalled();
        }
    );
});
