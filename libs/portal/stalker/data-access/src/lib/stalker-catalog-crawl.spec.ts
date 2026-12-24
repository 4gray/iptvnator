import {
    crawlStalkerCatalog,
    StalkerCatalogCrawlOptions,
    StalkerCatalogCrawlPage,
} from './stalker-catalog-crawl';

interface Row {
    id: string;
}

const PAGE_SIZE = 2;

function catalog(total: number): Row[] {
    return Array.from({ length: total }, (_, index) => ({
        id: String(index + 1),
    }));
}

function pageOf(rows: Row[], page: number): StalkerCatalogCrawlPage<Row> {
    return {
        rows: rows.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE),
        totalItems: rows.length,
    };
}

describe('crawlStalkerCatalog', () => {
    let controller: AbortController;
    let waits: number[];
    let stored: Row[][];

    function options(
        overrides: Partial<StalkerCatalogCrawlOptions<Row>>
    ): StalkerCatalogCrawlOptions<Row> {
        return {
            fetchPage: async (page) => pageOf(catalog(5), page),
            rowId: (row) => row.id,
            onPage: (rows) => {
                stored.push(rows);
            },
            signal: controller.signal,
            wait: async (ms) => {
                waits.push(ms);
            },
            random: () => 0.5,
            delayMs: 1000,
            // Floor at the ceiling: a fixed pause unless a test paces itself
            minDelayMs: 1000,
            jitterMs: 400,
            retryDelayMs: 5000,
            ...overrides,
        };
    }

    beforeEach(() => {
        controller = new AbortController();
        waits = [];
        stored = [];
    });

    it('reads one page at a time with a jittered pause between requests', async () => {
        let inFlight = 0;
        let maxInFlight = 0;
        const result = await crawlStalkerCatalog(
            options({
                fetchPage: async (page) => {
                    inFlight += 1;
                    maxInFlight = Math.max(maxInFlight, inFlight);
                    await Promise.resolve();
                    inFlight -= 1;
                    return pageOf(catalog(5), page);
                },
            })
        );

        expect(result).toEqual({
            status: 'complete',
            nextPage: 4,
            loaded: 5,
            total: 5,
        });
        expect(stored.map((rows) => rows.length)).toEqual([2, 2, 1]);
        expect(maxInFlight).toBe(1);
        // No pause before the first request, one before each later page.
        expect(waits).toEqual([1200, 1200]);
    });

    it('reports progress with every stored page', async () => {
        const progress: unknown[] = [];
        await crawlStalkerCatalog(
            options({ onPage: (_rows, state) => void progress.push(state) })
        );

        expect(progress).toEqual([
            { page: 1, loaded: 2, total: 5 },
            { page: 2, loaded: 4, total: 5 },
            { page: 3, loaded: 5, total: 5 },
        ]);
    });

    it('stops at once on a refusal and says where to resume', async () => {
        const refusal = new Error('Authorization failed.');
        const fetchPage = jest.fn(async (page: number) => {
            if (page === 2) {
                throw refusal;
            }
            return pageOf(catalog(5), page);
        });
        const result = await crawlStalkerCatalog(
            options({ fetchPage, isRefusal: (error) => error === refusal })
        );

        expect(result).toEqual({
            status: 'refused',
            nextPage: 2,
            loaded: 2,
            total: 5,
            error: refusal,
        });
        // Not retried: retrying a refusal is how a MAC gets banned.
        expect(fetchPage).toHaveBeenCalledTimes(2);
    });

    it('retries a failed page once after a longer wait, then gives up', async () => {
        let failures = 0;
        const flaky = await crawlStalkerCatalog(
            options({
                fetchPage: async (page) => {
                    if (page === 2 && failures++ === 0) {
                        throw new Error('socket hang up');
                    }
                    return pageOf(catalog(5), page);
                },
            })
        );
        expect(flaky.status).toBe('complete');
        expect(waits).toContain(5000);

        stored = [];
        const dead = await crawlStalkerCatalog(
            options({
                fetchPage: async (page) => {
                    if (page === 2) {
                        throw new Error('socket hang up');
                    }
                    return pageOf(catalog(5), page);
                },
            })
        );
        expect(dead.status).toBe('failed');
        expect(dead.nextPage).toBe(2);
        expect(dead.loaded).toBe(2);
    });

    it('resumes from a later page and keeps counting', async () => {
        const fetchPage = jest.fn(async (page: number) =>
            pageOf(catalog(5), page)
        );
        const result = await crawlStalkerCatalog(
            options({ fetchPage, startPage: 3, alreadyLoaded: 4 })
        );

        expect(fetchPage.mock.calls.map(([page]) => page)).toEqual([3]);
        expect(result).toMatchObject({ status: 'complete', loaded: 5 });
    });

    it('ends when a portal ignores the page number and repeats rows', async () => {
        const fetchPage = jest.fn(async () => ({
            rows: catalog(2),
            totalItems: 100,
        }));
        const result = await crawlStalkerCatalog(options({ fetchPage }));

        expect(result).toMatchObject({ status: 'complete', loaded: 2 });
        expect(fetchPage).toHaveBeenCalledTimes(2);
    });

    it('drops rows without an id and honours the item cap', async () => {
        const result = await crawlStalkerCatalog(
            options({
                fetchPage: async (page) => ({
                    rows: [{ id: `${page}` }, { id: '' }],
                    totalItems: null,
                }),
                rowId: (row) => row.id || null,
                maxItems: 3,
            })
        );

        expect(result).toMatchObject({
            status: 'complete',
            loaded: 3,
            total: null,
        });
        expect(stored.flat().map((row) => row.id)).toEqual(['1', '2', '3']);
    });

    it('idles while paused and returns the resume page when aborted', async () => {
        let paused = true;
        const fetchPage = jest.fn(async (page: number) =>
            pageOf(catalog(5), page)
        );
        const result = await crawlStalkerCatalog(
            options({
                fetchPage,
                isPaused: () => paused,
                pausePollMs: 2000,
                wait: async (ms) => {
                    waits.push(ms);
                    if (waits.length === 2) {
                        paused = false;
                    }
                },
                onPage: (rows) => {
                    stored.push(rows);
                    controller.abort();
                },
            })
        );

        expect(waits.slice(0, 2)).toEqual([2000, 2000]);
        expect(result).toEqual({
            status: 'aborted',
            nextPage: 2,
            loaded: 2,
            total: 5,
        });
        expect(fetchPage).toHaveBeenCalledTimes(1);
    });

    it('treats an aborted request as an abort, not a failure', async () => {
        const result = await crawlStalkerCatalog(
            options({
                fetchPage: async () => {
                    controller.abort();
                    throw new DOMException('Aborted', 'AbortError');
                },
            })
        );

        expect(result.status).toBe('aborted');
        expect(result.nextPage).toBe(1);
    });

    describe('pace', () => {
        /** A clock the fake portal moves by its answer time. */
        function paced(latencies: number[], failing: number[] = []) {
            let clock = 0;
            let request = 0;
            return options({
                minDelayMs: 200,
                random: () => 0,
                now: () => clock,
                fetchPage: async (page) => {
                    const index = request++;
                    clock += latencies[Math.min(index, latencies.length - 1)];
                    if (failing.includes(index)) {
                        throw new Error('blip');
                    }
                    return pageOf(catalog(10), page);
                },
            });
        }

        it('pauses as long as the last page took, within floor and pace limit', async () => {
            await crawlStalkerCatalog(paced([50, 250, 5000, 280]));

            // 50 ms answer: the floor; 5 s answer: the 300 ms limit, since
            // a slow answer is a pause already
            expect(waits).toEqual([200, 250, 300, 280]);
        });

        it('takes a longer pace limit, never above the pause after a retry', async () => {
            await crawlStalkerCatalog({
                ...paced([50, 450, 5000, 300]),
                paceMaxMs: 5000,
            });

            expect(waits).toEqual([200, 450, 1000, 300]);
        });

        it('shrinks the jitter with the pause', async () => {
            await crawlStalkerCatalog({
                ...paced([100]),
                random: () => 1,
            });

            // 200 ms pause: at most 100 ms of jitter, not the 400 allowed
            expect(waits).toEqual([300, 300, 300, 300]);
        });

        it('keeps the fixed pause of the old crawl for a floor above the ceiling', async () => {
            await crawlStalkerCatalog({
                ...paced([100]),
                minDelayMs: Number.POSITIVE_INFINITY,
                random: () => 0.5,
            });

            expect(waits).toEqual([1200, 1200, 1200, 1200]);
        });

        it('reads at the ceiling for a while after a page needed its retry', async () => {
            const result = await crawlStalkerCatalog(paced([100], [1]));

            expect(result.status).toBe('complete');
            // 200 ms, then the retry wait, then the ceiling to the end
            expect(waits).toEqual([200, 5000, 1000, 1000, 1000]);
        });
    });

    it('ends as complete after the page whose handler asks to stop', async () => {
        const result = await crawlStalkerCatalog(
            options({
                onPage: (rows, progress) => {
                    stored.push(rows);
                    return progress.page === 2 ? 'stop' : undefined;
                },
            })
        );

        expect(result).toEqual(
            expect.objectContaining({ status: 'complete', nextPage: 3 })
        );
        expect(stored).toHaveLength(2);
    });
});
