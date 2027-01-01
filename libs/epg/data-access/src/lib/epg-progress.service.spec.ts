import { TestBed } from '@angular/core/testing';
import {
    EpgImportProgress,
    EpgRuntimeBridgeService,
} from './epg-runtime-bridge.service';
import { SettingsStore, EpgSourceSettingsService } from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import { ELECTRON_BRIDGE_SECURITY_ERROR_CODES } from '@iptvnator/shared/interfaces';
import { EpgProgressService } from './epg-progress.service';

/** Spec-only double: capability flags are read-only getters on the real class. */
type WritablePartial<T> = { -readonly [K in keyof T]?: T[K] };

describe('EpgProgressService', () => {
    let epgBridge: WritablePartial<EpgRuntimeBridgeService>;
    let sources: { waitForReconciliation: jest.Mock };
    let notifications: { error: jest.Mock };
    let settingsStore: {
        getSettings: jest.Mock;
        getTrustOptions: jest.Mock;
        updateSettings: jest.Mock;
    };

    beforeEach(() => {
        sources = {
            waitForReconciliation: jest.fn().mockResolvedValue(undefined),
        };
        notifications = {
            error: jest.fn(),
        };
        epgBridge = {
            cancelFetch: jest.fn().mockResolvedValue({ success: true }),
            forceFetchEpg: jest.fn().mockResolvedValue({ success: true }),
            onProgress: jest.fn(),
            supportsCancel: true,
            supportsDataManagement: false,
            supportsProgress: true,
        };
        settingsStore = {
            getSettings: jest.fn(() => ({
                trustedPrivateNetworkEpgUrls: ['http://192.168.1.20/guide.xml'],
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            getTrustOptions: jest.fn(() => ({
                trustedPrivateNetworkEpgUrls: ['http://192.168.1.20/guide.xml'],
                trustedInsecureTlsHosts: ['playlist.local'],
            })),
            updateSettings: jest.fn().mockResolvedValue(undefined),
        };
    });

    afterEach(() => {
        jest.useRealTimers();
        TestBed.resetTestingModule();
        jest.restoreAllMocks();
    });

    function configureService(): EpgProgressService {
        TestBed.configureTestingModule({
            providers: [
                EpgProgressService,
                { provide: EpgSourceSettingsService, useValue: sources },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
                {
                    provide: SettingsStore,
                    useValue: settingsStore,
                },
                {
                    provide: NotificationService,
                    useValue: notifications,
                },
            ],
        });

        return TestBed.inject(EpgProgressService);
    }

    const url = 'https://example.com/epg.xml';
    const emit = (progress: EpgImportProgress) =>
        (epgBridge.onProgress as jest.Mock).mock.calls[0][0](progress);
    const errorRow = (source = url) =>
        emit({
            url: source,
            status: 'error',
            generation: 0,
            errorCode:
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate,
        });

    it('removes retained actionable errors when their source is cancelled', async () => {
        epgBridge.supportsDataManagement = true;
        const service = configureService();
        errorRow();
        emit({ url, status: 'cancelled', generation: 0 });
        expect(service.isVisible()).toBe(false);
        await service.retry(url);
        expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
    });

    it.each([true, false])(
        'waits for source reconciliation before retrying (removed=%s)',
        async (removed) => {
            epgBridge.supportsDataManagement = true;
            let finish!: () => void;
            sources.waitForReconciliation.mockReturnValue(
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
            );
            const service = configureService();
            errorRow();
            const retry = service.retry(url);
            expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
            if (removed) emit({ url, status: 'cancelled', generation: 0 });
            finish();
            await retry;
            expect(epgBridge.forceFetchEpg).toHaveBeenCalledTimes(
                removed ? 0 : 1
            );
        }
    );

    it.each(['private', 'tls'])(
        'does not retry a removed/replaced row after a pending %s trust write',
        async (kind) => {
            epgBridge.supportsDataManagement = true;
            let finish!: () => void;
            settingsStore.updateSettings.mockReturnValue(
                new Promise<void>((resolve) => {
                    finish = resolve;
                })
            );
            const service = configureService();
            errorRow();
            const retry =
                kind === 'private'
                    ? service.trustPrivateNetworkSourceAndRetry(url)
                    : service.trustInsecureTlsHostAndRetry(url);
            emit({ url, status: 'cancelled', generation: 0 });
            emit({ url, status: 'loading', generation: 2 });
            finish();
            await retry;
            expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
            expect(service.activeCount()).toBe(1);
        }
    );

    it('does not let an old dismissal timer remove a replacement import', () => {
        jest.useFakeTimers();
        const service = configureService();
        emit({ url, status: 'complete', generation: 0 });
        emit({ url, status: 'cancelled', generation: 0 });
        emit({ url, status: 'loading', generation: 2 });
        jest.advanceTimersByTime(5000);
        expect(service.activeCount()).toBe(1);
        jest.useRealTimers();
    });

    it('does not subscribe to progress events when EPG progress support is disabled', () => {
        epgBridge.supportsProgress = false;
        configureService();

        expect(epgBridge.onProgress).not.toHaveBeenCalled();
    });

    it('removes a retired queued import immediately on cancellation', () => {
        epgBridge.supportsProgress = true;
        const service = configureService();
        const listener = (epgBridge.onProgress as jest.Mock).mock.calls[0][0];
        const url = 'https://removed.example/guide.xml';
        listener({ url, status: 'queued' });
        expect(service.queuedCount()).toBe(1);
        listener({ url, status: 'cancelled' });
        expect(service.queuedCount()).toBe(0);
        expect(service.isVisible()).toBe(false);
    });

    it('keeps a replacement import when an older queued batch finally cancels', () => {
        epgBridge.supportsProgress = true;
        const service = configureService();
        const listener = (epgBridge.onProgress as jest.Mock).mock.calls[0][0];
        const url = 'https://readded.example/guide.xml';
        listener({ url, status: 'queued', generation: 0 });
        listener({ url, status: 'loading', generation: 2 });
        listener({ url, status: 'cancelled', generation: 0 });
        expect(service.activeCount()).toBe(1);
    });

    it('does not force retry when EPG data management is disabled', async () => {
        const service = configureService();

        errorRow();
        await service.retry('https://example.com/epg.xml');

        expect(epgBridge.forceFetchEpg).not.toHaveBeenCalled();
    });

    it('forces retry through the EPG runtime bridge when data management is enabled', async () => {
        epgBridge.supportsDataManagement = true;
        const service = configureService();

        errorRow();
        await service.retry('https://example.com/epg.xml');

        expect(epgBridge.forceFetchEpg).toHaveBeenCalledWith(
            'https://example.com/epg.xml',
            {
                trustedPrivateNetworkEpgUrls: ['http://192.168.1.20/guide.xml'],
                trustedInsecureTlsHosts: ['playlist.local'],
            }
        );
    });

    it('trusts a private-network source and retries it', async () => {
        epgBridge.supportsDataManagement = true;
        const service = configureService();

        errorRow('http://192.168.1.30/guide.xml');
        await service.trustPrivateNetworkSourceAndRetry(
            'http://192.168.1.30/guide.xml'
        );

        expect(settingsStore.updateSettings).toHaveBeenCalledWith({
            trustedPrivateNetworkEpgUrls: [
                'http://192.168.1.20/guide.xml',
                'http://192.168.1.30/guide.xml',
            ],
        });
        expect(epgBridge.forceFetchEpg).toHaveBeenCalledWith(
            'http://192.168.1.30/guide.xml',
            expect.any(Object)
        );
    });

    it('updates imports from EPG runtime bridge progress events', () => {
        let listener: ((progress: EpgImportProgress) => void) | undefined;
        epgBridge.onProgress = jest.fn((callback) => {
            listener = callback;
        });
        epgBridge.supportsProgress = true;
        const service = configureService();

        listener?.({
            url: 'https://example.com/epg.xml',
            status: 'loading',
        });

        expect(epgBridge.onProgress).toHaveBeenCalledTimes(1);
        expect(service.imports()).toEqual([
            {
                url: 'https://example.com/epg.xml',
                status: 'loading',
            },
        ]);
    });

    it('cancels an active or queued import and tracks in-flight cancelling state', async () => {
        let resolveCancel!: () => void;
        epgBridge.cancelFetch = jest.fn(
            () =>
                new Promise<{ success: boolean }>((resolve) => {
                    resolveCancel = () => resolve({ success: true });
                })
        );
        const service = configureService();
        emit({ url, status: 'loading', phase: 'saving', committedPrograms: 10000 });

        const cancelPromise = service.cancel(url);
        expect(service.isCancelling(url)).toBe(true);
        // Duplicate click while cancel is already in flight is ignored.
        await service.cancel(url);
        expect(epgBridge.cancelFetch).toHaveBeenCalledTimes(1);
        expect(epgBridge.cancelFetch).toHaveBeenCalledWith(url);

        resolveCancel();
        await cancelPromise;
        expect(service.isCancelling(url)).toBe(false);
    });

    it('does not invoke cancelFetch when cancel is unsupported or row is terminal', async () => {
        epgBridge.supportsCancel = false;
        const service = configureService();
        emit({ url, status: 'loading' });
        await service.cancel(url);
        expect(epgBridge.cancelFetch).not.toHaveBeenCalled();

        epgBridge.supportsCancel = true;
        emit({ url, status: 'complete' });
        await service.cancel(url);
        expect(epgBridge.cancelFetch).not.toHaveBeenCalled();
    });

    it('keeps the live row and Cancel action while notifying separately when cancelFetch rejects', async () => {
        const consoleErrorSpy = jest
            .spyOn(console, 'error')
            .mockImplementation();
        epgBridge.cancelFetch = jest
            .fn()
            .mockRejectedValue(new Error('worker stop failed'));
        const service = configureService();
        emit({
            url,
            status: 'loading',
            phase: 'saving',
            committedPrograms: 5000,
            stats: { totalChannels: 10, totalPrograms: 20000 },
        });

        await expect(service.cancel(url)).resolves.toBeUndefined();
        expect(service.isCancelling(url)).toBe(false);
        expect(notifications.error).toHaveBeenCalledWith('EPG.ERROR');
        expect(service.imports()).toEqual([
            {
                url,
                status: 'loading',
                phase: 'saving',
                committedPrograms: 5000,
                stats: { totalChannels: 10, totalPrograms: 20000 },
            },
        ]);
        consoleErrorSpy.mockRestore();
    });

    it('scopes cancelling state by generation so a newer queued refresh can be cancelled independently', async () => {
        const resolvers: Array<() => void> = [];
        epgBridge.cancelFetch = jest.fn(
            () =>
                new Promise<{ success: boolean }>((resolve) => {
                    resolvers.push(() => resolve({ success: true }));
                })
        );
        const service = configureService();
        emit({ url, status: 'loading', generation: 1 });

        const firstCancel = service.cancel(url);
        expect(service.isCancelling(url)).toBe(true);

        // Newer queued refresh arrives before the first worker finishes shutting down.
        emit({ url, status: 'queued', queuePosition: 1, generation: 2, importId: 2 });
        expect(service.isCancelling(url)).toBe(false);

        const secondCancel = service.cancel(url);
        expect(service.isCancelling(url)).toBe(true);
        expect(epgBridge.cancelFetch).toHaveBeenCalledTimes(2);
        expect(epgBridge.cancelFetch).toHaveBeenLastCalledWith(url, 2);

        // First cancel finishing must not clear the newer generation's cancelling flag.
        resolvers[0]();
        await firstCancel;
        expect(service.isCancelling(url)).toBe(true);

        resolvers[1]();
        await secondCancel;
        expect(service.isCancelling(url)).toBe(false);
    });

    it('ignores a stale row cancel click when the row has already been replaced', async () => {
        const service = configureService();
        emit({ url, status: 'loading', generation: 1, importId: 2 });

        await service.cancel(url, { generation: 1, importId: 1 });
        expect(epgBridge.cancelFetch).not.toHaveBeenCalled();

        await service.cancel(url, { generation: 1, importId: 2 });
        expect(epgBridge.cancelFetch).toHaveBeenCalledWith(url, 2);
    });
});
