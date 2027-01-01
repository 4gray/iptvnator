import {
    Component,
    computed,
    input,
    output,
    signal,
    ChangeDetectionStrategy,
} from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { provideRouter, RouterOutlet } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { DataService } from '@iptvnator/services';
import { SourceChoiceService } from '@iptvnator/portal/shared/data-access';
import { XtreamContentInitBlockReason } from '@iptvnator/portal/xtream/data-access';
import { XtreamStore } from '@iptvnator/portal/xtream/data-access/store';
import { XtreamCachedOfflineNoticeComponent } from './xtream-cached-offline-notice.component';
import { XtreamContentGateComponent } from './xtream-content-gate.component';

@Component({
    selector: 'app-playlist-error-view',
    standalone: true,
    changeDetection: ChangeDetectionStrategy.Eager,
    template: `
        <div class="mock-error" [attr.data-signal]="signal()">
            <span class="mock-error__note">{{ note() }}</span>
            <span class="mock-error__title">{{ title() }}</span>
            <span class="mock-error__description">{{ description() }}</span>
            @if (retryable()) {
                <button type="button" (click)="retry.emit()">Retry</button>
            }
        </div>
    `,
})
class MockPlaylistErrorViewComponent {
    readonly title = input<string>('');
    readonly description = input<string | undefined>(undefined);
    readonly variant = input<'error' | 'offline'>('error');
    readonly retryable = input(false);
    readonly signal = input<string | null>(null);
    readonly note = input<string | null>(null);
    readonly retry = output<void>();
}

