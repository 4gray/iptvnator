/**
 * Regression coverage for the unsaved-settings close guard: while the
 * renderer arms it, window close and app quit must be intercepted and
 * replayed only after the renderer confirms — and the interception must
 * never survive a renderer that can no longer answer (navigation, crash,
 * destroyed webContents), or the window would become unclosable.
 */

jest.mock('electron', () => ({
    app: {
        on: jest.fn(),
        quit: jest.fn(),
    },
    dialog: {
        showMessageBox: jest.fn().mockResolvedValue({ response: 1 }),
    },
    ipcMain: {
        handle: jest.fn(),
    },
}));

import { ipcMain } from 'electron';
import {
    DVR_CLOSE_CONFIRM_REQUESTED,
    DVR_CLOSE_CONFIRM_RESPONSE,
    WINDOW_CANCEL_CLOSE,
    WINDOW_CLOSE_REQUESTED,
    WINDOW_CONFIRM_CLOSE,
    WINDOW_SET_CLOSE_GUARD,
} from '@iptvnator/shared/interfaces';
import {
    bootstrapWindowCloseGuard,
    CloseGuardApp,
    CloseGuardWindow,
    WindowCloseGuard,
} from './window-close-guard.service';

type Listener = (...args: unknown[]) => void;

interface FakeApp extends CloseGuardApp {
    quit: jest.Mock;
    fireBeforeQuit(): boolean;
}

function createFakeApp(): FakeApp {
    const beforeQuitListeners: Listener[] = [];

    return {
        on: jest.fn((event: string, listener: Listener) => {
            if (event === 'before-quit') {
                beforeQuitListeners.push(listener);
            }
        }),
        quit: jest.fn(),
        fireBeforeQuit(): boolean {
            let prevented = false;
            const event = {
                preventDefault: () => {
                    prevented = true;
                },
            };
            beforeQuitListeners.forEach((listener) => listener(event));
            return prevented;
        },
    };
}

interface FakeWindow extends CloseGuardWindow {
    close: jest.Mock;
    isDestroyed: jest.Mock;
    webContents: CloseGuardWindow['webContents'] & {
        isDestroyed: jest.Mock;
        send: jest.Mock;
    };
    /** Fires the window 'close' event; returns whether it was prevented. */
    fireClose(): boolean;
    fireClosed(): void;
    fireWebContentsEvent(event: string): void;
}

function createFakeWindow(): FakeWindow {
    const windowListeners = new Map<string, Listener[]>();
    const webContentsListeners = new Map<string, Listener[]>();

    const addListener =
        (target: Map<string, Listener[]>) =>
        (event: string, listener: Listener) => {
            target.set(event, [...(target.get(event) ?? []), listener]);
        };

    return {
        close: jest.fn(),
        isDestroyed: jest.fn(() => false),
        on: jest.fn(addListener(windowListeners)),
        webContents: {
            isDestroyed: jest.fn(() => false),
            send: jest.fn(),
            on: jest.fn(addListener(webContentsListeners)),
        },
        fireClose(): boolean {
            let prevented = false;
            const event = {
                preventDefault: () => {
                    prevented = true;
                },
            };

            (windowListeners.get('close') ?? []).forEach((listener) =>
                listener(event)
            );
            return prevented;
        },
        fireClosed(): void {
            (windowListeners.get('closed') ?? []).forEach((listener) =>
                listener()
            );
        },
        fireWebContentsEvent(event: string): void {
            (webContentsListeners.get(event) ?? []).forEach((listener) =>
                listener()
            );
        },
    };
}

function createArmedGuard(): {
    app: FakeApp;
    guard: WindowCloseGuard;
    win: FakeWindow;
} {
    const app = createFakeApp();
    const guard = new WindowCloseGuard(app);
    const win = createFakeWindow();

    guard.trackQuitLifecycle();
    guard.attachToWindow(win);
    guard.setGuardActive(true);

    return { app, guard, win };
}

