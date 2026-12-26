import {
    ChangeDetectionStrategy,
    Component,
    computed,
    inject,
    signal,
} from '@angular/core';
import { MAT_DIALOG_DATA } from '@angular/material/dialog';
import {
    XtreamAccountInfo,
    XtreamApiService,
} from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import {
    AccountInfoDialogComponent,
    type AccountInfoChip,
    type AccountInfoLoadState,
    type AccountInfoMessage,
    type AccountInfoPanel,
    type AccountInfoPill,
    type AccountInfoRow,
    type AccountInfoStat,
    type AccountInfoText,
} from '@iptvnator/portal/shared/ui';
import { createLogger } from '@iptvnator/portal/shared/util';
import { DataService } from '@iptvnator/services';
import { resetHostConnectivityGuard } from '@iptvnator/services/host-connectivity-reset';
import {
    isHostConnectivityFastFailMessage,
    resolveXtreamPortalStatus,
    type XtreamAccountInfoDialogData,
    type XtreamAccountInfoDialogPlaylist,
} from '@iptvnator/shared/interfaces';

@Component({
    selector: 'app-account-info',
    imports: [AccountInfoDialogComponent],
    templateUrl: './account-info.component.html',
    styleUrl: './account-info.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AccountInfoComponent {
    readonly data =
        inject<XtreamAccountInfoDialogData | null>(MAT_DIALOG_DATA, {
            optional: true,
        }) ?? {};
    private readonly dataService = inject(DataService);
    private readonly xtreamApiService = inject(XtreamApiService);
    private readonly xtreamStore = inject(XtreamStore);
    private readonly logger = createLogger('XtreamAccountInfo');

    readonly currentPlaylist = computed<XtreamAccountInfoDialogPlaylist | null>(
        () => this.data.playlist ?? this.xtreamStore.currentPlaylist()
    );
    readonly loadState = signal<AccountInfoLoadState>('loading');
    readonly requestsPaused = signal(false);
    readonly accountInfo = signal<XtreamAccountInfo | null>(null);

    readonly isActive = computed(
        () => resolveXtreamPortalStatus(this.accountInfo()) === 'active'
    );
    readonly isTrial = computed(
        () => this.accountInfo()?.user_info?.is_trial === '1'
    );
    readonly playlistLabel = computed(() => {
        const playlist = this.currentPlaylist();
        const info = this.accountInfo();

        return (
            playlist?.title ||
            playlist?.name ||
            info?.server_info?.url ||
            info?.user_info?.username ||
            '-'
        );
    });
    readonly activeConnections = computed(() =>
        this.parseNumber(this.accountInfo()?.user_info?.active_cons)
    );
    readonly maxConnections = computed(() =>
        this.parseNumber(this.accountInfo()?.user_info?.max_connections)
    );
    readonly connectionUsagePercent = computed(() => {
        const maxConnections = this.maxConnections();

        if (maxConnections <= 0) {
            return 0;
        }

        return Math.min(
            100,
            Math.round((this.activeConnections() / maxConnections) * 100)
        );
    });
    readonly activeConnectionsLabel = computed(
        () =>
            `${this.activeConnections()}/${Math.max(this.maxConnections(), 0)}`
    );
    readonly formattedExpDate = computed(() =>
        this.formatUnixDate(this.accountInfo()?.user_info?.exp_date)
    );
    readonly formattedCreatedDate = computed(() =>
        this.formatUnixDate(this.accountInfo()?.user_info?.created_at)
    );
    readonly allowedFormats = computed(
        () => this.accountInfo()?.user_info?.allowed_output_formats ?? []
    );
    readonly ports = computed<AccountInfoChip[]>(() => {
        const serverInfo = this.accountInfo()?.server_info;

        return [
            {
                labelKey: 'XTREAM.ACCOUNT_INFO.HTTP_PORT',
                value: serverInfo?.port || '-',
            },
            {
                labelKey: 'XTREAM.ACCOUNT_INFO.HTTPS_PORT',
                value: serverInfo?.https_port || '-',
            },
            {
                labelKey: 'XTREAM.ACCOUNT_INFO.RTMP_PORT',
                value: serverInfo?.rtmp_port || '-',
            },
        ];
    });
    readonly heroStats = computed<AccountInfoStat[]>(() => [
        {
            icon: 'bolt',
            labelKey: 'XTREAM.ACCOUNT_INFO.ACTIVE_CONNECTIONS',
            value: this.activeConnectionsLabel(),
            meter: this.connectionUsagePercent(),
        },
        {
            icon: 'live_tv',
            labelKey: 'XTREAM.ACCOUNT_INFO.LIVE_TV',
            value: this.formatOptionalCount(this.data.liveStreamsCount),
            meter: null,
        },
        {
            icon: 'movie',
            labelKey: 'XTREAM.ACCOUNT_INFO.MOVIES',
            value: this.formatOptionalCount(this.data.vodStreamsCount),
            meter: null,
        },
        {
            icon: 'tv',
            labelKey: 'XTREAM.ACCOUNT_INFO.TV_SERIES',
            value: this.formatOptionalCount(this.data.seriesCount),
            meter: null,
        },
    ]);
    readonly userDetails = computed<AccountInfoRow[]>(() => [
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.STATUS',
            value: this.accountInfo()?.user_info?.status || '-',
            tone: this.isActive() ? 'positive' : undefined,
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.USERNAME',
            value: this.accountInfo()?.user_info?.username || '-',
            mono: true,
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.ACTIVE_CONNECTIONS',
            value: this.activeConnectionsLabel(),
            tone: 'accent',
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.CREATED',
            value: this.formattedCreatedDate(),
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.EXPIRES',
            value: this.formattedExpDate(),
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.TRIAL_ACCOUNT',
            value: this.isTrial()
                ? 'XTREAM.ACCOUNT_INFO.YES'
                : 'XTREAM.ACCOUNT_INFO.NO',
            translateValue: true,
            tone: this.isTrial() ? 'warning' : undefined,
        },
    ]);
    readonly serverDetails = computed<AccountInfoRow[]>(() => [
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.URL',
            value: this.accountInfo()?.server_info?.url || '-',
            mono: true,
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.PROTOCOL',
            value: this.accountInfo()?.server_info?.server_protocol || '-',
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.TIMEZONE',
            value: this.accountInfo()?.server_info?.timezone || '-',
        },
        {
            labelKey: 'XTREAM.ACCOUNT_INFO.SERVER_TIME',
            value: this.accountInfo()?.server_info?.time_now || '-',
            mono: true,
        },
    ]);

    readonly pills = computed<AccountInfoPill[]>(() => {
        const info = this.accountInfo();
        if (!info) {
            return [];
        }

        const pills: AccountInfoPill[] = [
            {
                text: info.user_info.status || '-',
                modifier: this.isActive() ? 'active' : undefined,
            },
        ];
        if (this.isTrial()) {
            pills.push({
                text: 'XTREAM.ACCOUNT_INFO.TRIAL_ACCOUNT',
                translate: true,
                modifier: 'trial',
            });
        }
        return pills;
    });
    readonly eyebrow = computed<AccountInfoText[]>(() => {
        const serverInfo = this.accountInfo()?.server_info;
        if (!serverInfo) {
            return [{ text: 'Xtream' }];
        }

        const segments: AccountInfoText[] = [
            { text: serverInfo.server_protocol || 'Xtream' },
        ];
        if (serverInfo.timezone) {
            segments.push({ text: serverInfo.timezone });
        }
        return segments;
    });
    readonly message = computed<AccountInfoMessage | null>(() => {
        const text = this.accountInfo()?.user_info?.message;
        return text ? { text } : null;
    });
    readonly panels = computed<AccountInfoPanel[]>(() => [
        {
            titleKey: 'XTREAM.ACCOUNT_INFO.USER_INFO',
            rows: this.userDetails(),
            chips: {
                labelKey: 'XTREAM.ACCOUNT_INFO.ALLOWED_FORMATS',
                items: this.allowedFormats().map((value) => ({ value })),
            },
        },
        {
            titleKey: 'XTREAM.ACCOUNT_INFO.SERVER_INFO',
            rows: this.serverDetails(),
            chips: {
                labelKey: 'XTREAM.ACCOUNT_INFO.PORTS',
                mono: true,
                items: this.ports(),
            },
        },
    ]);

    constructor() {
        void this.load();
    }

    /**
     * The template's Retry button. Clears the main process' connectivity guard
     * first: the account request is exactly what a tripped guard fast-fails, so
     * without this the button would do nothing for the guard's whole window.
     * The automatic first load deliberately does not reset — only an explicit
     * user action means "contact this host now".
     */
    async reload(): Promise<void> {
        await resetHostConnectivityGuard(
            this.dataService,
            this.currentPlaylist()?.serverUrl
        );
        await this.load();
    }

    private async load(): Promise<void> {
        this.requestsPaused.set(false);
        const playlist = this.currentPlaylist();

        if (!playlist?.serverUrl || !playlist.username || !playlist.password) {
            this.loadState.set('error');
            this.accountInfo.set(null);
            return;
        }

        this.loadState.set('loading');

        try {
            const accountInfo = await this.xtreamApiService.getAccountInfo({
                serverUrl: playlist.serverUrl,
                username: playlist.username,
                password: playlist.password,
                userAgent: playlist.userAgent?.trim() || undefined,
            });

            this.accountInfo.set(accountInfo);
            this.loadState.set('ready');
        } catch (error) {
            this.requestsPaused.set(
                isHostConnectivityFastFailMessage(
                    error instanceof Error ? error.message : error
                )
            );
            this.logger.error('Failed to fetch account info', error);
            this.accountInfo.set(null);
            this.loadState.set('error');
        }
    }

    private formatUnixDate(timestamp?: string): string {
        const value = Number.parseInt(timestamp ?? '', 10);

        if (!Number.isFinite(value) || value <= 0) {
            return '-';
        }

        return new Date(value * 1000).toLocaleDateString();
    }

    private parseNumber(value?: string): number {
        const parsed = Number.parseInt(value ?? '', 10);
        return Number.isFinite(parsed) ? parsed : 0;
    }

    private formatOptionalCount(value?: number): string {
        return Number.isFinite(value) ? String(value) : '-';
    }
}
