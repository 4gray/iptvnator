import { Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { MatDialog } from '@angular/material/dialog';
import { NavigationEnd, Router } from '@angular/router';
import { MockStore, provideMockStore } from '@ngrx/store/testing';
import { TranslateModule } from '@ngx-translate/core';
import {
    selectAllPlaylistsMeta,
    selectPlaylistsLoadingFlag,
} from '@iptvnator/m3u-state';
import { PORTAL_EXTERNAL_PLAYBACK } from '@iptvnator/portal/shared/util';
import { ParentalLockService } from '@iptvnator/services';
import type { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import { PwaUpdateService } from '@iptvnator/workspace/runtime/data-access';
import { Subject } from 'rxjs';
import { AppConfig } from '../../environments/environment';
import { WhatsNewHostComponent } from './whats-new-host.component';
import {
    pendingWhatsNewVersion,
    WhatsNewPanelComponent,
} from './whats-new-panel.component';

describe('pendingWhatsNewVersion', () => {
    it.each([
        ['0.27.0', null, '0.27'],
        ['0.27.1', '0.26', '0.27'],
        ['0.27.1', '0.27', null],
        ['0.27.0', '0.28', null],
        ['0.28.0', 'junk', '0.28'],
        ['0.27.1-nightly.20270101.1', null, null],
        ['junk', null, null],
    ])('%s after %s gives %s', (version, seen, expected) => {
        expect(pendingWhatsNewVersion(version, seen)).toBe(expected);
    });
});

describe('WhatsNewHostComponent', () => {
    let fixture: ComponentFixture<WhatsNewHostComponent>;
    let store: MockStore;
    const events = new Subject<unknown>();
    const session = signal<object | null>(null);
    const external = signal<object | null>(null);
    const forced = signal(false);
    const notice = signal<string | null>(null);
    const finished = jest.fn();
    const source = { _id: 'demo', title: 'Demo' } as PlaylistMeta;

    beforeEach(() => {
        finished.mockReset();
        session.set(null);
        external.set(null);
        forced.set(false);
        notice.set(null);
        TestBed.configureTestingModule({
            imports: [WhatsNewHostComponent, TranslateModule.forRoot()],
            providers: [
                provideMockStore(),
                {
                    provide: Router,
                    useValue: { url: '/workspace/dashboard', events },
                },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                { provide: MiniPlayerService, useValue: { session } },
                { provide: ParentalLockService, useValue: { forced } },
                { provide: PwaUpdateService, useValue: { notice } },
                {
                    provide: PORTAL_EXTERNAL_PLAYBACK,
                    useValue: { visibleSession: external },
                },
            ],
        });
        store = TestBed.inject(MockStore);
    });

    afterEach(() => store.resetSelectors());

    function render(version = '0.27.0', playlists = [source], loaded = true) {
        store.overrideSelector(selectAllPlaylistsMeta, playlists);
        store.overrideSelector(selectPlaylistsLoadingFlag, loaded);
        fixture = TestBed.createComponent(WhatsNewHostComponent);
        fixture.componentRef.setInput('version', version);
        fixture.componentInstance.finished.subscribe(finished);
        fixture.detectChanges();
        fixture.detectChanges();
    }

    function shown(): boolean {
        fixture.detectChanges();
        return !!fixture.nativeElement.querySelector(
            '[data-test-id="whats-new-card"]'
        );
    }

    const navigate = (url: string) =>
        events.next(new NavigationEnd(1, url, url));

    it('shows the card after an update and finishes when it is closed', () => {
        render();
        expect(shown()).toBe(true);
        expect(finished).not.toHaveBeenCalled();

        fixture.nativeElement
            .querySelector('[data-test-id="whats-new-close"]')
            .click();
        expect(finished).toHaveBeenCalledTimes(1);
    });

    it('skips the card for good on a first start', () => {
        render('0.27.0', []);
        expect(shown()).toBe(false);
        expect(finished).toHaveBeenCalledTimes(1);
    });

    it('skips a version without cards', () => {
        render('0.26.0');
        expect(shown()).toBe(false);
        expect(finished).toHaveBeenCalledTimes(1);
    });

    it('waits until the sources are read', () => {
        render('0.27.0', [], false);
        expect(shown()).toBe(false);
        expect(finished).not.toHaveBeenCalled();

        store.overrideSelector(selectAllPlaylistsMeta, [source]);
        store.overrideSelector(selectPlaylistsLoadingFlag, true);
        store.refreshState();
        fixture.detectChanges();
        expect(shown()).toBe(true);
    });

    it('steps aside on other pages and comes back at the same novelty', () => {
        render();
        fixture.nativeElement
            .querySelector('[data-test-id="whats-new-next"]')
            .click();
        fixture.detectChanges();
        const title = () =>
            fixture.nativeElement
                .querySelector('[data-test-id="whats-new-title"]')
                .textContent.trim();
        const second = title();

        navigate('/workspace/xtreams/demo/live');
        expect(shown()).toBe(false);

        navigate('/workspace/dashboard');
        expect(shown()).toBe(true);
        expect(title()).toBe(second);
    });

    it('steps aside for playback, a kids profile and update notices', () => {
        render();

        for (const [state, value] of [
            [session, {}],
            [external, {}],
            [forced, true],
            [notice, 'ready'],
        ] as const) {
            const target = state as ReturnType<typeof signal<unknown>>;
            const before = target();
            target.set(value);
            expect(shown()).toBe(false);
            target.set(before);
            expect(shown()).toBe(true);
        }

        fixture.componentRef.setInput('blocked', true);
        expect(shown()).toBe(false);
    });
});

@Component({ selector: 'app-whats-new-host', template: '' })
class HostStub {
    readonly version = input.required<string>();
    readonly blocked = input(false);
    readonly finished = output<void>();
}

describe('WhatsNewPanelComponent', () => {
    const config = AppConfig as { version: string };
    const originalVersion = config.version;
    const key = 'whatsNewSeenVersion';

    beforeEach(() => {
        localStorage.removeItem(key);
        config.version = '0.27.0';
        TestBed.configureTestingModule({
            imports: [WhatsNewPanelComponent],
        }).overrideComponent(WhatsNewPanelComponent, {
            set: { imports: [HostStub] },
        });
    });

    afterEach(() => {
        localStorage.removeItem(key);
        config.version = originalVersion;
        jest.restoreAllMocks();
    });

    /** Starts the app once; the deferred host resolves asynchronously. */
    async function start(ready = true) {
        const fixture = TestBed.createComponent(WhatsNewPanelComponent);
        const settle = async () => {
            fixture.detectChanges();
            await fixture.whenStable();
            await new Promise((resolve) => setTimeout(resolve));
            fixture.detectChanges();
        };
        fixture.componentRef.setInput('ready', ready);
        await settle();
        const host = () =>
            fixture.debugElement.query(By.directive(HostStub))
                ?.componentInstance as HostStub | undefined;
        return { fixture, host, settle };
    }

    it('waits for the first page', async () => {
        const { fixture, host, settle } = await start(false);
        expect(host()).toBeUndefined();

        fixture.componentRef.setInput('ready', true);
        await settle();
        expect(host()?.version()).toBe('0.27.0');
    });

    it('remembers a finished release, so the next start has no card', async () => {
        const first = await start();
        first.host()?.finished.emit();
        first.fixture.detectChanges();

        expect(first.host()).toBeUndefined();
        expect(localStorage.getItem(key)).toBe('0.27');
        expect((await start()).host()).toBeUndefined();

        config.version = '0.28.0';
        expect((await start()).host()).toBeDefined();
    });

    it('works for the session where storage is not available', async () => {
        jest.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
            throw new Error('denied');
        });
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('denied');
        });
        const { fixture, host } = await start();
        expect(host()).toBeDefined();

        host()?.finished.emit();
        fixture.detectChanges();
        expect(host()).toBeUndefined();
    });
});
