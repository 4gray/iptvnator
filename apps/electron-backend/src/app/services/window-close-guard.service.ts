/**
 * Main-process side of unsaved-changes and active/scheduled DVR close protection.
 */

import { app, dialog, ipcMain } from 'electron';
import {
    DVR_CLOSE_CONFIRM_REQUESTED,
    DVR_CLOSE_CONFIRM_RESPONSE,
    WINDOW_CANCEL_CLOSE,
    WINDOW_CLOSE_REQUESTED,
    WINDOW_CONFIRM_CLOSE,
    WINDOW_SET_CLOSE_GUARD,
    type DvrCloseConfirmRequest,
    type DvrCloseConfirmResponse,
} from '@iptvnator/shared/interfaces';

type CloseIntent = 'close' | 'quit';

export interface DvrCloseGuardCounts {
    activeCount: number;
    scheduledCount: number;
}

export interface DvrCloseGuardProvider {
    getCounts(): DvrCloseGuardCounts;
}

export type WindowlessQuitDialog = (
    counts: DvrCloseGuardCounts
) => Promise<boolean>;

export interface CloseGuardApp {
    on(
        event: 'before-quit',
        listener: (event?: { preventDefault(): void }) => void
    ): unknown;
    quit(): void;
}

export interface CloseGuardWindow {
    isDestroyed(): boolean;
    close(): void;
    on(event: string, listener: (...args: unknown[]) => void): unknown;
    webContents: {
        isDestroyed(): boolean;
        send(channel: string, payload?: unknown): void;
        on(event: string, listener: (...args: unknown[]) => void): unknown;
    };
}

export interface WindowCloseGuardOptions {
    platform?: NodeJS.Platform;
    confirmWindowlessQuit?: WindowlessQuitDialog;
}

async function defaultWindowlessQuitDialog(
    counts: DvrCloseGuardCounts
): Promise<boolean> {
    const parts: string[] = [];
    if (counts.activeCount > 0) {
        parts.push(`${counts.activeCount} active recording(s) will be stopped and saved as interrupted.`);
    }
    if (counts.scheduledCount > 0) {
        parts.push(`${counts.scheduledCount} scheduled recording(s) will wait until you reopen the app.`);
    }
    const { response } = await dialog.showMessageBox({
        type: 'warning',
        title: 'Active or scheduled recordings',
        message: 'Active or scheduled recordings',
        detail: parts.join(' '),
        buttons: ['Stop & Close', 'Keep Recording'],
        defaultId: 1,
        cancelId: 1,
    });
    return response === 0;
}

export class WindowCloseGuard {
    private guardActive = false;
    private bypassSettings = false;
    private bypassDvr = false;
    private allowWindowlessQuitOnce = false;
    private quitInProgress = false;
    private pendingIntent: CloseIntent | null = null;
    private requestSeq = 0;
    private dvrRequestSeq = 0;
    private dvrPromptOpen = false;
    private nativeQuitPromptOpen = false;
    private rendererUnavailable = false;
    private window: CloseGuardWindow | null = null;
    private dvrProvider: DvrCloseGuardProvider | null = null;
    private readonly platform: NodeJS.Platform;
    private readonly confirmWindowlessQuit: WindowlessQuitDialog;

    constructor(
        private readonly electronApp: CloseGuardApp,
        options: WindowCloseGuardOptions = {}
    ) {
        this.platform = options.platform ?? process.platform;
        this.confirmWindowlessQuit =
            options.confirmWindowlessQuit ?? defaultWindowlessQuitDialog;
    }

    setDvrGuardProvider(provider: DvrCloseGuardProvider | null): void {
        this.dvrProvider = provider;
    }

    trackQuitLifecycle(): void {
        this.electronApp.on('before-quit', (event) => {
            if (
                this.platform === 'darwin' &&
                (!this.window || this.window.isDestroyed())
            ) {
                if (this.allowWindowlessQuitOnce || this.bypassDvr) {
                    this.allowWindowlessQuitOnce = false;
                    this.bypassDvr = false;
                    this.quitInProgress = true;
                    return;
                }
                const counts = this.getDvrCounts();
                if (counts.activeCount + counts.scheduledCount > 0) {
                    event?.preventDefault?.();
                    this.quitInProgress = false;
                    if (!this.nativeQuitPromptOpen) {
                        this.nativeQuitPromptOpen = true;
                        void this.confirmWindowlessQuit(counts)
                            .then((confirmed) => {
                                if (confirmed) {
                                    this.bypassDvr = true;
                                    this.bypassSettings = true;
                                    this.electronApp.quit();
                                }
                            })
                            .finally(() => {
                                this.nativeQuitPromptOpen = false;
                            });
                    }
                    return;
                }
            }
            this.quitInProgress = true;
        });
    }

    attachToWindow(win: CloseGuardWindow): void {
        this.window = win;
        this.guardActive = false;
        this.bypassSettings = false;
        this.bypassDvr = false;
        this.pendingIntent = null;
        this.dvrPromptOpen = false;
        this.rendererUnavailable = false;

        win.on('close', (event) =>
            this.handleClose(event as { preventDefault(): void }, win)
        );
        win.on('closed', () => {
            if (this.window === win) {
                this.window = null;
                this.guardActive = false;
                this.bypassSettings = false;
                this.bypassDvr = false;
                this.pendingIntent = null;
                this.dvrPromptOpen = false;
                this.rendererUnavailable = false;
            }
        });
        win.webContents.on('did-navigate', () => {
            this.resetRendererPromptState(false);
        });
        win.webContents.on('render-process-gone', () => {
            this.resetRendererPromptState(true);
        });
    }

    setGuardActive(active: boolean): void {
        this.guardActive = active;

        if (!active && this.pendingIntent !== null && !this.dvrPromptOpen) {
            this.confirmClose();
        }
    }