describe('XtreamContentGateComponent', () => {
    let fixture: ComponentFixture<XtreamContentGateComponent>;
    const contentInitBlockReason = signal<XtreamContentInitBlockReason | null>(
        null
    );
    const isContentInitialized = signal(false);
    const activeImportSessionId = signal<string | null>(null);
    const isPendingRestoreBlocked = signal(false);
    const isAwaitingRestoreImport = signal(false);
    const portalStatus = signal<
        'active' | 'inactive' | 'expired' | 'unavailable'
    >('active');
    const portalExpiresAtSeconds = signal<number | null>(null);
    const playlistId = signal<string | null>('demo-a');
    const retryContentInitialization = jest.fn().mockResolvedValue(undefined);

    beforeEach(async () => {
        contentInitBlockReason.set(null);
        isContentInitialized.set(false);
        activeImportSessionId.set(null);
        isPendingRestoreBlocked.set(false);
        isAwaitingRestoreImport.set(false);
        portalStatus.set('active');
        portalExpiresAtSeconds.set(null);
        playlistId.set('demo-a');
        retryContentInitialization.mockClear();

        await TestBed.configureTestingModule({
            imports: [XtreamContentGateComponent],
            providers: [
                provideRouter([]),
                { provide: DataService, useValue: {} },
                {
                    provide: SourceChoiceService,
                    useValue: { sources: () => new Map() },
                },
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (
                            key: string,
                            params?: Record<string, string>
                        ) =>
                            params
                                ? `${key} ${Object.values(params).join(' ')}`
                                : key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
                {
                    provide: XtreamStore,
                    useValue: {
                        contentInitBlockReason,
                        isContentBlocked: computed(
                            () =>
                                !!contentInitBlockReason() ||
                                isPendingRestoreBlocked()
                        ),
                        isContentInitialized,
                        activeImportSessionId,
                        isPendingRestoreBlocked,
                        isAwaitingRestoreImport,
                        portalStatus,
                        isPortalStatusKnown: signal(true),
                        portalExpiresAtSeconds,
                        playlistId,
                        retryContentInitialization,
                    },
                },
            ],
        })
            .overrideComponent(XtreamContentGateComponent, {
                set: {
                    imports: [
                        MatButtonModule,
                        MatIconModule,
                        MockPlaylistErrorViewComponent,
                        RouterOutlet,
                        TranslatePipe,
                        XtreamCachedOfflineNoticeComponent,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(XtreamContentGateComponent);
    });

    it.each([
        ['cancelled', 'PORTALS.ERROR_VIEW.IMPORT_CANCELLED.TITLE'],
        ['expired', 'PORTALS.ERROR_VIEW.ACCOUNT_EXPIRED.TITLE'],
        ['inactive', 'PORTALS.ERROR_VIEW.ACCOUNT_INACTIVE.TITLE'],
        ['unavailable', 'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE'],
        [
            'response-too-large',
            'PORTALS.ERROR_VIEW.PROVIDER_RESPONSE_TOO_LARGE.TITLE',
        ],
        [
            'movie-list-too-large',
            'PORTALS.ERROR_VIEW.MOVIE_LIST_TOO_LARGE.TITLE',
        ],
        ['error', 'PORTALS.ERROR_VIEW.UNKNOWN_ERROR.TITLE'],
    ] as const)(
        'renders the blocked error state for %s imports',
        (reason, expectedTitleKey) => {
            contentInitBlockReason.set(reason);
            fixture.detectChanges();

            const title = fixture.nativeElement.querySelector(
                '.mock-error__title'
            ) as HTMLElement | null;
            expect(title?.textContent?.trim()).toBe(expectedTitleKey);
        }
    );

    it('keeps the child outlet available when there is no block reason', () => {
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.mock-error')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('router-outlet')
        ).not.toBeNull();
    });

    it('marks the catalog ready once initialization and its import session finish', () => {
        const readiness = () =>
            fixture.nativeElement
                .querySelector('.xtream-route-content')
                ?.getAttribute('data-xtream-catalog-ready');

        fixture.detectChanges();
        expect(readiness()).toBe('false');

        activeImportSessionId.set('test-session');
        isContentInitialized.set(true);
        fixture.detectChanges();
        expect(readiness()).toBe('false');

        activeImportSessionId.set(null);
        fixture.detectChanges();
        expect(readiness()).toBe('true');
    });

    it('keeps the child outlet unavailable while parked state is pending', () => {
        isPendingRestoreBlocked.set(true);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('router-outlet')).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.mock-error')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('button')).not.toBeNull();
    });

    it('shows an inline warning when cached content remains available offline', () => {
        isContentInitialized.set(true);
        portalStatus.set('unavailable');
        fixture.detectChanges();

        const warning = fixture.nativeElement.querySelector(
            '[data-testid="xtream-offline-warning"]'
        ) as HTMLElement | null;

        expect(warning?.textContent).toContain(
            'PORTALS.ERROR_VIEW.PORTAL_UNAVAILABLE.TITLE'
        );
        expect(
            fixture.nativeElement.querySelector('router-outlet')
        ).not.toBeNull();
    });

    it('retries content initialization from the blocked state', () => {
        contentInitBlockReason.set('cancelled');
        fixture.detectChanges();

        const retryButton = fixture.nativeElement.querySelector(
            'button'
        ) as HTMLButtonElement | null;
        retryButton?.click();

        expect(retryContentInitialization).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['unavailable', 'no-signal'],
        ['expired', 'off-air'],
        ['inactive', 'scrambled'],
        ['error', 'interference'],
        ['cancelled', null],
        ['response-too-large', null],
        ['movie-list-too-large', null],
    ] as const)(
        'picks the signal screen for %s sources',
        (reason, expectedSignal) => {
            contentInitBlockReason.set(reason);
            fixture.detectChanges();

            const view = fixture.nativeElement.querySelector(
                '.mock-error'
            ) as HTMLElement;
            expect(view.getAttribute('data-signal')).toBe(expectedSignal);
        }
    );

    it('shows the expiry date of an expired account', () => {
        contentInitBlockReason.set('expired');
        portalExpiresAtSeconds.set(Date.UTC(2026, 10, 30) / 1000);
        fixture.detectChanges();

        const note = fixture.nativeElement.querySelector(
            '.mock-error__note'
        ) as HTMLElement;
        expect(note.textContent).toContain('PORTALS.SIGNAL_VIEW.EXPIRED_ON');
        expect(note.textContent).toContain('2026');
    });

    it('counts down and retries an unreachable source by itself', () => {
        jest.useFakeTimers();
        try {
            contentInitBlockReason.set('unavailable');
            fixture.detectChanges();
            TestBed.tick();
            fixture.detectChanges();

            const note = () =>
                (
                    fixture.nativeElement.querySelector(
                        '.mock-error__note'
                    ) as HTMLElement
                ).textContent;
            expect(note()).toContain('PORTALS.SIGNAL_VIEW.NEXT_TRY 0:30');

            jest.advanceTimersByTime(29_000);
            fixture.detectChanges();
            expect(note()).toContain('0:01');
            expect(retryContentInitialization).not.toHaveBeenCalled();

            jest.advanceTimersByTime(1_000);
            fixture.detectChanges();
            expect(retryContentInitialization).toHaveBeenCalledTimes(1);
            // Still unreachable: the next wait is longer.
            expect(note()).toContain('1:00');

            // Another unreachable source starts again at the first step.
            playlistId.set('demo-b');
            TestBed.tick();
            fixture.detectChanges();
            expect(note()).toContain('0:30');
        } finally {
            jest.useRealTimers();
        }
    });

    it('shows neither the error nor the content while a refresh awaits its restore', () => {
        isPendingRestoreBlocked.set(true);
        isAwaitingRestoreImport.set(true);
        fixture.detectChanges();

        expect(fixture.nativeElement.querySelector('.mock-error')).toBeNull();
        expect(fixture.nativeElement.querySelector('router-outlet')).toBeNull();

        // Restore still pending once the import ended: a real failure.
        isAwaitingRestoreImport.set(false);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.mock-error')
        ).not.toBeNull();
    });
});
