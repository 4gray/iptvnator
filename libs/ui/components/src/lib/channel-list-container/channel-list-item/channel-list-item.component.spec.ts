import type { Mock } from 'vitest';
import { DatePipe } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { SettingsStore } from '@iptvnator/services';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import { ChannelListItemComponent } from './channel-list-item.component';

describe('ChannelListItemComponent', () => {
    let fixture: ComponentFixture<ChannelListItemComponent>;
    let programmeDialog: { open: Mock };

    beforeEach(async () => {
        programmeDialog = {
            open: vi.fn(),
        };

        await TestBed.configureTestingModule({
            imports: [
                ChannelListItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: EpgProgrammeDialogService,
                    useValue: programmeDialog,
                },
            ],
        }).compileComponents();

        fixture = TestBed.createComponent(ChannelListItemComponent);
    });

    it('disables only favorite edits while membership is unknown', () => {
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.componentRef.setInput('canFavorite', false);
        fixture.detectChanges();
        const toggled = vi.fn();
        fixture.componentInstance.favoriteToggled.subscribe(toggled);
        const button = fixture.nativeElement.querySelector(
            'button.favorite-button'
        ) as HTMLButtonElement;
        expect(button.disabled).toBe(true);
        expect(
            fixture.nativeElement.querySelector('button.channel-content')
                .disabled
        ).toBe(false);
        button.click();
        expect(toggled).not.toHaveBeenCalled();
        fixture.componentRef.setInput('canFavorite', true);
        fixture.detectChanges();
        button.click();
        expect(toggled).toHaveBeenCalledTimes(1);
    });

    it('shows the next logo again after a failed one, as a recycled row', () => {
        fixture.componentRef.setInput('name', 'Synthetic One');
        fixture.componentRef.setInput('logo', 'https://logos.invalid/one.png');
        fixture.detectChanges();
        const img = (): HTMLImageElement =>
            fixture.nativeElement.querySelector('img.channel-logo');
        img().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(img().style.display).toBe('none');
        expect(
            fixture.nativeElement.querySelector('.channel-logo-fallback')
        ).not.toBeNull();

        fixture.componentRef.setInput('name', 'Synthetic Two');
        fixture.componentRef.setInput('logo', 'https://logos.invalid/two.png');
        fixture.detectChanges();

        expect(img().style.display).toBe('');
        expect(
            fixture.nativeElement.querySelector('.channel-logo-fallback')
        ).toBeNull();
    });

    it('exposes a separate keyboard activation button without nesting row actions', () => {
        fixture.componentRef.setInput('name', 'News');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.detectChanges();
        const primary = fixture.nativeElement.querySelector(
            'button.channel-content'
        );
        expect(primary).not.toBeNull();
        expect(primary?.querySelector('button')).toBeNull();
        const activated = vi.fn();
        const clicked = vi.fn();
        fixture.componentInstance.keyboardActivated.subscribe(activated);
        fixture.componentInstance.clicked.subscribe(clicked);
        primary?.click();
        expect(activated).toHaveBeenCalledTimes(1);
        expect(clicked).not.toHaveBeenCalled();
    });

    it('keeps visible programme metadata in the main button accessible name', () => {
        fixture.componentRef.setInput('name', 'News');
        fixture.componentRef.setInput('epgProgram', {
            start: '2026-11-02T19:00:00Z',
            stop: '2026-11-02T20:00:00Z',
            channel: '1',
            title: 'Evening bulletin',
            desc: null,
            category: null,
        });
        fixture.detectChanges();
        const button = fixture.nativeElement.querySelector(
            'button.channel-content'
        ) as HTMLButtonElement;
        expect(button.getAttribute('aria-label')).toBeNull();
        expect(button.textContent).toContain('Evening bulletin');
    });

    it('formats preview times from timestamp fields when raw strings are offset', () => {
        const startTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const stopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const program: EpgProgram = {
            start: '2026-04-05 03:00:00',
            stop: '2026-04-05 03:30:00',
            channel: 'channel-1',
            title: 'Current Show',
            desc: 'Current description',
            category: null,
            startTimestamp,
            stopTimestamp,
        };

        fixture.componentRef.setInput('name', 'Cartoon Network');
        fixture.componentRef.setInput('epgProgram', program);
        fixture.componentRef.setInput('showProgramInfoButton', false);
        fixture.detectChanges();

        const times = Array.from(
            fixture.nativeElement.querySelectorAll('.epg-time'),
            (element: Element) => element.textContent?.trim() ?? ''
        );
        const datePipe = new DatePipe('en-US');

        expect(times).toEqual([
            datePipe.transform(startTimestamp * 1000, 'HH:mm') ?? '',
            datePipe.transform(stopTimestamp * 1000, 'HH:mm') ?? '',
        ]);
    });

    it('hides the no-program placeholder for radio items without EPG data', () => {
        fixture.componentRef.setInput('name', 'Radio One');
        fixture.componentRef.setInput('showEpg', true);
        fixture.componentRef.setInput('isRadio', true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.epg-placeholder')
        ).toBeNull();
        expect(
            fixture.nativeElement
                .querySelector('.channel-list-item')
                .classList.contains('compact')
        ).toBe(false);
    });

    it('uses compact density when a radio consumer disables EPG', () => {
        fixture.componentRef.setInput('name', 'Radio One');
        fixture.componentRef.setInput('showEpg', false);
        fixture.componentRef.setInput('isRadio', true);
        fixture.detectChanges();

        expect(
            fixture.nativeElement
                .querySelector('.channel-list-item')
                .classList.contains('compact')
        ).toBe(true);
    });

    it('stacks the favorite button above the reserved programme-info slot', () => {
        const program: EpgProgram = {
            start: '2026-04-05 05:30:00',
            stop: '2026-04-05 06:00:00',
            channel: 'channel-1',
            title: 'Current Show',
            desc: 'Current description',
            category: null,
        };
        fixture.componentRef.setInput('name', 'Ordered Channel');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.componentRef.setInput('epgProgram', program);
        fixture.detectChanges();

        const buttons = Array.from(
            fixture.nativeElement.querySelectorAll('.action-buttons button'),
            (element: Element) => element.className
        );
        expect(buttons).toHaveLength(2);
        expect(buttons[0]).toContain('favorite-button');
        expect(buttons[1]).toContain('program-info-button');
        expect(buttons[1]).not.toContain('slot-empty');
    });

    it('opens the programme through the shared dialog service', () => {
        const program: EpgProgram = {
            start: '2026-04-05 05:30:00',
            stop: '2026-04-05 06:00:00',
            channel: 'channel-1',
            title: 'Current Show',
            desc: 'Current description',
            category: null,
        };
        fixture.componentRef.setInput('name', 'Info Channel');
        fixture.componentRef.setInput('epgProgram', program);
        fixture.detectChanges();

        // The service owns the open config, so the row opens the dialog at
        // the same width as the timeline, list and guide.
        fixture.nativeElement.querySelector('.program-info-button').click();

        expect(programmeDialog.open).toHaveBeenCalledTimes(1);
        expect(programmeDialog.open).toHaveBeenCalledWith(program);
    });

    it('keeps an inert info slot while the row has no programme', () => {
        fixture.componentRef.setInput('name', 'No EPG Yet');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.detectChanges();

        // The slot must exist (reserving the geometry) but be inert, so the
        // star above it never shifts when EPG data arrives later.
        const slot = fixture.nativeElement.querySelector(
            '.program-info-button'
        );
        expect(slot).not.toBeNull();
        expect(slot.classList.contains('slot-empty')).toBe(true);
        expect(slot.disabled).toBe(true);

        slot.click();
        expect(programmeDialog.open).not.toHaveBeenCalled();
    });

    it('keeps one name on the favorite toggle and reports its state', () => {
        fixture.componentRef.setInput('name', 'Starred');
        fixture.componentRef.setInput('showFavoriteButton', true);
        fixture.detectChanges();
        const toggle = fixture.nativeElement.querySelector('.favorite-button');
        expect(toggle.getAttribute('aria-label')).toBe('CHANNELS.FAVORITE');
        expect(toggle.getAttribute('aria-pressed')).toBe('false');
        expect(toggle.textContent.trim()).toBe('favorite_border');

        fixture.componentRef.setInput('isFavorite', true);
        fixture.detectChanges();
        expect(toggle.getAttribute('aria-label')).toBe('CHANNELS.FAVORITE');
        expect(toggle.getAttribute('aria-pressed')).toBe('true');
        expect(toggle.textContent.trim()).toBe('favorite');
    });

    it('names the icon-only row actions after their tooltips', () => {
        fixture.componentRef.setInput('name', 'Recent');
        fixture.componentRef.setInput('showAuxActionButton', true);
        fixture.componentRef.setInput(
            'auxActionTooltip',
            'Remove from history'
        );
        fixture.detectChanges();

        const buttons: HTMLButtonElement[] = Array.from(
            fixture.nativeElement.querySelectorAll('.action-buttons button')
        );
        expect(
            buttons.map((button) => button.getAttribute('aria-label'))
        ).toEqual([
            'Remove from history',
            'EPG.PROGRAM_DIALOG.SHOW_PROGRAM_DETAILS',
        ]);
    });

    it('marks a channel its source hides, also as text', () => {
        const badge = () =>
            fixture.nativeElement.querySelector(
                '[data-test-id="hidden-badge"]'
            );
        fixture.componentRef.setInput('name', 'Hidden Channel');
        fixture.detectChanges();
        expect(badge()).toBeNull();

        fixture.componentRef.setInput('hidden', true);
        fixture.detectChanges();

        expect(badge().textContent).toContain('visibility_off');
        expect(
            fixture.nativeElement.querySelector(
                '.channel-name-row .visually-hidden'
            ).textContent
        ).toContain('HIDDEN_IN_SOURCE');
    });

    it('renders the catch-up badge only when catch-up is available', () => {
        fixture.componentRef.setInput('name', 'Archive Channel');
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector(
                '[data-test-id="catchup-badge"]'
            )
        ).toBeNull();

        fixture.componentRef.setInput('catchupAvailable', true);
        fixture.componentRef.setInput('catchupDays', 7);
        fixture.detectChanges();

        const badge = fixture.nativeElement.querySelector(
            '[data-test-id="catchup-badge"]'
        );
        expect(badge).not.toBeNull();
        expect(badge.textContent).toContain('history');

        // The icon is aria-hidden — the status must also exist as
        // visually-hidden text for assistive technology.
        const srText = fixture.nativeElement.querySelector(
            '.channel-name-row .visually-hidden'
        );
        expect(srText?.textContent).toContain('CATCHUP_AVAILABLE');
    });

    it('shows the generic fallback icon when no logo is available', () => {
        fixture.componentRef.setInput('name', 'Channel Without Logo');
        fixture.componentRef.setInput('logo', '');
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.channel-logo-fallback')
        ).not.toBeNull();
        expect(fixture.nativeElement.querySelector('.channel-logo')).toBeNull();
    });

    it('emits clicked on a single click by default', () => {
        const clicked = vi.fn();
        fixture.componentInstance.clicked.subscribe(clicked);

        fixture.componentInstance.onClick({ detail: 1 } as MouseEvent);

        expect(clicked).toHaveBeenCalledTimes(1);
    });

    it('suppresses the second browser click and emits activation on double click', () => {
        const clicked = vi.fn();
        const activated = vi.fn();
        fixture.componentInstance.clicked.subscribe(clicked);
        fixture.componentInstance.activated.subscribe(activated);

        fixture.componentInstance.onClick({ detail: 1 } as MouseEvent);
        fixture.componentInstance.onClick({ detail: 2 } as MouseEvent);
        fixture.componentInstance.onDoubleClick();

        expect(clicked).toHaveBeenCalledTimes(1);
        expect(activated).toHaveBeenCalledTimes(1);
    });

    it('emits a context menu request on right click when details are enabled', () => {
        fixture.componentRef.setInput('name', 'News One');
        fixture.componentRef.setInput('showDetailsContextMenu', true);
        fixture.detectChanges();

        const preventDefault = vi.fn();
        const stopPropagation = vi.fn();
        const contextMenuRequested = vi.fn();

        fixture.componentInstance.contextMenuRequested.subscribe(
            contextMenuRequested
        );

        fixture.componentInstance.onContextMenu({
            clientX: 120,
            clientY: 56,
            preventDefault,
            stopPropagation,
        } as unknown as MouseEvent);

        expect(preventDefault).toHaveBeenCalled();
        expect(stopPropagation).toHaveBeenCalled();
        expect(contextMenuRequested).toHaveBeenCalledWith(
            expect.objectContaining({
                clientX: 120,
                clientY: 56,
            })
        );
    });

    it('renders the raw channel name while prefix stripping is disabled', () => {
        fixture.componentRef.setInput('name', 'US | CNN');
        fixture.detectChanges();

        expect(
            fixture.nativeElement
                .querySelector('.channel-name')
                .textContent.trim()
        ).toBe('US | CNN');
    });

    describe('with strip country prefix enabled', () => {
        beforeEach(async () => {
            TestBed.resetTestingModule();
            await TestBed.configureTestingModule({
                imports: [
                    ChannelListItemComponent,
                    NoopAnimationsModule,
                    TranslateModule.forRoot(),
                ],
                providers: [
                    {
                        provide: EpgProgrammeDialogService,
                        useValue: programmeDialog,
                    },
                    {
                        provide: SettingsStore,
                        useValue: {
                            stripCountryPrefix: signal(true),
                            resolvedEpgOffsetMinutes: signal(0),
                        },
                    },
                ],
            }).compileComponents();

            fixture = TestBed.createComponent(ChannelListItemComponent);
        });

        it('strips the country prefix from the rendered channel name', () => {
            fixture.componentRef.setInput('name', 'US | CNN');
            fixture.detectChanges();

            expect(
                fixture.nativeElement
                    .querySelector('.channel-name')
                    .textContent.trim()
            ).toBe('CNN');
        });
    });
    describe('EPG progress fill', () => {
        const program: EpgProgram = {
            start: '2026-04-05 05:30:00',
            stop: '2026-04-05 06:00:00',
            channel: 'channel-1',
            title: 'Synthetic Show',
            desc: '',
            category: null,
        };
        const fill = (): HTMLElement =>
            fixture.nativeElement.querySelector('.epg-progress-fill');

        afterEach(() =>
            localStorage.removeItem('m3u-channel-list:epg-fast-path')
        );

        it('scales the fill instead of resizing it', () => {
            fixture.componentRef.setInput('showEpg', true);
            fixture.componentRef.setInput('epgProgram', program);
            fixture.componentRef.setInput('progressPercentage', 40);
            fixture.detectChanges();

            expect(fill().style.transform).toBe('scaleX(0.4)');
            expect(fill().style.width).toBe('');

            fixture.componentRef.setInput('progressPercentage', 140);
            fixture.detectChanges();
            expect(fill().style.transform).toBe('scaleX(1)');
        });

        it('keeps the width bar behind the fast-path kill switch', () => {
            localStorage.setItem('m3u-channel-list:epg-fast-path', 'off');
            fixture = TestBed.createComponent(ChannelListItemComponent);
            fixture.componentRef.setInput('showEpg', true);
            fixture.componentRef.setInput('epgProgram', program);
            fixture.componentRef.setInput('progressPercentage', 40);
            fixture.detectChanges();

            expect(fill().style.width).toBe('40%');
            expect(fill().style.transform).toBe('');
            expect(fill().classList).toContain('epg-progress-fill--legacy');
        });
    });
});

