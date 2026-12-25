import { DestroyRef } from '@angular/core';
import {
    createHandheldSettingsController,
    trackWorkspaceDrawer,
} from './handheld-settings-controller';
import { TestBed } from '@angular/core/testing';
import { NavigationEnd, NavigationStart, Router } from '@angular/router';
import { Subject } from 'rxjs';
import { WorkspaceShellContextDrawerService } from './workspace-shell-context-drawer.service';

describe('WorkspaceShellContextDrawerService', () => {
    let service: WorkspaceShellContextDrawerService;
    let routerEvents: Subject<unknown>;

    beforeEach(() => {
        routerEvents = new Subject();
        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellContextDrawerService,
                {
                    provide: Router,
                    useValue: { events: routerEvents.asObservable() },
                },
            ],
        });
        service = TestBed.inject(WorkspaceShellContextDrawerService);
        trackWorkspaceDrawer(
            TestBed.inject(Router),
            TestBed.inject(DestroyRef),
            () => service.close()
        );
    });

    it('opens on demand and stays open until closed', () => {
        const service = TestBed.inject(WorkspaceShellContextDrawerService);

        service.open();
        expect(service.isOpen()).toBe(true);
        service.open();
        expect(service.isOpen()).toBe(true);
        service.close();
        expect(service.isOpen()).toBe(false);
    });

    it('starts closed', () => {
        expect(service.isOpen()).toBe(false);
    });

    it('toggles open and closed', () => {
        service.toggle();
        expect(service.isOpen()).toBe(true);

        service.toggle();
        expect(service.isOpen()).toBe(false);
    });

    it('closes explicitly and stays closed on repeated close', () => {
        service.toggle();
        service.close();
        service.close();

        expect(service.isOpen()).toBe(false);
    });

    it('closes when a navigation completes', () => {
        service.toggle();

        routerEvents.next(new NavigationEnd(1, '/workspace/a', '/workspace/a'));

        expect(service.isOpen()).toBe(false);
    });

    it('ignores router events other than NavigationEnd', () => {
        service.toggle();

        routerEvents.next(new NavigationStart(1, '/workspace/a'));

        expect(service.isOpen()).toBe(true);
    });
});

describe('WorkspaceShellContextDrawerService viewport tracking', () => {
    let changeListener: ((event: { matches: boolean }) => void) | undefined;
    let removeEventListener: jest.Mock;

    beforeEach(() => {
        removeEventListener = jest.fn();
        // JSDOM has no matchMedia; the service treats its absence as
        // "no viewport tracking", so a mock is required to reach the path.
        (window as { matchMedia?: unknown }).matchMedia = jest.fn(() => ({
            matches: true,
            addEventListener: (
                _type: string,
                listener: (event: { matches: boolean }) => void
            ) => {
                changeListener = listener;
            },
            removeEventListener,
        }));
    });

    afterEach(() => {
        delete (window as { matchMedia?: unknown }).matchMedia;
        changeListener = undefined;
    });

    function createService(): WorkspaceShellContextDrawerService {
        TestBed.configureTestingModule({
            providers: [
                WorkspaceShellContextDrawerService,
                {
                    provide: Router,
                    useValue: { events: new Subject().asObservable() },
                },
            ],
        });
        const service = TestBed.inject(WorkspaceShellContextDrawerService);
        trackWorkspaceDrawer(
            TestBed.inject(Router),
            TestBed.inject(DestroyRef),
            () => service.close()
        );
        return service;
    }

    it('closes when the viewport leaves the phone breakpoint', () => {
        const service = createService();
        service.toggle();

        changeListener?.({ matches: false });

        expect(service.isOpen()).toBe(false);
    });

    it('stays open while the viewport remains at phone width', () => {
        const service = createService();
        service.toggle();

        changeListener?.({ matches: true });

        expect(service.isOpen()).toBe(true);
    });
});

describe('compact Android settings index', () => {
    const originalBridge = Object.getOwnPropertyDescriptor(window, '__tvShell');
    const originalMedia = Object.getOwnPropertyDescriptor(window, 'matchMedia');
    let events: Subject<unknown>;
    let service: WorkspaceShellContextDrawerService;

    beforeEach(() => {
        Object.defineProperty(window, '__tvShell', {
            configurable: true,
            value: {
                handheld: true,
                openDeviceSettings: jest.fn(),
                openExternal: jest.fn(),
            },
        });
        Object.defineProperty(window, 'matchMedia', {
            configurable: true,
            value: jest.fn(() => ({
                matches: true,
                addEventListener: jest.fn(),
                removeEventListener: jest.fn(),
            })),
        });
        events = new Subject();
        TestBed.configureTestingModule({
            providers: [
                {
                    provide: Router,
                    useValue: { url: '/workspace/dashboard', events },
                },
            ],
        });
        service = TestBed.inject(WorkspaceShellContextDrawerService);
        trackWorkspaceDrawer(
            TestBed.inject(Router),
            TestBed.inject(DestroyRef),
            () => service.close()
        );
        const controller = createHandheldSettingsController(
            TestBed.inject(Router),
            TestBed.inject(DestroyRef),
            () => service.close()
        );
        if (!controller) throw new Error('Expected Android controller');
        service.attachHandheldSettings(controller);
    });
    afterEach(() => {
        if (originalBridge)
            Object.defineProperty(window, '__tvShell', originalBridge);
        else Reflect.deleteProperty(window, '__tvShell');
        if (originalMedia)
            Object.defineProperty(window, 'matchMedia', originalMedia);
        else Reflect.deleteProperty(window, 'matchMedia');
    });
    it('opens the in-flow index from Settings entry and returns detail to the index without modal state', () => {
        events.next(
            new NavigationEnd(
                1,
                '/workspace/settings',
                '/workspace/settings/general'
            )
        );
        expect(service.handheldSettings()).toBe(true);
        expect(service.settingsIndexOpen()).toBe(true);
        expect(service.isOpen()).toBe(false);
        service.selectSettingsSection();
        expect(service.settingsIndexOpen()).toBe(false);
        events.next(
            new NavigationEnd(
                2,
                '/workspace/settings/server',
                '/workspace/settings/server'
            )
        );
        expect(service.openSettingsIndex()).toBe(true);
        expect(service.settingsIndexOpen()).toBe(true);
        expect(service.openSettingsIndex()).toBe(false);
        events.next(
            new NavigationEnd(3, '/workspace/dashboard', '/workspace/dashboard')
        );
        expect(service.settingsIndexOpen()).toBe(false);
    });
    it('keeps explicit deep links and search in the detail view', () => {
        events.next(
            new NavigationEnd(
                1,
                '/workspace/settings/server',
                '/workspace/settings/server'
            )
        );
        expect(service.settingsIndexOpen()).toBe(false);
        expect(service.openSettingsIndex()).toBe(true);
        events.next(
            new NavigationEnd(
                2,
                '/workspace/settings/general?q=profile',
                '/workspace/settings/general?q=profile'
            )
        );
        expect(service.settingsIndexOpen()).toBe(false);
    });
});
