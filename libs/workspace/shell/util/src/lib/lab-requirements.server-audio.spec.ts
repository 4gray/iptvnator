import { TestBed } from '@angular/core/testing';
import { AUDIO_RELAY } from '@iptvnator/services/audio-relay';
import { LAB_REQUIREMENT_CHECKS } from './lab-requirements';

function check(relay: unknown): () => string {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
        providers: [{ provide: AUDIO_RELAY, useValue: relay }],
    });
    return TestBed.runInInjectionContext(() =>
        LAB_REQUIREMENT_CHECKS['server-audio']()
    );
}

async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('requirement of the server audio lab', () => {
    it('is unavailable where no server can relay', () => {
        expect(check(null)()).toBe('unavailable');
    });

    it('is ready once the server reports FFmpeg', async () => {
        const status = check({ isAvailable: async () => true });
        expect(status()).toBe('unavailable');

        await settle();

        expect(status()).toBe('ok');
    });

    it('stays unavailable when the server has no FFmpeg or does not answer', async () => {
        const without = check({ isAvailable: async () => false });
        await settle();
        expect(without()).toBe('unavailable');

        const silent = check({
            isAvailable: () => Promise.reject(new Error('offline')),
        });
        await settle();
        expect(silent()).toBe('unavailable');
    });
});