describe('ChannelListItemComponent with an EPG display offset', () => {
    it('shifts the preview times by the offset without touching the programme', async () => {
        await TestBed.configureTestingModule({
            imports: [
                ChannelListItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                {
                    provide: EpgProgrammeDialogService,
                    useValue: { open: vi.fn() },
                },
                {
                    provide: SettingsStore,
                    useValue: {
                        stripCountryPrefix: signal(false),
                        resolvedEpgOffsetMinutes: signal(90),
                    },
                },
            ],
        }).compileComponents();
        const fixture = TestBed.createComponent(ChannelListItemComponent);
        const startTimestamp = Math.floor(
            Date.parse('2026-04-05T05:30:00.000Z') / 1000
        );
        const stopTimestamp = Math.floor(
            Date.parse('2026-04-05T06:00:00.000Z') / 1000
        );
        const program: EpgProgram = {
            start: '2026-04-05T05:30:00.000Z',
            stop: '2026-04-05T06:00:00.000Z',
            channel: 'channel-1',
            title: 'Current Show',
            desc: null,
            category: null,
            startTimestamp,
            stopTimestamp,
        };

        fixture.componentRef.setInput('name', 'Cartoon Network');
        fixture.componentRef.setInput('epgProgram', program);
        fixture.componentRef.setInput('showProgramInfoButton', false);
        fixture.detectChanges();

        const times = Array.from(
            fixture.nativeElement.querySelectorAll('.epg-time'),
            (element: Element) => element.textContent?.trim() ?? ''
        );
        const datePipe = new DatePipe('en-US');
        const shiftMs = 90 * 60_000;

        expect(times).toEqual([
            datePipe.transform(startTimestamp * 1000 + shiftMs, 'HH:mm') ?? '',
            datePipe.transform(stopTimestamp * 1000 + shiftMs, 'HH:mm') ?? '',
        ]);
        // The row still hands the raw programme to consumers (dialog, catch-up).
        expect(program.startTimestamp).toBe(startTimestamp);
    });
});
