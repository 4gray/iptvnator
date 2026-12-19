import type { DestroyRef } from '@angular/core';
import { NavigationEnd, NavigationStart, type Router } from '@angular/router';
import { BehaviorSubject, Subject } from 'rxjs';
import { warmPlayerChunk } from './warm-player-chunk';

describe('warmPlayerChunk', () => {
    function setup(
        load = jest.fn(() => Promise.resolve()),
        navigated = false,
        initialSources = true
    ) {
        const events = new Subject<unknown>();
        const hasSources = new BehaviorSubject(initialSources);
        const destroyed = new Subject<void>();
        const destroyRef: DestroyRef = {
            get destroyed() {
                return destroyed.closed;
            },
            onDestroy: (callback) => {
                const subscription = destroyed.subscribe(callback);
                return () => subscription.unsubscribe();
            },
        };
        const scheduled: Array<() => void> = [];
        warmPlayerChunk(
            { events, navigated } as unknown as Pick<
                Router,
                'events' | 'navigated'
            >,
            hasSources,
            destroyRef,
            load,
            (run) => scheduled.push(run)
        );
        return { events, hasSources, destroyed, scheduled, load };
    }

    it('loads the players once, after the first screen has rendered', () => {
        const { events, scheduled, load } = setup();

        events.next(new NavigationStart(1, '/workspace'));
        expect(scheduled).toHaveLength(0);

        events.next(new NavigationEnd(1, '/workspace', '/workspace/dashboard'));
        events.next(
            new NavigationEnd(2, '/workspace/sources', '/workspace/sources')
        );
        expect(scheduled).toHaveLength(1);
        expect(load).not.toHaveBeenCalled();

        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('warms at once when the first navigation is already over', () => {
        const { events, scheduled, load } = setup(undefined, true);
        expect(scheduled).toHaveLength(1);

        events.next(
            new NavigationEnd(2, '/workspace/sources', '/workspace/sources')
        );
        expect(scheduled).toHaveLength(1);
        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('schedules no downloads on an empty workspace until a source arrives', () => {
        const { events, hasSources, scheduled, load } = setup(
            undefined,
            false,
            false
        );

        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        expect(scheduled).toHaveLength(0);
        hasSources.next(true);
        hasSources.next(false);
        hasSources.next(true);
        expect(scheduled).toHaveLength(1);

        scheduled[0]();
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('skips an already scheduled warm-up after the shell is destroyed', () => {
        const { destroyed, scheduled, load } = setup(undefined, true);

        destroyed.next();
        destroyed.unsubscribe();
        scheduled[0]();

        expect(load).not.toHaveBeenCalled();
    });

    it('leaves a failed warm-up to the route that needs the players', async () => {
        const load = jest.fn(() => Promise.reject(new Error('offline')));
        const { events, scheduled } = setup(load);

        events.next(new NavigationEnd(1, '/', '/workspace/dashboard'));
        expect(() => scheduled[0]()).not.toThrow();
        await Promise.resolve();
        expect(load).toHaveBeenCalledTimes(1);
    });
});
