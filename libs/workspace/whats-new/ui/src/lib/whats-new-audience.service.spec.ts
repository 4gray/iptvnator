import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Store } from '@ngrx/store';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { WhatsNewAudienceService } from './whats-new-audience.service';

describe('WhatsNewAudienceService', () => {
    it('follows the app and the sources on this device', () => {
        const playlists = signal<object[]>([{ _id: 'm3u' }]);
        TestBed.configureTestingModule({
            providers: [
                { provide: Store, useValue: { selectSignal: () => playlists } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
            ],
        });
        const { audience } = TestBed.inject(WhatsNewAudienceService);
        expect(audience()).toEqual({ desktop: true, hasXtream: false });

        playlists.set([
            {
                _id: 'xtream',
                serverUrl: 'http://tv.example',
                username: 'demo-user',
                password: 'demo-pass',
            },
        ]);
        expect(audience().hasXtream).toBe(true);
    });
});
