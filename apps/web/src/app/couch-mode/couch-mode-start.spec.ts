import { Injector, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { startCouchMode } from './couch-mode-start';
import { CouchModeService } from './couch-mode.service';

describe('startCouchMode', () => {
    const runtime = { supportsCouchMode: true };
    const couchMode = signal(false);
    const service = { start: jest.fn() };

    beforeEach(() => {
        runtime.supportsCouchMode = true;
        couchMode.set(false);
        service.start.mockClear();
        TestBed.configureTestingModule({
            providers: [
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: SettingsStore, useValue: { couchMode } },
                { provide: CouchModeService, useValue: service },
            ],
        });
    });

    async function settle() {
        TestBed.tick();
        await new Promise((resolve) => setTimeout(resolve));
    }

    it('loads nothing while the setting is off', async () => {
        startCouchMode(TestBed.inject(Injector));
        await settle();

        expect(service.start).not.toHaveBeenCalled();
    });

    it('starts the couch mode once the setting is saved on', async () => {
        startCouchMode(TestBed.inject(Injector));
        await settle();

        couchMode.set(true);
        await settle();
        couchMode.set(false);
        couchMode.set(true);
        await settle();

        expect(service.start).toHaveBeenCalledTimes(1);
    });

    it('does nothing where the couch mode is not supported', async () => {
        runtime.supportsCouchMode = false;
        couchMode.set(true);

        startCouchMode(TestBed.inject(Injector));
        await settle();

        expect(service.start).not.toHaveBeenCalled();
    });
});
