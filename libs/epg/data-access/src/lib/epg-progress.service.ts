import { Injectable, computed, inject, signal } from '@angular/core';
import {
    ELECTRON_BRIDGE_SECURITY_ERROR_CODES,
    normalizeHost,
} from '@iptvnator/shared/interfaces';
import {
    EpgPreferencesService,
    SettingsStore,
    EpgSourceSettingsService,
} from '@iptvnator/services';
import { NotificationService } from '@iptvnator/services/notifications';
import {
    EpgImportProgress,
    EpgRuntimeBridgeService,
} from './epg-runtime-bridge.service';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('EPG');

@Injectable({ providedIn: 'root' })
export class EpgProgressService {
    private readonly epgBridge = inject(EpgRuntimeBridgeService);
    private readonly settingsStore = inject(SettingsStore);
    private readonly epgPreferences = inject(EpgPreferencesService);
    private readonly sources = inject(EpgSourceSettingsService);
    private readonly notifications = inject(NotificationService, {
        optional: true,
    });
    private readonly importsMap = signal<Map<string, EpgImportProgress>>(
        new Map()
    );
    private readonly cancellingKeys = signal<ReadonlyMap<string, string>>(
        new Map()
    );
    private initialized = false;

    get canCancel(): boolean {
        return this.epgBridge.supportsCancel;
    }

    readonly imports = computed(() => Array.from(this.importsMap().values()));
    readonly hasActiveImports = computed(() =>
        this.imports().some((item) => item.status === 'loading')
    );
    readonly activeCount = computed(
        () => this.imports().filter((item) => item.status === 'loading').length
    );
    readonly queuedImports = computed(() =>
        this.imports()
            .filter((item) => item.status === 'queued')
            .sort((a, b) => (a.queuePosition ?? 0) - (b.queuePosition ?? 0))
    );
    readonly queuedCount = computed(() => this.queuedImports().length);
    readonly isVisible = computed(
        () => this.epgPreferences.enabled() && this.imports().length > 0
    );

    constructor() {
        this.initializeListener();
    }

    isCancelling(url: string): boolean {
        const progress = this.importsMap().get(url);
        if (!progress) return false;
        return (
            this.cancellingKeys().get(url) === this.getProgressKey(progress)
        );
    }

    async cancel(
        url: string,
        target?: { generation?: number; importId?: number }
    ): Promise<void> {
        const progress = this.importsMap().get(url);
        if (
            !this.canCancel ||
            !progress ||
            (progress.status !== 'loading' && progress.status !== 'queued')
        ) {
            return;
        }
        if (
            target &&
            ((target.generation ?? 0) !== (progress.generation ?? 0) ||
                target.importId !== progress.importId)
        ) {
            return;
        }
        const cancelKey = this.getProgressKey(progress);
        if (this.cancellingKeys().get(url) === cancelKey) {
            return;
        }
        this.cancellingKeys.update((current) => {
            const next = new Map(current);
            next.set(url, cancelKey);
            return next;
        });
        try {
            await (progress.importId === undefined
                ? this.epgBridge.cancelFetch(url)
                : this.epgBridge.cancelFetch(url, progress.importId));
        } catch (error) {
            logger.error('Failed to cancel EPG import:', error);
            this.notifications?.error('EPG.ERROR');
        } finally {
            this.cancellingKeys.update((current) => {
                if (current.get(url) !== cancelKey) return current;
                const next = new Map(current);
                next.delete(url);
                return next;
            });
        }
    }

    dismiss(url: string): void {
        this.removeImport(url);
    }

    dismissAll(): void {
        this.importsMap.set(new Map());
        this.cancellingKeys.set(new Map());
    }

    async retry(url: string): Promise<void> {
        const progress = this.importsMap().get(url);
        if (
            progress?.status !== 'error' ||
            !this.epgBridge.supportsDataManagement
        )
            return;
        // A settings save may already be retiring this row. Never bypass its
        // ownership reconciliation by starting a new force-fetch generation.
        await this.sources.waitForReconciliation();
        if (this.importsMap().get(url) !== progress) return;
        this.removeImport(url);
        await this.epgBridge.forceFetchEpg(
            url,
            this.settingsStore.getTrustOptions()
        );
    }

    async trustPrivateNetworkSourceAndRetry(url: string): Promise<void> {
        const progress = this.importsMap().get(url);
        if (progress?.status !== 'error') return;
        const settings = this.settingsStore.getSettings();
        const trustedUrls = new Set(
            settings.trustedPrivateNetworkEpgUrls ?? []
        );
        trustedUrls.add(url.trim());

        await this.settingsStore.updateSettings({
            trustedPrivateNetworkEpgUrls: Array.from(trustedUrls),
        });
        if (this.importsMap().get(url) === progress) await this.retry(url);
    }

    async trustInsecureTlsHostAndRetry(
        url: string,
        host?: string
    ): Promise<void> {
        const progress = this.importsMap().get(url);
        if (progress?.status !== 'error') return;
        const trustedHost = host ?? this.getHostname(url);
        if (!trustedHost) {
            return;
        }

        const settings = this.settingsStore.getSettings();
        const trustedHosts = new Set(
            (settings.trustedInsecureTlsHosts ?? []).map((item) =>
                normalizeHost(item)
            )
        );
        trustedHosts.add(normalizeHost(trustedHost));

        await this.settingsStore.updateSettings({
            trustedInsecureTlsHosts: Array.from(trustedHosts),
        });
        if (this.importsMap().get(url) === progress) await this.retry(url);
    }

    private initializeListener(): void {
        if (this.initialized) {
            return;
        }
        this.initialized = true;

        if (this.epgBridge.supportsProgress) {
            this.epgBridge.onProgress((data) => {
                this.updateProgress(data);
            });
        }
    }

    private updateProgress(progress: EpgImportProgress): void {
        const current = this.importsMap().get(progress.url);
        const incomingGen = progress.generation ?? 0;
        const currentGen = current?.generation ?? 0;
        if (incomingGen < currentGen) return;
        if (
            incomingGen === currentGen &&
            progress.importId !== undefined &&
            current?.importId !== undefined &&
            progress.importId < current.importId
        ) {
            return;
        }
        if (progress.status === 'cancelled') {
            this.removeImport(progress.url);
            return;
        }
        this.importsMap.update((current) => {
            const updated = new Map(current);
            updated.set(progress.url, progress);
            return updated;
        });

        if (
            progress.status === 'complete' ||
            (progress.status === 'error' && !this.isActionableError(progress))
        ) {
            setTimeout(() => {
                if (this.importsMap().get(progress.url) === progress)
                    this.removeImport(progress.url);
            }, 5000);
        }
    }

    private isActionableError(progress: EpgImportProgress): boolean {
        return (
            progress.errorCode ===
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.EpgPrivateNetworkBlocked ||
            progress.errorCode ===
                ELECTRON_BRIDGE_SECURITY_ERROR_CODES.InvalidTlsCertificate
        );
    }

    private getHostname(url: string): string | undefined {
        try {
            return new URL(url).hostname;
        } catch {
            return undefined;
        }
    }

    private getProgressKey(progress: EpgImportProgress): string {
        return `${progress.generation ?? 0}:${progress.importId ?? 0}`;
    }

    private removeImport(url: string): void {
        this.importsMap.update((current) => {
            const updated = new Map(current);
            updated.delete(url);
            return updated;
        });
        this.cancellingKeys.update((current) => {
            if (!current.has(url)) return current;
            const next = new Map(current);
            next.delete(url);
            return next;
        });
    }
}
