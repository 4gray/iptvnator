import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    type ElectronBridgeAppMenuAction,
    FILL_WINDOW_REQUEST_EVENT,
} from '@iptvnator/shared/interfaces';
import { startAppMenuActions } from './app-menu-actions';

describe('desktop menu actions', () => {
    const original = window.electron;
    let navigate: jest.Mock;
    let action: (value: ElectronBridgeAppMenuAction) => void | Promise<void>;
    let unsubscribe: jest.Mock;
    let error: jest.Mock;

    beforeEach(() => {
        navigate = jest.fn().mockResolvedValue(true);
        unsubscribe = jest.fn();
        error = jest.fn();
        TestBed.configureTestingModule({
            providers: [
                { provide: Router, useValue: { navigateByUrl: navigate } },
                { provide: NotificationService, useValue: { error } },
            ],
        });
        window.electron = {
            checkForAppUpdate: jest.fn().mockResolvedValue({}),
            getAppUpdateStatus: jest.fn().mockResolvedValue({ status: 'idle' }),
            onAppMenuAction: jest.fn((callback) => {
                action = callback;
                return unsubscribe;
            }),
        } as unknown as typeof original;
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        window.electron = original;
    });

    it('works without a desktop bridge', () => {
        window.electron = undefined!;
        expect(() =>
            TestBed.runInInjectionContext(startAppMenuActions)
        ).not.toThrow();
    });

    it('registers immediately, routes Settings and loads the update handler on demand', async () => {
        TestBed.runInInjectionContext(startAppMenuActions);
        await action('settings');
        await action('check-for-updates');
        expect(navigate.mock.calls).toEqual([
            ['/workspace/settings'],
            ['/workspace/settings/about'],
        ]);
        expect(window.electron.checkForAppUpdate).toHaveBeenCalledTimes(1);
        TestBed.resetTestingModule();
        expect(unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('reports an unreadable proxy file and links to the Proxy page', async () => {
        TestBed.runInInjectionContext(startAppMenuActions);
        await action('proxy-unreadable');

        expect(error).toHaveBeenCalledWith(
            'SETTINGS.PROXY_BLOCKED',
            undefined,
            expect.objectContaining({
                action: expect.objectContaining({
                    labelKey: 'SETTINGS.PROXY_OPEN',
                }),
            })
        );
        expect(navigate).not.toHaveBeenCalled();
        error.mock.calls[0][2].action.run();
        expect(navigate).toHaveBeenCalledWith('/workspace/settings/proxy');
    });

    it('hands Fill window to the player without leaving the page', async () => {
        const requested = jest.fn();
        document.addEventListener(FILL_WINDOW_REQUEST_EVENT, requested);
        TestBed.runInInjectionContext(startAppMenuActions);
        await action('toggle-fill-window');
        document.removeEventListener(FILL_WINDOW_REQUEST_EVENT, requested);

        expect(requested).toHaveBeenCalledTimes(1);
        expect(navigate).not.toHaveBeenCalled();
        expect(window.electron.checkForAppUpdate).not.toHaveBeenCalled();
    });

    it('ignores a command still loading when its owner is destroyed', async () => {
        TestBed.runInInjectionContext(startAppMenuActions);
        const pending = action('check-for-updates');
        TestBed.resetTestingModule();
        await pending;
        expect(navigate).not.toHaveBeenCalled();
        expect(window.electron.checkForAppUpdate).not.toHaveBeenCalled();
    });
});
