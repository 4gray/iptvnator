import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { RuntimeCapabilitiesService, SettingsStore } from '@iptvnator/services';
import { COUCH_MODE_CLASS } from '@iptvnator/shared/interfaces';
import { CouchModeService, TV_LAYER_SRC } from './couch-mode.service';

describe('CouchModeService', () => {
    const runtime = { supportsCouchMode: true };
    const couchMode = signal(true);
    let service: CouchModeService;

    beforeEach(() => {
        runtime.supportsCouchMode = true;
        couchMode.set(true);
        TestBed.configureTestingModule({
            providers: [
                { provide: RuntimeCapabilitiesService, useValue: runtime },
                { provide: SettingsStore, useValue: { couchMode } },
            ],
        });
        service = TestBed.inject(CouchModeService);
    });

    afterEach(() => {
        layers().forEach((script) => script.remove());
        document.documentElement.classList.remove(COUCH_MODE_CLASS);
    });

    const layers = () =>
        Array.from(
            document.querySelectorAll<HTMLScriptElement>(
                `script[src$="/${TV_LAYER_SRC}"]`
            )
        );
    const active = () =>
        document.documentElement.classList.contains(COUCH_MODE_CLASS);

    /** Runs the settings effect, then answers the script load if there is one. */
    async function settle(answer: 'load' | 'error' = 'load') {
        TestBed.tick();
        layers().at(-1)?.dispatchEvent(new Event(answer));
        await new Promise((resolve) => setTimeout(resolve));
    }

    it('loads the TV layer in its desktop layout when switched on', async () => {
        service.start();
        TestBed.tick();

        expect(layers()[0]?.getAttribute('data-layout')).toBe('desktop');
        await settle();
        expect(active()).toBe(true);
        expect(service.isRunning).toBe(true);
    });

    it('looks for the layer beside the application, not under the route', async () => {
        // The packaged build's `<base href="./">` follows the route.
        document.head.insertAdjacentHTML(
            'beforeend',
            '<base id="route-base" href="http://route.test/workspace/settings/">'
        );
        try {
            service.start();
            TestBed.tick();

            expect(layers()[0]?.src).toMatch(/\/tvshell\/tv\.js$/);
            expect(layers()[0]?.src).not.toContain('route.test');
            await settle();
        } finally {
            document.getElementById('route-base')?.remove();
        }
    });

    it('loads nothing while switched off', async () => {
        couchMode.set(false);

        service.start();
        await settle();

        expect(layers()).toHaveLength(0);
        expect(active()).toBe(false);
        expect(service.isRunning).toBe(false);
    });

    it('starts as soon as the setting is switched on', async () => {
        couchMode.set(false);
        service.start();
        await settle();

        couchMode.set(true);
        await settle();

        expect(layers()).toHaveLength(1);
        expect(active()).toBe(true);
    });

    it('keeps running until the app closes once switched off', async () => {
        service.start();
        await settle();

        couchMode.set(false);
        await settle();

        expect(active()).toBe(true);
        expect(service.isRunning).toBe(true);
    });

    it('loads the layer once however often the setting changes', async () => {
        service.start();
        await settle();
        couchMode.set(false);
        await settle();
        couchMode.set(true);
        await settle();
        service.start();
        await settle();

        expect(layers()).toHaveLength(1);
    });

    it('does nothing where the desktop app cannot support it', async () => {
        runtime.supportsCouchMode = false;

        service.start();
        await settle();

        expect(layers()).toHaveLength(0);
    });

    it('stays off when the layer does not load, until switched on again', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation();
        service.start();
        await settle('error');

        expect(active()).toBe(false);
        expect(service.isRunning).toBe(false);
        expect(layers()).toHaveLength(0);
        expect(warn).toHaveBeenCalled();

        couchMode.set(false);
        await settle();
        couchMode.set(true);
        await settle();

        expect(active()).toBe(true);
        warn.mockRestore();
    });
});
