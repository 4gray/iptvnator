import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { COUCH_MODE_CLASS } from '@iptvnator/shared/interfaces';
import { CouchModeService, TV_LAYER_SRC } from './couch-mode.service';

describe('CouchModeService', () => {
    const runtime = { supportsCouchMode: true };
    const couchMode = signal(true);
    const loadSettings = jest.fn(async () => undefined);

    beforeEach(() => {
        runtime.supportsCouchMode = true;
        couchMode.set(true);
        loadSettings.mockClear();
        TestBed.configureTestingModule({
            providers: [
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                {
                    provide: SettingsStore,
                    useValue: { couchMode, loadSettings },
                },
            ],
        });
    });

    afterEach(() => {
        layer()?.remove();
        document.documentElement.classList.remove(COUCH_MODE_CLASS);
    });

    const layer = () =>
        document.querySelector<HTMLScriptElement>(
            `script[src="${TV_LAYER_SRC}"]`
        );
    const active = () =>
        document.documentElement.classList.contains(COUCH_MODE_CLASS);

    async function startAndSettle(event: 'load' | 'error') {
        const started = TestBed.inject(CouchModeService).start();
        await Promise.resolve();
        await Promise.resolve();
        layer()?.dispatchEvent(new Event(event));
        await started;
    }

    it('loads the TV layer in its desktop layout when switched on', async () => {
        const started = TestBed.inject(CouchModeService).start();
        await Promise.resolve();
        await Promise.resolve();

        expect(layer()?.getAttribute('data-layout')).toBe('desktop');
        expect(active()).toBe(true);

        layer()?.dispatchEvent(new Event('load'));
        await started;
        expect(active()).toBe(true);
    });

    it('loads nothing while switched off', async () => {
        couchMode.set(false);

        await TestBed.inject(CouchModeService).start();

        expect(layer()).toBeNull();
        expect(active()).toBe(false);
    });

    it('does nothing where the desktop app cannot support it', async () => {
        runtime.supportsCouchMode = false;

        await TestBed.inject(CouchModeService).start();

        expect(loadSettings).not.toHaveBeenCalled();
        expect(layer()).toBeNull();
    });

    it('stays off when the layer does not load', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation();

        await startAndSettle('error');

        expect(active()).toBe(false);
        expect(layer()).toBeNull();
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });

    it('starts only once', async () => {
        await startAndSettle('load');
        await TestBed.inject(CouchModeService).start();

        expect(
            document.querySelectorAll(`script[src="${TV_LAYER_SRC}"]`)
        ).toHaveLength(1);
    });
});
