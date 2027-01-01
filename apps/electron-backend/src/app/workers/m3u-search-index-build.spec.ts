import type BetterSqlite3 from 'better-sqlite3';
import type { M3uSearchIndexStep } from '../database/operations/m3u-search-index-build.operations';
import { createM3uSearchIndexBuildScheduler } from './m3u-search-index-build';

describe('M3U search index build scheduler', () => {
    const sqlite = {} as BetterSqlite3.Database;

    function harness(steps: M3uSearchIndexStep[][], enabled = true) {
        const timers: Array<{ callback: () => void; ms: number }> = [];
        const passes: number[] = [];
        const log: string[] = [];
        let yields = 0;
        const scheduler = createM3uSearchIndexBuildScheduler({
            getSqlite: async () => sqlite,
            step: () => {
                const pass = steps[passes.length - 1];
                const next = pass.shift();
                if (next === undefined) {
                    throw new Error('database is locked');
                }
                return next;
            },
            delayMs: 2_000,
            setTimer: (callback, ms) => {
                const timer = { callback, ms };
                timers.push(timer);
                return timer;
            },
            clearTimer: (timer) => {
                timers.splice(timers.indexOf(timer as (typeof timers)[0]), 1);
            },
            yieldToRequests: async () => {
                yields += 1;
            },
            enabled: () => enabled,
            log: (message) => log.push(message),
        });
        const fire = () => {
            const timer = timers.shift();
            passes.push(passes.length);
            timer?.callback();
        };
        return { fire, log, passes, scheduler, timers, yields: () => yields };
    }

    it('waits for the signals to stop, then steps until idle', async () => {
        const { fire, scheduler, timers, yields } = harness([
            ['pending', 'pending', 'idle'],
        ]);
        scheduler.schedule();
        scheduler.schedule();
        scheduler.schedule();
        expect(timers.map((timer) => timer.ms)).toEqual([2_000]);
        fire();
        await scheduler.idle();
        expect(yields()).toBe(2);
        expect(timers).toEqual([]);
    });

    it('runs another pass for a signal that arrives during one', async () => {
        const steps: M3uSearchIndexStep[][] = [['pending', 'idle'], ['idle']];
        const { fire, passes, scheduler, timers } = harness(steps);
        scheduler.schedule();
        fire();
        scheduler.schedule();
        expect(timers).toEqual([]);
        await new Promise((resolve) => setImmediate(resolve));
        expect(timers.length).toBe(1);
        fire();
        await scheduler.idle();
        expect(passes.length).toBe(2);
    });

    it('logs a failed step without its details and can be scheduled again', async () => {
        const { fire, log, scheduler, timers } = harness([[], ['idle']]);
        scheduler.schedule();
        fire();
        await scheduler.idle();
        expect(log).toEqual([
            '[DB Worker] M3U search index build stopped: database is locked',
        ]);
        scheduler.schedule();
        expect(timers.length).toBe(1);
    });

    it('does nothing when the index is switched off', () => {
        const { scheduler, timers } = harness([['idle']], false);
        scheduler.schedule();
        expect(timers).toEqual([]);
    });
});
