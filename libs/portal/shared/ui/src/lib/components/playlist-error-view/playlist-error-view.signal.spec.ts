import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideRouter } from '@angular/router';
import { Store } from '@ngrx/store';
import { TranslateModule } from '@ngx-translate/core';
import { LazySnackBar } from '@iptvnator/services/lazy-snack-bar';
import { PlaylistSwitcherOpenService } from '@iptvnator/playlist/shared/ui';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import {
    DatabaseService,
    PlaylistsService,
    RuntimeCapabilitiesService,
} from '@iptvnator/services';
import { PlaylistMeta } from '@iptvnator/shared/interfaces';
import { DialogService } from '@iptvnator/ui/components';
import { SourceSignalKind } from '../source-signal-view/source-signal-painter';
import * as painter from '../source-signal-view/source-signal-painter';
import { PlaylistErrorViewComponent } from './playlist-error-view.component';

const PLAYLIST = {
    _id: 'xtream-demo',
    title: 'Demo Portal',
    serverUrl: 'http://portal.test',
    username: 'demo',
    password: 'demo',
    importDate: '2026-09-30T10:00:00.000Z',
} as PlaylistMeta;

describe('PlaylistErrorViewComponent signal screen', () => {
    let paint: jest.SpyInstance;

    beforeEach(() => {
        paint = jest
            .spyOn(painter, 'paintSourceSignal')
            .mockImplementation(() => undefined);
        TestBed.configureTestingModule({
            imports: [PlaylistErrorViewComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: signal(PLAYLIST) },
                },
                { provide: PlaylistsService, useValue: {} },
                { provide: DatabaseService, useValue: {} },
                { provide: RuntimeCapabilitiesService, useValue: {} },
                { provide: DialogService, useValue: {} },
                { provide: MatDialog, useValue: { open: jest.fn() } },
                { provide: LazySnackBar, useValue: {} },
                { provide: Store, useValue: { dispatch: jest.fn() } },
                provideRouter([]),
            ],
        });
    });

    afterEach(() => paint.mockRestore());

    function render(kind: SourceSignalKind | null) {
        const fixture = TestBed.createComponent(PlaylistErrorViewComponent);
        fixture.componentRef.setInput('title', 'Source unavailable');
        fixture.componentRef.setInput('signal', kind);
        fixture.componentRef.setInput('retryable', true);
        fixture.componentRef.setInput('note', 'Next try in 0:30');
        fixture.detectChanges();
        return fixture.nativeElement as HTMLElement;
    }

    const actions = (element: HTMLElement) =>
        Array.from(element.querySelectorAll('[data-signal-action]')).map(
            (button) => button.getAttribute('data-signal-action')
        );

    it('keeps the plain state view without a signal', () => {
        const element = render(null);
        expect(element.querySelector('app-source-signal-view')).toBeNull();
        expect(element.querySelector('app-state-view')).not.toBeNull();
    });

    it('shows an unreachable source as no signal, retry first', () => {
        const element = render('no-signal');
        const view = element.querySelector('app-source-signal-view');

        expect(view?.getAttribute('data-signal')).toBe('no-signal');
        expect(view?.textContent).toContain(
            'PORTALS.SIGNAL_VIEW.NO_SIGNAL.PLATE'
        );
        expect(view?.textContent).toContain('Demo Portal');
        expect(element.querySelector('h1')?.textContent?.trim()).toBe(
            'PORTALS.SIGNAL_VIEW.NO_SIGNAL.TITLE'
        );
        expect(view?.textContent).toContain('Next try in 0:30');
        expect(actions(element)[0]).toBe('retry');
        expect(actions(element)).toContain('settings');
    });

    it.each(['off-air', 'scrambled'] as const)(
        'puts the login first for a %s source',
        (kind) => {
            const element = render(kind);
            expect(actions(element)).toEqual(['update-login', 'retry']);
        }
    );

    it('offers the source switcher only while it is on screen', () => {
        expect(actions(render('interference'))).not.toContain('switch-source');

        const unregister = TestBed.inject(
            PlaylistSwitcherOpenService
        ).register();
        try {
            expect(actions(render('interference'))).toContain('switch-source');
        } finally {
            unregister();
        }
    });
});
