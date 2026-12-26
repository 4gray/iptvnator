import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import type {
    CatalogTitleMatch,
    PlaylistMeta,
    SourceStatus,
} from '@iptvnator/shared/interfaces';
import { keepChosenSourcesChecked } from './source-choice-checks';
import { SourceChoiceService } from './source-choice.service';
import { SourceStatusService } from './source-status.service';

const NOW = Date.UTC(2026, 0, 1, 12);
const MINUTE = 60_000;
const match = (playlistId: string) => ({ playlistId }) as CatalogTitleMatch;

describe('source choice', () => {
    const statuses = signal<Record<string, SourceStatus>>({});
    const ensureChecked = jest.fn();

    beforeEach(() => {
        jest.spyOn(Date, 'now').mockReturnValue(NOW);
        ensureChecked.mockReset();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Store,
                    useValue: {
                        selectSignal: () => () =>
                            Object.keys(statuses()).map(
                                (_id) =>
                                    ({
                                        _id,
                                        url: `http://${_id}.test`,
                                    }) as PlaylistMeta
                            ),
                    },
                },
                {
                    provide: SourceStatusService,
                    useValue: {
                        supportsStatusFilter: true,
                        tracks: () => true,
                        statusOf: ({ _id }: PlaylistMeta) => statuses()[_id],
                        ensureChecked,
                    },
                },
            ],
        });
    });
    afterEach(() => jest.restoreAllMocks());

    const order = (
        ids: string[],
        options?: Parameters<SourceChoiceService['rankOf']>[0]
    ) => {
        const rankOf = TestBed.inject(SourceChoiceService).rankOf(options);
        return ids
            .map((id) => ({ id, rank: rankOf(match(id)) }))
            .filter(({ rank }) => rank !== null)
            .sort(
                (a, b) =>
                    a.rank!.group - b.rank!.group ||
                    a.rank!.order - b.rank!.order
            )
            .map(({ id }) => id);
    };

    it('orders the browsed source, answering ones and unchecked ones, and leaves out the rest', () => {
        statuses.set({
            silent: { reachability: 'bad', reason: 'timeout', checkedAt: NOW },
            expired: { reachability: 'expired', checkedAt: NOW },
            disabled: { reachability: 'bad', reason: 'disabled' },
            unchecked: { reachability: 'unknown' },
            answers: { reachability: 'ok', checkedAt: NOW },
            browsed: { reachability: 'unknown' },
        });
        const ids = Object.keys(statuses());

        expect(order(ids, { currentPlaylistId: 'browsed' })).toEqual([
            'browsed',
            'answers',
            'unchecked',
        ]);
        expect(
            order(ids, { currentPlaylistId: 'browsed', allowUnreachable: true })
        ).toEqual(['browsed', 'answers', 'unchecked', 'silent']);
    });

    it('does not stay in a browsed source that stopped answering', () => {
        statuses.set({
            browsed: { reachability: 'bad', reason: 'network', checkedAt: NOW },
            answers: { reachability: 'ok', checkedAt: NOW },
        });
        expect(
            order(['browsed', 'answers'], {
                currentPlaylistId: 'browsed',
                allowUnreachable: true,
            })
        ).toEqual(['answers', 'browsed']);
    });

    it('lists the titles of a browsed source until it stops answering', () => {
        const choice = TestBed.inject(SourceChoiceService);
        statuses.set({ answers: { reachability: 'ok', checkedAt: NOW } });
        expect(choice.opensIn('browsed')).toBe(true);

        statuses.update((all) => ({
            ...all,
            browsed: { reachability: 'bad', reason: 'network', checkedAt: NOW },
        }));
        expect(choice.opensIn('browsed')).toBe(false);
    });

    it('keeps sources that fail while nothing else answers: the connection may be down', () => {
        statuses.set({
            a: { reachability: 'bad', reason: 'network', checkedAt: NOW },
            earlier: { reachability: 'ok', checkedAt: NOW - 10 * MINUTE },
        });
        expect(order(['a'])).toEqual(['a']);

        // A refusal comes from the server, so the connection works.
        statuses.update((all) => ({
            ...all,
            a: { reachability: 'bad', reason: 'http', checkedAt: NOW },
        }));
        expect(order(['a'])).toEqual([]);
    });

    it('follows a source that starts answering again', () => {
        statuses.set({
            a: { reachability: 'bad', reason: 'timeout', checkedAt: NOW },
            b: { reachability: 'ok', checkedAt: NOW },
        });
        expect(order(['a'])).toEqual([]);
        statuses.update((all) => ({
            ...all,
            a: { reachability: 'ok', checkedAt: NOW },
        }));
        expect(order(['a'])).toEqual(['a']);
    });

    it("reports a failure as the source's own only while another one answers", () => {
        const silent: SourceStatus = {
            reachability: 'bad',
            reason: 'timeout',
            checkedAt: NOW,
        };
        const choice = TestBed.inject(SourceChoiceService);
        statuses.set({ silent });
        expect(choice.knownStatus('silent')).toEqual({
            reachability: 'unknown',
        });
        statuses.set({
            silent,
            answers: { reachability: 'ok', checkedAt: NOW },
        });
        expect(choice.knownStatus('silent')).toBe(silent);
        expect(choice.knownStatus('missing')).toBeUndefined();
    });

    describe('keepChosenSourcesChecked', () => {
        const chosen = signal<CatalogTitleMatch[]>([]);
        const candidates = signal<CatalogTitleMatch[]>([]);
        const checked = () =>
            ensureChecked.mock.calls.map(([{ _id }]) => _id).sort();

        const start = () => {
            TestBed.runInInjectionContext(() =>
                keepChosenSourcesChecked({ chosen, candidates })
            );
            TestBed.tick();
        };

        beforeEach(() => {
            chosen.set([]);
            candidates.set([]);
        });

        it('asks nothing before a match, then only the chosen sources', () => {
            statuses.set({
                a: { reachability: 'unknown' },
                b: { reachability: 'unknown' },
            });
            start();
            expect(ensureChecked).not.toHaveBeenCalled();

            candidates.set([match('a'), match('b')]);
            chosen.set([match('a')]);
            TestBed.tick();
            TestBed.tick();
            expect(checked()).toEqual(['a']);
        });

        it('asks a source passed over for an old failure again, not for a fresh one', () => {
            statuses.set({
                chosen: { reachability: 'ok', checkedAt: NOW },
                old: { reachability: 'bad', checkedAt: NOW - 20 * MINUTE },
                fresh: { reachability: 'bad', checkedAt: NOW - MINUTE },
            });
            candidates.set([match('chosen'), match('old'), match('fresh')]);
            chosen.set([match('chosen')]);
            start();
            TestBed.tick();
            expect(checked()).toEqual(['chosen', 'old']);
        });

        it('asks one source that last answered when all the chosen fail', () => {
            statuses.set({
                a: { reachability: 'bad', checkedAt: NOW },
                earlier: { reachability: 'ok', checkedAt: NOW - 9 * MINUTE },
                latest: { reachability: 'ok', checkedAt: NOW - 5 * MINUTE },
            });
            candidates.set([match('a')]);
            chosen.set([match('a')]);
            start();
            TestBed.tick();
            expect(checked()).toEqual(['a', 'latest']);

            // Offline it fails too; the others do not take their turn.
            statuses.update((all) => ({
                ...all,
                latest: { reachability: 'bad', checkedAt: NOW },
            }));
            TestBed.tick();
            expect(checked()).toEqual(['a', 'latest']);
        });

        it('asks the last answering source when a failure left no chosen title', () => {
            statuses.set({
                a: { reachability: 'bad', reason: 'network', checkedAt: NOW },
                latest: { reachability: 'ok', checkedAt: NOW - MINUTE },
            });
            candidates.set([match('a')]);
            start();
            TestBed.tick();
            expect(checked()).toEqual(['latest']);

            // It fails too: the connection is down, so the title returns.
            statuses.update((all) => ({
                ...all,
                latest: {
                    reachability: 'bad',
                    reason: 'network',
                    checkedAt: NOW,
                },
            }));
            expect(order(['a'])).toEqual(['a']);
        });

        it('asks a failed source again while its copy stays listed', () => {
            jest.useFakeTimers({ now: NOW });
            const passMinutes = (from: number, to: number) => {
                for (let minute = from + 5; minute <= to; minute += 5) {
                    jest.spyOn(Date, 'now').mockReturnValue(
                        NOW + minute * MINUTE
                    );
                    jest.advanceTimersByTime(5 * MINUTE);
                    TestBed.tick();
                }
            };
            try {
                statuses.set({
                    answers: { reachability: 'ok', checkedAt: NOW },
                    failed: { reachability: 'bad', checkedAt: NOW },
                });
                candidates.set([match('answers'), match('failed')]);
                chosen.set([match('answers'), match('failed')]);
                start();
                TestBed.tick();
                expect(checked()).toEqual(['answers', 'failed']);

                passMinutes(0, 15);
                expect(checked()).toEqual(['answers', 'failed']);
                passMinutes(15, 20);
                expect(checked()).toEqual(['answers', 'failed', 'failed']);
            } finally {
                jest.useRealTimers();
            }
        });

        it('asks a failed source again on a page that stays open', () => {
            jest.useFakeTimers({ now: NOW });
            try {
                statuses.set({
                    chosen: { reachability: 'ok', checkedAt: NOW },
                    failed: { reachability: 'bad', checkedAt: NOW },
                });
                candidates.set([match('chosen'), match('failed')]);
                chosen.set([match('chosen')]);
                start();
                TestBed.tick();
                expect(checked()).toEqual(['chosen']);

                jest.spyOn(Date, 'now').mockReturnValue(NOW + 20 * MINUTE);
                jest.advanceTimersByTime(20 * MINUTE);
                TestBed.tick();
                expect(checked()).toEqual(['chosen', 'failed']);
            } finally {
                jest.useRealTimers();
            }
        });
    });
});