describe('WindowCloseGuard', () => {
    it('lets the window close while the guard is inactive', () => {
        const app = createFakeApp();
        const guard = new WindowCloseGuard(app);
        const win = createFakeWindow();

        guard.trackQuitLifecycle();
        guard.attachToWindow(win);

        expect(win.fireClose()).toBe(false);
        expect(win.webContents.send).not.toHaveBeenCalled();
    });

    it('intercepts an armed close and asks the renderer instead', () => {
        const { win } = createArmedGuard();

        expect(win.fireClose()).toBe(true);
        expect(win.webContents.send).toHaveBeenCalledWith(
            WINDOW_CLOSE_REQUESTED,
            1
        );
        expect(win.close).not.toHaveBeenCalled();
    });

    it('replays an intercepted window close once the renderer confirms', () => {
        const { app, guard, win } = createArmedGuard();

        win.fireClose();
        guard.confirmClose();

        expect(win.close).toHaveBeenCalledTimes(1);
        expect(app.quit).not.toHaveBeenCalled();
        // The replayed close must pass through even though the guard is
        // still armed — the renderer already decided.
        expect(win.fireClose()).toBe(false);
    });

    it('resumes a quit as a quit, not as a plain window close', () => {
        const { app, guard, win } = createArmedGuard();

        app.fireBeforeQuit();
        expect(win.fireClose()).toBe(true);

        guard.confirmClose();

        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(win.close).not.toHaveBeenCalled();
    });

    it('forgets a cancelled quit before the next close attempt', () => {
        const { app, guard, win } = createArmedGuard();

        // Quit intercepted, user stays: the renderer cancels the request.
        app.fireBeforeQuit();
        win.fireClose();
        guard.cancelClose();

        // A later plain window close must not resurrect the quit.
        win.fireClose();
        guard.confirmClose();

        expect(win.close).toHaveBeenCalledTimes(1);
        expect(app.quit).not.toHaveBeenCalled();
    });

    it('ignores a cancellation citing an older interception', () => {
        // Stay's cancel raced a fresh Cmd+Q: the late cancellation must not
        // wipe the newer quit intent, or Save on the follow-up dialog would
        // downgrade the quit to a plain window close.
        const { app, guard, win } = createArmedGuard();

        win.fireClose(); // request 1
        app.fireBeforeQuit();
        win.fireClose(); // request 2, quit
        guard.cancelClose(1);

        guard.confirmClose();

        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(win.close).not.toHaveBeenCalled();
    });

    it('honors a cancellation citing the current interception', () => {
        const { app, guard, win } = createArmedGuard();

        app.fireBeforeQuit();
        win.fireClose(); // request 1, quit
        guard.cancelClose(1);

        win.fireClose(); // request 2
        guard.confirmClose();

        expect(win.close).toHaveBeenCalledTimes(1);
        expect(app.quit).not.toHaveBeenCalled();
    });

    it('keeps a pending quit when close is clicked again before the user decides', () => {
        const { app, guard, win } = createArmedGuard();

        // Cmd+Q intercepted; the dialog is open. An impatient second click
        // on the window's close button must not downgrade the quit — saving
        // would then close only the window and leave the app running.
        app.fireBeforeQuit();
        win.fireClose();
        win.fireClose();

        guard.confirmClose();

        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(win.close).not.toHaveBeenCalled();
    });

    it('escalates a pending close to a quit when the user quits mid-decision', () => {
        const { app, guard, win } = createArmedGuard();

        win.fireClose();
        app.fireBeforeQuit();
        win.fireClose();

        guard.confirmClose();

        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(win.close).not.toHaveBeenCalled();
    });

    it('lets exactly one close through after allowNextClose', () => {
        const { guard, win } = createArmedGuard();

        guard.allowNextClose();

        expect(win.fireClose()).toBe(false);
        // The bypass is consumed: the guard is back for the next attempt.
        expect(win.fireClose()).toBe(true);
    });

    it('replaces a pending native close with the updater quit without replaying it', () => {
        const { app, guard, win } = createArmedGuard();
        // The notification can still be in flight when installation reaches main.
        expect(win.fireClose()).toBe(true);
        guard.allowNextClose();
        guard.setGuardActive(false);
        expect(win.close).not.toHaveBeenCalled();
        expect(app.quit).not.toHaveBeenCalled();
        expect(win.fireClose()).toBe(false);
    });

    it('revokes an unused close bypass when the prepared quit never starts', () => {
        const { guard, win } = createArmedGuard();

        guard.allowNextClose();
        guard.revokeAllowedClose();

        // The stale bypass must not let the next genuine close skip the
        // guard.
        expect(win.fireClose()).toBe(true);
    });

    it('confirms as a plain close when nothing was intercepted', () => {
        const { app, guard, win } = createArmedGuard();

        guard.confirmClose();

        expect(win.close).toHaveBeenCalledTimes(1);
        expect(app.quit).not.toHaveBeenCalled();
    });

    it('disarms when the renderer navigates away', () => {
        const { win } = createArmedGuard();

        win.fireWebContentsEvent('did-navigate');

        expect(win.fireClose()).toBe(false);
    });

    it('completes a close left unanswered when the renderer disarms', () => {
        // Teardown race: close intercepted, then the settings page is torn
        // down and disarms before answering — the close must not be
        // swallowed.
        const { guard, win } = createArmedGuard();

        win.fireClose();
        guard.setGuardActive(false);

        expect(win.close).toHaveBeenCalledTimes(1);
    });

    it('resumes an unanswered quit when the renderer disarms', () => {
        const { app, guard, win } = createArmedGuard();

        app.fireBeforeQuit();
        win.fireClose();
        guard.setGuardActive(false);

        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(win.close).not.toHaveBeenCalled();
    });

    it('closes nothing on a plain disarm without a pending intent', () => {
        const { app, guard, win } = createArmedGuard();

        guard.setGuardActive(false);

        expect(win.close).not.toHaveBeenCalled();
        expect(app.quit).not.toHaveBeenCalled();
    });

    it('drops an unanswered quit intent when the renderer navigates away', () => {
        const { app, guard, win } = createArmedGuard();

        app.fireBeforeQuit();
        win.fireClose();
        win.fireWebContentsEvent('did-navigate');

        // A fresh interception cycle must not inherit the stale quit.
        guard.setGuardActive(true);
        win.fireClose();
        guard.confirmClose();

        expect(win.close).toHaveBeenCalledTimes(1);
        expect(app.quit).not.toHaveBeenCalled();
    });

    it('disarms when the render process is gone', () => {
        const { win } = createArmedGuard();

        win.fireWebContentsEvent('render-process-gone');

        expect(win.fireClose()).toBe(false);
    });

    it('never blocks a close whose webContents is already destroyed', () => {
        const { win } = createArmedGuard();

        win.webContents.isDestroyed.mockReturnValue(true);

        expect(win.fireClose()).toBe(false);
    });

    it('drops all state once the window is closed', () => {
        const { guard, win } = createArmedGuard();

        win.fireClose();
        win.fireClosed();
        guard.confirmClose();

        expect(win.close).not.toHaveBeenCalled();
    });

    it('ignores confirmations for a destroyed window', () => {
        const { guard, win } = createArmedGuard();

        win.fireClose();
        win.isDestroyed.mockReturnValue(true);
        guard.confirmClose();

        expect(win.close).not.toHaveBeenCalled();
    });

    it('starts a re-created window with a disarmed guard', () => {
        const { guard } = createArmedGuard();
        const nextWin = createFakeWindow();

        guard.attachToWindow(nextWin);

        expect(nextWin.fireClose()).toBe(false);
    });
});

