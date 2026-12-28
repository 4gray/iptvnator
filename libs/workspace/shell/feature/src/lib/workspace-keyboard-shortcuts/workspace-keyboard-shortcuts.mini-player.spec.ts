import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { RuntimeCapabilitiesService } from '@iptvnator/services';
import { MiniPlayerService } from '@iptvnator/ui/playback/mini-player';
import { EMPTY } from 'rxjs';
import { WorkspaceBackGesturesService } from '../workspace-back-gestures/workspace-back-gestures.service';
import { WorkspaceKeyboardShortcutsService } from './workspace-keyboard-shortcuts.service';

describe('WorkspaceKeyboardShortcutsService: the mini player key', () => {
    function setup() {
        const miniPlayer = {
            enabled: signal(true),
            session: signal<unknown>(null),
            pagePlaying: false,
            requestReturn: jest.fn(),
        };
        const backGestures = {
            peek: jest.fn(() => 'back'),
            goBack: jest.fn(() => 'back'),
        };
        const router = {
            navigateByUrl: jest.fn(async () => true),
            events: EMPTY,
            url: '/workspace/dashboard',
        };
        TestBed.configureTestingModule({
            providers: [
                WorkspaceKeyboardShortcutsService,
                { provide: MatDialog, useValue: { open: jest.fn() } },
                {
                    provide: RuntimeCapabilitiesService,
                    useValue: { isElectron: true },
                },
                {
                    provide: WorkspaceBackGesturesService,
                    useValue: backGestures,
                },
                { provide: MiniPlayerService, useValue: miniPlayer },
                { provide: Router, useValue: router },
            ],
        });
        const action = TestBed.inject(WorkspaceKeyboardShortcutsService);
        const press = (init: KeyboardEventInit = {}, target?: Element) => {
            const event = new KeyboardEvent('keydown', {
                key: 'i',
                bubbles: true,
                cancelable: true,
                ...init,
            });
            (target ?? document).dispatchEvent(event);
            return event;
        };
        return { action, miniPlayer, backGestures, router, press };
    }

    afterEach(() => TestBed.resetTestingModule());

    it('goes back to the page while the window is open', () => {
        const { miniPlayer, backGestures, press } = setup();
        miniPlayer.session.set({ key: 'mini-player-1' });

        expect(press().defaultPrevented).toBe(true);

        expect(miniPlayer.requestReturn).toHaveBeenCalledTimes(1);
        expect(backGestures.goBack).not.toHaveBeenCalled();
    });

    it('leaves a playing page by its Back, or for the dashboard without one', () => {
        const { miniPlayer, backGestures, router, press } = setup();
        miniPlayer.pagePlaying = true;

        expect(press({ key: 'I' }).defaultPrevented).toBe(true);
        expect(backGestures.goBack).toHaveBeenCalledWith('keyboard');
        expect(router.navigateByUrl).not.toHaveBeenCalled();

        backGestures.goBack.mockReturnValue('none');
        press();
        expect(router.navigateByUrl).toHaveBeenCalledWith(
            '/workspace/dashboard'
        );
    });

    it('checks the current playback and navigation state on a button press', () => {
        const { action, miniPlayer, backGestures, router } = setup();
        expect(action.minimize()).toBe(false);
        expect(backGestures.goBack).not.toHaveBeenCalled();
        miniPlayer.pagePlaying = true;
        backGestures.goBack.mockReturnValue('blocked');
        expect(action.minimize()).toBe(false);
        expect(router.navigateByUrl).not.toHaveBeenCalled();
        backGestures.goBack.mockReturnValue('back');
        expect(action.minimize()).toBe(true);
        miniPlayer.enabled.set(false);
        expect(action.minimize()).toBe(false);
        expect(backGestures.goBack).toHaveBeenCalledTimes(2);
    });

    it.each([
        '/workspace/playlists/p1/groups',
        '/workspace/xtreams/p1/live?q=example',
        '/workspace/xtreams/p1/live/7',
    ])(
        'leaves a reused player when Back could keep it mounted on %s',
        (url) => {
            const { action, miniPlayer, backGestures, router } = setup();
            miniPlayer.pagePlaying = true;
            router.url = url;
            backGestures.peek.mockReturnValue('blocked');
            expect(action.minimize()).toBe(false);
            expect(router.navigateByUrl).not.toHaveBeenCalled();
            backGestures.peek.mockReturnValue('back');
            expect(action.minimize()).toBe(true);
            expect(router.navigateByUrl).toHaveBeenCalledWith(
                '/workspace/dashboard'
            );
            expect(backGestures.goBack).not.toHaveBeenCalled();
        }
    );

    it('keeps a Stalker search detail open without a return target', () => {
        const { action, miniPlayer, router, press, backGestures } = setup();
        miniPlayer.pagePlaying = true;
        router.url = '/workspace/stalker/p1/search?query=example';
        expect(action.canMinimize()).toBe(false);
        expect(action.minimize()).toBe(false);
        press();
        expect(backGestures.goBack).not.toHaveBeenCalled();
        expect(router.navigateByUrl).not.toHaveBeenCalled();
    });

    it('stays out of the way when there is nothing to move', () => {
        const { miniPlayer, backGestures, press } = setup();

        // Nothing plays.
        expect(press().defaultPrevented).toBe(false);

        miniPlayer.pagePlaying = true;
        // A chord, a held key, typing, or a key someone else took.
        expect(press({ ctrlKey: true }).defaultPrevented).toBe(false);
        expect(press({ repeat: true }).defaultPrevented).toBe(false);
        const input = document.createElement('input');
        document.body.appendChild(input);
        expect(press({}, input).defaultPrevented).toBe(false);
        input.remove();

        // A dialog, a menu or a fullscreen player is up.
        backGestures.peek.mockReturnValue('blocked');
        expect(press().defaultPrevented).toBe(false);
        backGestures.peek.mockReturnValue('back');

        // The setting is off.
        miniPlayer.enabled.set(false);
        expect(press().defaultPrevented).toBe(false);
        expect(backGestures.goBack).not.toHaveBeenCalled();
    });
});
