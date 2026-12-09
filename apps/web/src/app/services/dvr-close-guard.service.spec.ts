import { signal, WritableSignal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { RecordingItem, RecordingsService } from '@iptvnator/services';
import {
    DvrCloseConfirmRequest,
    ELECTRON_BRIDGE_APP_UPDATE_STATUSES,
    ElectronBridgeAppUpdateStatus,
} from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { Subject, of } from 'rxjs';
import { AppUpdateInstallService } from './app-update-install.service';
import { DvrCloseGuardService } from './dvr-close-guard.service';

const BASE_UPDATE_STATUS: ElectronBridgeAppUpdateStatus = {
    currentVersion: '0.25.0',
    status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Downloaded,
    supportedSelfUpdate: true,
    manualDownloadUrl: 'https://example.test/releases',
    channel: 'stable',
    installedChannel: 'stable',
};

describe('DvrCloseGuardService', () => {
    const originalElectron = window.electron;

    let closeRequestHandler:
        | ((request: DvrCloseConfirmRequest) => void)
        | undefined;
    let updateStatusHandler:
        | ((status: ElectronBridgeAppUpdateStatus) => void)
        | undefined;
    let unsubscribeCloseConfirm: jest.Mock;
    let electronStub: {
        onDvrCloseConfirmRequested: jest.Mock;
        respondDvrCloseConfirm: jest.Mock;
        installAppUpdate: jest.Mock;
        onAppUpdateStatusChange: jest.Mock;
    };
    let activeRecordings: WritableSignal<RecordingItem[]>;
    let scheduledRecordings: WritableSignal<RecordingItem[]>;
    let dialogMock: { open: jest.Mock };
    let translateMock: { instant: jest.Mock };

    function createRecording(
        id: number,
        status: RecordingItem['status']
    ): RecordingItem {
        return {
            id,
            status,
            filePath: status === 'scheduled' ? '' : `/recordings/${id}.ts`,
            channelName: `Channel ${id}`,
            startedAt: '2026-12-09T12:00:00.000Z',
            fileAvailability:
                status === 'scheduled' ? 'not-applicable' : 'available',
        };
    }

    const flush = () =>
        new Promise<void>((resolve) => setTimeout(resolve, 0));

    beforeEach(() => {
        closeRequestHandler = undefined;
        updateStatusHandler = undefined;
        unsubscribeCloseConfirm = jest.fn();
        electronStub = {
            onDvrCloseConfirmRequested: jest.fn((cb) => {
                closeRequestHandler = cb;
                return unsubscribeCloseConfirm;
            }),
            respondDvrCloseConfirm: jest.fn().mockResolvedValue(undefined),
            installAppUpdate: jest.fn().mockResolvedValue(BASE_UPDATE_STATUS),
            onAppUpdateStatusChange: jest.fn((cb) => {
                updateStatusHandler = cb;
                return jest.fn();
            }),
        };
        window.electron = electronStub as unknown as typeof window.electron;

        activeRecordings = signal([]);
        scheduledRecordings = signal([]);
        dialogMock = {
            open: jest.fn(),
        };
        translateMock = {
            instant: jest.fn((key: string, params?: Record<string, unknown>) =>
                params ? `${key}:${JSON.stringify(params)}` : key
            ),
        };

        TestBed.configureTestingModule({
            providers: [
                {
                    provide: MatDialog,
                    useValue: dialogMock,
                },
                {
                    provide: TranslateService,
                    useValue: translateMock,
                },
                {
                    provide: RecordingsService,
                    useValue: {
                        activeRecordings,
                        scheduledRecordings,
                    },
                },
            ],
        });
    });

    afterEach(() => {
        window.electron = originalElectron;
        jest.restoreAllMocks();
    });

    it('is a no-op when window.electron is unavailable', () => {
        (window as { electron?: typeof window.electron }).electron = undefined;
        const service = TestBed.inject(DvrCloseGuardService);

        service.start();

        expect(dialogMock.open).not.toHaveBeenCalled();
    });

    it('defers loading dialog chunks until a close prompt is requested and unsubscribes on stop', () => {
        const service = TestBed.inject(DvrCloseGuardService);
        const loadDialogSpy = jest.spyOn(service, 'loadDialog');
        const loadConfirmSpy = jest.spyOn(service, 'loadConfirmDialog');

        service.start();
        service.start();

        expect(electronStub.onDvrCloseConfirmRequested).toHaveBeenCalledTimes(
            1
        );
        expect(loadDialogSpy).not.toHaveBeenCalled();
        expect(loadConfirmSpy).not.toHaveBeenCalled();

        service.stop();
        expect(unsubscribeCloseConfirm).toHaveBeenCalledTimes(1);
    });

    it.each([
        {
            activeCount: 2,
            scheduledCount: 0,
            expectedMessage: 'RECORDINGS.CLOSE_CONFIRM.MESSAGE_ACTIVE:{"active":2}',
            expectedTone: 'destructive',
            dialogResult: true,
            expectedConfirmed: true,
        },
        {
            activeCount: 0,
            scheduledCount: 3,
            expectedMessage:
                'RECORDINGS.CLOSE_CONFIRM.MESSAGE_SCHEDULED:{"scheduled":3}',
            expectedTone: 'default',
            dialogResult: undefined,
            expectedConfirmed: false,
        },
        {
            activeCount: 1,
            scheduledCount: 2,
            expectedMessage:
                'RECORDINGS.CLOSE_CONFIRM.MESSAGE_BOTH:{"active":1,"scheduled":2}',
            expectedTone: 'destructive',
            dialogResult: false,
            expectedConfirmed: false,
        },
    ])(
        'renders localized prompt ($activeCount active, $scheduledCount scheduled) and responds $expectedConfirmed',
        async ({
            activeCount,
            scheduledCount,
            expectedMessage,
            expectedTone,
            dialogResult,
            expectedConfirmed,
        }) => {
            dialogMock.open.mockReturnValue({
                afterClosed: () => of(dialogResult),
            });
            const service = TestBed.inject(DvrCloseGuardService);
            service.start();

            closeRequestHandler?.({
                requestId: 42,
                activeCount,
                scheduledCount,
                intent: 'close',
            });
            await flush();

            expect(dialogMock.open).toHaveBeenCalledWith(
                expect.any(Function),
                expect.objectContaining({
                    data: expect.objectContaining({
                        title: 'RECORDINGS.CLOSE_CONFIRM.TITLE',
                        message: expectedMessage,
                        confirmLabel: 'RECORDINGS.CLOSE_CONFIRM.CONFIRM',
                        cancelLabel: 'RECORDINGS.CLOSE_CONFIRM.STAY',
                        tone: expectedTone,
                    }),
                })
            );
            expect(electronStub.respondDvrCloseConfirm).toHaveBeenCalledWith({
                requestId: 42,
                confirmed: expectedConfirmed,
            });

            service.stop();
        }
    );

    it('coalesces overlapping close requests into one dialog and replies to each requestId', async () => {
        const afterClosed$ = new Subject<boolean | undefined>();
        dialogMock.open.mockReturnValue({
            afterClosed: () => afterClosed$.asObservable(),
        });
        const service = TestBed.inject(DvrCloseGuardService);
        service.start();

        closeRequestHandler?.({
            requestId: 1,
            activeCount: 1,
            scheduledCount: 0,
            intent: 'close',
        });
        closeRequestHandler?.({
            requestId: 2,
            activeCount: 1,
            scheduledCount: 0,
            intent: 'quit',
        });
        await flush();

        expect(dialogMock.open).toHaveBeenCalledTimes(1);

        afterClosed$.next(true);
        afterClosed$.complete();
        await flush();

        expect(electronStub.respondDvrCloseConfirm).toHaveBeenCalledWith({
            requestId: 1,
            confirmed: true,
        });
        expect(electronStub.respondDvrCloseConfirm).toHaveBeenCalledWith({
            requestId: 2,
            confirmed: true,
        });

        service.stop();
    });

    it('falls back to confirmed=false when lazy dialog chunk loading fails', async () => {
        jest.spyOn(console, 'error').mockImplementation(() => undefined);
        const service = TestBed.inject(DvrCloseGuardService);
        service.loadDialog = () =>
            Promise.reject(new Error('chunk failed'));
        service.start();

        closeRequestHandler?.({
            requestId: 9,
            activeCount: 1,
            scheduledCount: 0,
            intent: 'close',
        });
        await flush();

        expect(dialogMock.open).not.toHaveBeenCalled();
        expect(electronStub.respondDvrCloseConfirm).toHaveBeenCalledWith({
            requestId: 9,
            confirmed: false,
        });

        service.stop();
    });

    it('hooks into AppUpdateInstallService: skips prompt when idle, aborts on cancel, and suspends during install quit', async () => {
        const service = TestBed.inject(DvrCloseGuardService);
        const installService = TestBed.inject(AppUpdateInstallService);
        service.start();

        // No active or scheduled recordings -> proceeds without dialog
        await installService.installAppUpdate();
        expect(dialogMock.open).not.toHaveBeenCalled();
        expect(electronStub.installAppUpdate).toHaveBeenCalledTimes(1);

        // Reset pending quit via error push and add an active + scheduled job
        updateStatusHandler?.({
            ...BASE_UPDATE_STATUS,
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Error,
        });
        activeRecordings.set([createRecording(1, 'recording')]);
        scheduledRecordings.set([createRecording(2, 'scheduled')]);

        // Cancel in confirmation dialog prevents installAppUpdate
        dialogMock.open.mockReturnValueOnce({
            afterClosed: () => of(undefined),
        });
        expect(await installService.installAppUpdate()).toBeNull();
        expect(dialogMock.open).toHaveBeenCalledTimes(1);
        expect(electronStub.installAppUpdate).toHaveBeenCalledTimes(1);

        // Confirming proceeds with installAppUpdate and suspends duplicate close prompts
        dialogMock.open.mockReturnValueOnce({
            afterClosed: () => of(true),
        });
        await installService.installAppUpdate();
        expect(electronStub.installAppUpdate).toHaveBeenCalledTimes(2);

        closeRequestHandler?.({
            requestId: 100,
            activeCount: 1,
            scheduledCount: 1,
            intent: 'quit',
        });
        await flush();
        expect(dialogMock.open).toHaveBeenCalledTimes(2);
        expect(electronStub.respondDvrCloseConfirm).toHaveBeenCalledWith({
            requestId: 100,
            confirmed: true,
        });

        // If install aborts later, the guard resumes prompting
        updateStatusHandler?.({
            ...BASE_UPDATE_STATUS,
            status: ELECTRON_BRIDGE_APP_UPDATE_STATUSES.Error,
        });
        dialogMock.open.mockReturnValueOnce({
            afterClosed: () => of(false),
        });
        closeRequestHandler?.({
            requestId: 101,
            activeCount: 1,
            scheduledCount: 1,
            intent: 'close',
        });
        await flush();
        expect(dialogMock.open).toHaveBeenCalledTimes(3);
        expect(electronStub.respondDvrCloseConfirm).toHaveBeenCalledWith({
            requestId: 101,
            confirmed: false,
        });

        service.stop();
    });
});