describe('bootstrapWindowCloseGuard', () => {
    beforeEach(() => {
        (ipcMain.handle as jest.Mock).mockClear();
    });

    function getIpcHandler(channel: string): Listener {
        const call = (ipcMain.handle as jest.Mock).mock.calls.find(
            ([registered]) => registered === channel
        );

        if (!call) {
            throw new Error(`No IPC handler registered for ${channel}`);
        }

        return call[1] as Listener;
    }

    it('wires the IPC handlers to the guard', () => {
        const attachListeners: Array<(win: Electron.BrowserWindow) => void> =
            [];

        bootstrapWindowCloseGuard((listener) => attachListeners.push(listener));

        const win = createFakeWindow();
        attachListeners.forEach((listener) =>
            listener(win as unknown as Electron.BrowserWindow)
        );

        getIpcHandler(WINDOW_SET_CLOSE_GUARD)({}, true);
        expect(win.fireClose()).toBe(true);

        getIpcHandler(WINDOW_CANCEL_CLOSE)({});

        getIpcHandler(WINDOW_CONFIRM_CLOSE)({});
        expect(win.close).toHaveBeenCalledTimes(1);
    });

    it('treats non-boolean guard payloads as disarm', () => {
        const attachListeners: Array<(win: Electron.BrowserWindow) => void> =
            [];

        bootstrapWindowCloseGuard((listener) => attachListeners.push(listener));

        const win = createFakeWindow();
        attachListeners.forEach((listener) =>
            listener(win as unknown as Electron.BrowserWindow)
        );

        getIpcHandler(WINDOW_SET_CLOSE_GUARD)({}, 'yes');

        expect(win.fireClose()).toBe(false);
    });

    it('wires DVR_CLOSE_CONFIRM_RESPONSE IPC handler', () => {
        const attachListeners: Array<(win: Electron.BrowserWindow) => void> =
            [];
        const guard = bootstrapWindowCloseGuard((listener) =>
            attachListeners.push(listener)
        );
        guard.setDvrGuardProvider({
            getCounts: () => ({ activeCount: 1, scheduledCount: 0 }),
        });

        const win = createFakeWindow();
        attachListeners.forEach((listener) =>
            listener(win as unknown as Electron.BrowserWindow)
        );
        const fakeGuard = guard as unknown as {
            shouldPromptDvrClose: (i: 'close' | 'quit') => boolean;
        };
        expect(fakeGuard.shouldPromptDvrClose('quit')).toBe(true);

        const app = (jest.requireMock('electron') as { app: { quit: jest.Mock } }).app;
        app.quit.mockClear();
        guard.trackQuitLifecycle();
        expect(win.fireClose()).toBe(Boolean(process.platform !== 'darwin'));
        if (process.platform !== 'darwin') {
            getIpcHandler(DVR_CLOSE_CONFIRM_RESPONSE)({}, { requestId: 1, confirmed: true });
            expect(win.close).toHaveBeenCalledTimes(1);
        }
    });
});