    allowNextClose(): void {
        this.pendingIntent = null;
        this.bypassSettings = true;
        this.bypassDvr = true;
        this.allowWindowlessQuitOnce = true;
        this.dvrPromptOpen = false;
    }

    revokeAllowedClose(): void {
        this.bypassSettings = false;
        this.bypassDvr = false;
        this.allowWindowlessQuitOnce = false;
    }

    confirmClose(): void {
        const win = this.window;
        if (!win || win.isDestroyed()) {
            return;
        }

        const intent = this.pendingIntent ?? 'close';
        this.bypassSettings = true;

        if (
            !this.bypassDvr &&
            this.shouldPromptDvrClose(intent) &&
            !win.webContents.isDestroyed() &&
            !this.rendererUnavailable
        ) {
            this.pendingIntent = intent;
            this.requestDvrConfirmation(win, intent);
            return;
        }

        this.pendingIntent = null;
        if (intent === 'quit') {
            this.electronApp.quit();
        } else {
            win.close();
        }
    }

    cancelClose(requestId?: number): void {
        if (requestId !== undefined && requestId !== this.requestSeq) {
            return;
        }
        this.pendingIntent = null;
    }

    respondDvrCloseConfirm(response: DvrCloseConfirmResponse): void {
        if (
            !this.dvrPromptOpen ||
            response.requestId !== this.dvrRequestSeq
        ) {
            return;
        }
        this.dvrPromptOpen = false;
        if (!response.confirmed) {
            this.pendingIntent = null;
            this.bypassSettings = false;
            this.bypassDvr = false;
            return;
        }

        const win = this.window;
        const intent = this.pendingIntent ?? 'close';
        this.pendingIntent = null;
        this.bypassSettings = true;
        this.bypassDvr = true;

        if (intent === 'quit') {
            this.electronApp.quit();
        } else if (win && !win.isDestroyed()) {
            win.close();
        }
    }

    shouldPromptDvrClose(intent: CloseIntent): boolean {
        const counts = this.getDvrCounts();
        return (
            counts.activeCount + counts.scheduledCount > 0 &&
            (intent === 'quit' || this.platform !== 'darwin')
        );
    }

    private getDvrCounts(): DvrCloseGuardCounts {
        return (
            this.dvrProvider?.getCounts() ?? {
                activeCount: 0,
                scheduledCount: 0,
            }
        );
    }

    private resetRendererPromptState(unavailable: boolean): void {
        this.guardActive = false;
        this.pendingIntent = null;
        this.bypassSettings = false;
        this.bypassDvr = false;
        this.dvrPromptOpen = false;
        this.dvrRequestSeq += 1;
        this.rendererUnavailable = unavailable;
    }

    private requestDvrConfirmation(
        win: CloseGuardWindow,
        intent: CloseIntent
    ): void {
        const counts = this.getDvrCounts();
        this.dvrRequestSeq += 1;
        this.dvrPromptOpen = true;
        const payload: DvrCloseConfirmRequest = {
            requestId: this.dvrRequestSeq,
            activeCount: counts.activeCount,
            scheduledCount: counts.scheduledCount,
            intent,
        };
        win.webContents.send(DVR_CLOSE_CONFIRM_REQUESTED, payload);
    }

    private handleClose(
        event: { preventDefault(): void },
        win: CloseGuardWindow
    ): void {
        const wasQuit = this.quitInProgress;
        this.quitInProgress = false;

        if (this.bypassSettings && this.bypassDvr) {
            this.bypassSettings = false;
            this.bypassDvr = false;
            return;
        }

        const intent: CloseIntent = wasQuit
            ? 'quit'
            : (this.pendingIntent ?? 'close');

        if (!this.bypassSettings && this.guardActive) {
            if (win.webContents.isDestroyed() || this.rendererUnavailable) {
                return;
            }
            event.preventDefault();
            this.pendingIntent = intent;
            this.requestSeq += 1;
            win.webContents.send(WINDOW_CLOSE_REQUESTED, this.requestSeq);
            return;
        }

        if (
            !this.bypassDvr &&
            this.shouldPromptDvrClose(intent) &&
            !win.webContents.isDestroyed() &&
            !this.rendererUnavailable
        ) {
            event.preventDefault();
            this.pendingIntent = intent;
            if (!this.dvrPromptOpen) {
                this.requestDvrConfirmation(win, intent);
            }
            return;
        }

        this.bypassSettings = false;
        this.bypassDvr = false;
    }
}

export function bootstrapWindowCloseGuard(
    onMainWindowCreated: (
        listener: (win: Electron.BrowserWindow) => void
    ) => void
): WindowCloseGuard {
    const guard = new WindowCloseGuard(app);

    guard.trackQuitLifecycle();
    onMainWindowCreated((win) =>
        guard.attachToWindow(win as unknown as CloseGuardWindow)
    );

    ipcMain.handle(WINDOW_SET_CLOSE_GUARD, (_event, active: boolean) => {
        guard.setGuardActive(active === true);
    });
    ipcMain.handle(WINDOW_CONFIRM_CLOSE, () => {
        guard.confirmClose();
    });
    ipcMain.handle(WINDOW_CANCEL_CLOSE, (_event, requestId?: number) => {
        guard.cancelClose(
            typeof requestId === 'number' ? requestId : undefined
        );
    });
    ipcMain.handle(
        DVR_CLOSE_CONFIRM_RESPONSE,
        (_event, response: DvrCloseConfirmResponse) => {
            if (
                response &&
                typeof response.requestId === 'number' &&
                typeof response.confirmed === 'boolean'
            ) {
                guard.respondDvrCloseConfirm(response);
            }
        }
    );

    return guard;
}
