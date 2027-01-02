import { provideHttpClient } from '@angular/common/http';
import {
    HttpTestingController,
    provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { PwaAudioRelay } from './pwa-audio-relay';

const BACKEND = 'https://server.example/api';

async function settle(): Promise<void> {
    for (let i = 0; i < 5; i++) await Promise.resolve();
}

describe('PwaAudioRelay', () => {
    let relay: PwaAudioRelay;
    let http: HttpTestingController;

    beforeEach(() => {
        window.__IPTVNATOR_CONFIG__ = { BACKEND_URL: `${BACKEND}/` };
        TestBed.configureTestingModule({
            providers: [provideHttpClient(), provideHttpClientTesting()],
        });
        relay = TestBed.inject(PwaAudioRelay);
        http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => {
        http.verify();
        delete window.__IPTVNATOR_CONFIG__;
    });

    it('asks the server once whether it can convert', async () => {
        const first = relay.isAvailable();
        const second = relay.isAvailable();
        http.expectOne(`${BACKEND}/stream/audio/status`).flush({
            available: true,
            maxConversions: 2,
        });

        expect(await first).toBe(true);
        expect(await second).toBe(true);
    });

    it('treats a server without the route as unavailable and asks again later', async () => {
        const first = relay.isAvailable();
        http.expectOne(`${BACKEND}/stream/audio/status`).flush('', {
            status: 404,
            statusText: 'Not Found',
        });
        expect(await first).toBe(false);

        const second = relay.isAvailable();
        http.expectOne(`${BACKEND}/stream/audio/status`).flush({
            available: false,
        });
        expect(await second).toBe(false);
    });

    it('registers the stream, takes a ticket and returns its play address', async () => {
        const opened = relay.open('https://provider.example/live/1.ts');

        const target = http.expectOne(`${BACKEND}/provider-targets`);
        expect(target.request.body).toEqual({
            url: 'https://provider.example/live/1.ts',
        });
        target.flush({ targetId: 'target-1' });
        await settle();
        const ticket = http.expectOne(`${BACKEND}/stream/audio/tickets`);
        expect(ticket.request.body).toEqual({ targetId: 'target-1' });
        ticket.flush({ ticket: 'a/b' });

        expect(await opened).toBe(`${BACKEND}/stream/audio/play/a%2Fb`);
    });
});