describe('WindowCloseGuard DVR protection', () => {
    it('prompts on non-darwin window close when DVR is active or scheduled and respects confirm/cancel', () => {
        const app = createFakeApp();
        const guard = new WindowCloseGuard(app, { platform: 'win32' });
        const win = createFakeWindow();
        guard.setDvrGuardProvider({
            getCounts: () => ({ activeCount: 1, scheduledCount: 2 }),
        });
        guard.trackQuitLifecycle();
        guard.attachToWindow(win);

        expect(win.fireClose()).toBe(true);
        expect(win.webContents.send).toHaveBeenCalledWith(
            DVR_CLOSE_CONFIRM_REQUESTED,
            { requestId: 1, activeCount: 1, scheduledCount: 2, intent: 'close' }
        );

        guard.respondDvrCloseConfirm({ requestId: 1, confirmed: false });
        expect(win.close).not.toHaveBeenCalled();

        expect(win.fireClose()).toBe(true);
        guard.respondDvrCloseConfirm({ requestId: 2, confirmed: true });
        expect(win.close).toHaveBeenCalledTimes(1);
        expect(win.fireClose()).toBe(false);
    });

    it('allows plain window close on darwin while prompting on Cmd+Q quit', () => {
        const app = createFakeApp();
        const guard = new WindowCloseGuard(app, { platform: 'darwin' });
        const win = createFakeWindow();
        guard.setDvrGuardProvider({
            getCounts: () => ({ activeCount: 1, scheduledCount: 0 }),
        });
        guard.trackQuitLifecycle();
        guard.attachToWindow(win);

        expect(win.fireClose()).toBe(false);

        app.fireBeforeQuit();
        expect(win.fireClose()).toBe(true);
        expect(win.webContents.send).toHaveBeenCalledWith(
            DVR_CLOSE_CONFIRM_REQUESTED,
            expect.objectContaining({ intent: 'quit', activeCount: 1 })
        );
        guard.respondDvrCloseConfirm({ requestId: 1, confirmed: true });
        expect(app.quit).toHaveBeenCalledTimes(1);
    });

    it('transitions from Settings guard to DVR guard while preserving quit intent', () => {
        const app = createFakeApp();
        const guard = new WindowCloseGuard(app, { platform: 'darwin' });
        const win = createFakeWindow();
        guard.setDvrGuardProvider({
            getCounts: () => ({ activeCount: 0, scheduledCount: 1 }),
        });
        guard.trackQuitLifecycle();
        guard.attachToWindow(win);
        guard.setGuardActive(true);

        app.fireBeforeQuit();
        expect(win.fireClose()).toBe(true);
        expect(win.webContents.send).toHaveBeenCalledWith(
            WINDOW_CLOSE_REQUESTED,
            1
        );

        // Settings confirmed: must transition into DVR prompt without quitting yet
        guard.confirmClose();
        expect(app.quit).not.toHaveBeenCalled();
        expect(win.webContents.send).toHaveBeenLastCalledWith(
            DVR_CLOSE_CONFIRM_REQUESTED,
            { requestId: 1, activeCount: 0, scheduledCount: 1, intent: 'quit' }
        );

        guard.respondDvrCloseConfirm({ requestId: 1, confirmed: true });
        expect(app.quit).toHaveBeenCalledTimes(1);
    });

    it('guards windowless darwin before-quit with native dialog and lets allowNextClose bypass both', async () => {
        const confirmWindowlessQuit = jest.fn().mockResolvedValue(true);
        const app = createFakeApp();
        const guard = new WindowCloseGuard(app, {
            platform: 'darwin',
            confirmWindowlessQuit,
        });
        guard.setDvrGuardProvider({
            getCounts: () => ({ activeCount: 2, scheduledCount: 1 }),
        });
        guard.trackQuitLifecycle();

        const win = createFakeWindow();
        guard.attachToWindow(win);
        win.fireClosed();

        expect(app.fireBeforeQuit()).toBe(true);
        expect(confirmWindowlessQuit).toHaveBeenCalledWith({
            activeCount: 2,
            scheduledCount: 1,
        });
        await Promise.resolve();
        expect(app.quit).toHaveBeenCalledTimes(1);
        expect(app.fireBeforeQuit()).toBe(false);

        // Updater quit bypasses both settings and DVR including windowless darwin quit
        const win2 = createFakeWindow();
        guard.attachToWindow(win2);
        guard.setGuardActive(true);
        guard.allowNextClose();
        expect(win2.fireClose()).toBe(false);
        win2.fireClosed();
        expect(app.fireBeforeQuit()).toBe(false);
    });

    it('never leaves the window unclosable when render-process-gone fires during DVR', () => {
        const app = createFakeApp();
        const guard = new WindowCloseGuard(app, { platform: 'win32' });
        const win = createFakeWindow();
        guard.setDvrGuardProvider({
            getCounts: () => ({ activeCount: 1, scheduledCount: 0 }),
        });
        guard.trackQuitLifecycle();
        guard.attachToWindow(win);

        expect(win.fireClose()).toBe(true);
        win.fireWebContentsEvent('render-process-gone');
        expect(win.fireClose()).toBe(false);
    });
});
