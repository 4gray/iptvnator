import {
    createEnvironmentInjector,
    EnvironmentInjector,
    runInInjectionContext,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import {
    type SourcePlaybackStatus,
    SourcePlaybackStatusService,
} from './source-playback-status.service';

describe('SourcePlaybackStatusService', () => {
    it('restores the previous player result when the newer player closes', () => {
        const service = TestBed.inject(SourcePlaybackStatusService);
        const first = signal<SourcePlaybackStatus | null>({
            playlistId: 'one',
            result: 'started',
        });
        TestBed.runInInjectionContext(() => service.track(first));
        TestBed.tick();
        expect(service.statusOf('one')).toBe('started');

        const second = createEnvironmentInjector(
            [],
            TestBed.inject(EnvironmentInjector)
        );
        try {
            runInInjectionContext(second, () =>
                service.track(() => ({ playlistId: 'one', result: 'failed' }))
            );
            TestBed.tick();
            expect(service.statusOf('one')).toBe('failed');

            // Another position update from the first player keeps its result.
            first.set({ playlistId: 'one', result: 'started' });
            TestBed.tick();
            expect(service.statusOf('one')).toBe('failed');
        } finally {
            second.destroy();
        }
        expect(service.statusOf('one')).toBe('started');

        first.set({ playlistId: 'two', result: 'failed' });
        TestBed.tick();
        expect(service.statusOf('one')).toBeUndefined();
        expect(service.statusOf('two')).toBe('failed');
        first.set(null);
        TestBed.tick();
        expect(service.statusOf('two')).toBeUndefined();
    });
});
