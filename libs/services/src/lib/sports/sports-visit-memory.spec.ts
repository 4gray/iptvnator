import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import type { SportsGuideResponse } from '@iptvnator/shared/interfaces';
import { SportsGuideService } from './sports-guide.service';
import { SportsVisitMemory } from './sports-visit-memory';

describe('SportsVisitMemory', () => {
    const guide = (rows: number) => ({ rows }) as SportsGuideResponse;

    function setup() {
        const lockVersion = signal(0);
        const labEnabled = signal(true);
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: SportsGuideService,
                    useValue: {
                        lockVersion,
                        labEnabled,
                        epgEnabled: signal(true),
                        offsetMinutes: signal(0),
                    },
                },
            ],
        });
        return { memory: TestBed.inject(SportsVisitMemory), lockVersion };
    }

    it('gives back the answer to the same question only', () => {
        const { memory } = setup();
        memory.remember('today', guide(1));
        expect(memory.recall('today')?.rows).toBe(1);
        expect(memory.recall('tomorrow')).toBeNull();
        // The oldest of more than six questions is dropped.
        for (let i = 0; i < 6; i++) memory.remember('q' + i, guide(i));
        expect(memory.recall('today')).toBeNull();
        expect(memory.recall('q5')?.rows).toBe(5);
    });

    it('lets filtered answers make room first', () => {
        const { memory } = setup();
        memory.remember('today', guide(1));
        for (let i = 0; i < 9; i++) memory.remember('q' + i, guide(i), true);
        expect(memory.recall('today')?.rows).toBe(1);
        expect(memory.recall('q3')).toBeNull();
        expect(memory.recall('q4')?.rows).toBe(4);
    });

    it('keeps nothing across a lock change or a profile switch', () => {
        const { memory, lockVersion } = setup();
        memory.remember('today', guide(1));
        const view = memory.view();
        view.sport = 'hockey';
        expect(memory.view()).toBe(view);
        lockVersion.set(1);
        // An answer from before the lock may name channels now withheld.
        expect(memory.recall('today')).toBeNull();
        expect(memory.view().sport).toBe('');

        memory.remember('today', guide(2));
        memory.saveVisit('Mon', { day: 1, playlistId: 'p', selection: 'all' });
        expect(memory.visitOn('Mon')?.day).toBe(1);
        // Yesterday's "tomorrow" is not today's.
        expect(memory.visitOn('Tue')).toBeNull();
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(memory.recall('today')).toBeNull();
        expect(memory.visitOn('Mon')).toBeNull();
    });

    it('starts afresh each time with the kill switch', () => {
        const { memory } = setup();
        memory.remember('today', guide(1));
        memory.saveVisit('Mon', { day: 1, playlistId: '', selection: 'all' });
        memory.view().sport = 'hockey';
        localStorage.setItem('iptvnator.sportsInstantReturn', 'off');
        try {
            expect(memory.recall('today')).toBeNull();
            expect(memory.visitOn('Mon')).toBeNull();
            expect(memory.view().sport).toBe('');
        } finally {
            localStorage.removeItem('iptvnator.sportsInstantReturn');
        }
    });
});
