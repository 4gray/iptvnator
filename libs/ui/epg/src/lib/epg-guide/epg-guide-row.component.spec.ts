import { ComponentFixture, TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import { buildGuideDayAxis, EpgGuideDayAxis } from './epg-guide-layout.util';
import { EpgGuideRowStatus } from './epg-guide-programs.service';
import { EpgGuideRowComponent } from './epg-guide-row.component';
import { EpgGuideChannel } from './epg-guide-source';

const MINUTE_MS = 60_000;

const CHANNEL: EpgGuideChannel = {
    id: 'a',
    number: 1,
    name: 'Channel a',
    logoUrl: null,
    epgKey: 'a',
};

function todayDateKey(): string {
    const now = new Date();
    const pad = (value: number) => `${value}`.padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(
        now.getDate()
    )}`;
}

describe('EpgGuideRowComponent', () => {
    let fixture: ComponentFixture<EpgGuideRowComponent>;
    let component: EpgGuideRowComponent;
    let axis: EpgGuideDayAxis;
    /** Fixed "now" in the middle of the rendered day, so no case is clock-dependent. */
    let nowMs: number;

    function program(
        title: string,
        fromNowMin: number,
        toNowMin: number
    ): EpgProgram {
        return {
            start: new Date(nowMs + fromNowMin * MINUTE_MS).toISOString(),
            stop: new Date(nowMs + toNowMin * MINUTE_MS).toISOString(),
            channel: 'a',
            title,
            desc: null,
            category: null,
        };
    }

    function render(
        programs: readonly EpgProgram[],
        overrides: {
            status?: EpgGuideRowStatus;
            catchUpAvailable?: boolean;
            rowFocused?: boolean;
            focusedBlock?: number | null;
            tabbable?: boolean;
        } = {}
    ): void {
        fixture.componentRef.setInput('channel', CHANNEL);
        fixture.componentRef.setInput('axis', axis);
        fixture.componentRef.setInput('programs', programs);
        fixture.componentRef.setInput('status', overrides.status ?? 'loaded');
        fixture.componentRef.setInput('nowMs', nowMs);
        fixture.componentRef.setInput('hourWidthPx', 240);
        fixture.componentRef.setInput(
            'catchUp',
            overrides.catchUpAvailable
                ? { canWatch: () => true, watch: vi.fn() }
                : undefined
        );
        fixture.componentRef.setInput(
            'rowFocused',
            overrides.rowFocused ?? false
        );
        fixture.componentRef.setInput(
            'focusedBlock',
            overrides.focusedBlock ?? null
        );
        fixture.componentRef.setInput('tabbable', overrides.tabbable ?? false);
        fixture.detectChanges();
    }

    function tabIndexes(): (string | null)[] {
        return fixture.debugElement
            .queryAll(By.css('[data-epg-guide-grid]'))
            .map((element) =>
                (element.nativeElement as HTMLElement).getAttribute('tabindex')
            );
    }

    beforeEach(() => {
        axis = buildGuideDayAxis(todayDateKey());
        nowMs = axis.startMs + 12 * 60 * MINUTE_MS;
        TestBed.configureTestingModule({
            imports: [EpgGuideRowComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new Subject(),
                        onTranslationChange: new Subject(),
                        onDefaultLangChange: new Subject(),
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(EpgGuideRowComponent);
        component = fixture.componentInstance;
    });

    it('shows the channel icon for a logo that does not load, until its URL changes', () => {
        render([]);
        const logo = () =>
            fixture.nativeElement.querySelector('.epg-guide-row__logo img');
        const icon = () =>
            fixture.nativeElement.querySelector('.epg-guide-row__logo mat-icon')
                ?.textContent;
        const setLogo = (logoUrl: string) => {
            fixture.componentRef.setInput('channel', { ...CHANNEL, logoUrl });
            fixture.detectChanges();
        };
        setLogo('https://example.test/broken.png');
        expect(logo()).not.toBeNull();

        logo().dispatchEvent(new Event('error'));
        fixture.detectChanges();
        expect(logo()).toBeNull();
        expect(icon()).toBe('live_tv');

        setLogo('https://example.test/next.png');
        expect(logo()?.getAttribute('src')).toBe(
            'https://example.test/next.png'
        );
    });

    it('allows a double-click retry only when the row was active on its first click', () => {
        render([]);
        const committed = vi.fn();
        const activated = vi.fn();
        component.channelCommitted.subscribe(committed);
        component.channelActivated.subscribe(activated);
        const channel = fixture.nativeElement.querySelector(
            '.epg-guide-row__channel'
        ) as HTMLElement;
        const click = (detail: number) =>
            channel.dispatchEvent(
                new MouseEvent('click', { detail, bubbles: true })
            );
        click(1);
        fixture.componentRef.setInput('active', true);
        fixture.detectChanges();
        click(2);
        channel.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        click(1);
        click(2);
        channel.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
        expect(committed.mock.calls).toEqual([[false], [true]]);
        expect(activated).toHaveBeenCalledTimes(2);
    });

    it.each([
        ['past', -90, -30],
        ['on-now', -20, 40],
        ['future', 30, 90],
    ])('hands Space on a %s card to the grid as Enter', (_, from, to) => {
        render([program('card', from, to)], { catchUpAvailable: true });
        const events: string[] = [];
        // The hosts listen for the grid's keys above the row.
        (fixture.nativeElement as HTMLElement).addEventListener(
            'keydown',
            (event) => events.push(`key ${event.key}`)
        );
        component.channelCommitted.subscribe(() => events.push('commit'));
        component.detailsRequested.subscribe(() => events.push('details'));
        component.channelActivated.subscribe(() => events.push('activate'));
        const press = (type: string, selector: string) => {
            const event = new KeyboardEvent(type, {
                key: ' ',
                bubbles: true,
                cancelable: true,
            });
            fixture.nativeElement.querySelector(selector).dispatchEvent(event);
            return event.defaultPrevented;
        };
        // Both prevented, so the browser adds no click of its own.
        expect(press('keydown', '.epg-guide-row__card')).toBe(true);
        expect(press('keyup', '.epg-guide-row__card')).toBe(true);
        expect(events).toEqual(['key Enter']);
        // With a modifier too, and the modifier goes along.
        const shifted = new KeyboardEvent('keydown', {
            key: ' ',
            shiftKey: true,
            bubbles: true,
            cancelable: true,
        });
        const seen: KeyboardEvent[] = [];
        (fixture.nativeElement as HTMLElement).addEventListener(
            'keydown',
            (event) => seen.push(event)
        );
        fixture.nativeElement
            .querySelector('.epg-guide-row__card')
            .dispatchEvent(shifted);
        expect(shifted.defaultPrevented).toBe(true);
        expect(seen.map((event) => [event.key, event.shiftKey])).toEqual([
            ['Enter', true],
        ]);
        events.length = 1;
        // Catch-up beside the card keeps its native Space.
        if (from === -90) {
            expect(press('keydown', '.epg-guide-row__watch')).toBe(false);
            expect(press('keyup', '.epg-guide-row__watch')).toBe(false);
            expect(events).toEqual(['key Enter']);
        }
    });

    it('activates the channel when the on-now card is clicked', () => {
        render([program('on now', -20, 40)]);
        const activated = vi.fn();
        const details = vi.fn();
        component.channelActivated.subscribe(activated);
        component.detailsRequested.subscribe(details);

        const card = fixture.debugElement.query(
            By.css('.epg-guide-row__block')
        );
        expect(card.nativeElement.classList).toContain('is-now');
        card.nativeElement.click();

        expect(activated).toHaveBeenCalled();
        expect(details).not.toHaveBeenCalled();
    });

    it('opens details for a past card instead of switching channel', () => {
        render([program('earlier', -180, -120)]);
        const activated = vi.fn();
        const details = vi.fn();
        component.channelActivated.subscribe(activated);
        component.detailsRequested.subscribe(details);

        fixture.debugElement
            .query(By.css('.epg-guide-row__block'))
            .nativeElement.click();

        expect(details).toHaveBeenCalledWith(
            expect.objectContaining({ kind: 'block' })
        );
        expect(activated).not.toHaveBeenCalled();
    });

    it('reports a catch-up click as watch only, not as details', () => {
        render([program('earlier', -180, -120)], { catchUpAvailable: true });
        const details = vi.fn();
        const watch = vi.fn();
        component.detailsRequested.subscribe(details);
        component.watchRequested.subscribe(watch);

        const button = fixture.debugElement.query(
            By.css('.epg-guide-row__watch')
        );
        expect(button).toBeTruthy();
        button.nativeElement.click();

        expect(watch).toHaveBeenCalledWith(
            expect.objectContaining({ canCatchUp: true })
        );
        expect(details).not.toHaveBeenCalled();
    });

    it('renders the empty note when the host says there is no EPG', () => {
        render([], { status: 'none' });

        expect(
            fixture.debugElement.query(By.css('.epg-guide-row__empty'))
        ).toBeTruthy();
        expect(
            fixture.debugElement.queryAll(By.css('.epg-guide-row__skeleton'))
        ).toHaveLength(0);
    });

    it('renders skeletons while programmes are loading', () => {
        render([], { status: 'loading' });

        expect(
            fixture.debugElement.queryAll(By.css('.epg-guide-row__skeleton'))
                .length
        ).toBeGreaterThan(0);
        expect(
            fixture.debugElement.query(By.css('.epg-guide-row__empty'))
        ).toBeNull();
    });

    it('moves the roving tabindex between the channel cell and the focused card', () => {
        // [channel cell, card] — a row nobody points at is fully untabbable.
        render([program('on now', -20, 40)]);
        expect(tabIndexes()).toEqual(['-1', '-1']);

        // The shell's fallback row: Tab lands on the channel cell.
        render([program('on now', -20, 40)], { tabbable: true });
        expect(tabIndexes()).toEqual(['0', '-1']);

        // Keyboard focus on the row itself keeps it on the channel cell...
        render([program('on now', -20, 40)], { rowFocused: true });
        expect(tabIndexes()).toEqual(['0', '-1']);

        // ...and moves to the card once a programme is focused.
        render([program('on now', -20, 40)], {
            rowFocused: true,
            focusedBlock: 0,
        });
        expect(tabIndexes()).toEqual(['-1', '0']);
    });

    it('reports the clicked cell so the roving focus follows the mouse', () => {
        render([program('on now', -20, 40)]);
        const focused: (number | null)[] = [];
        component.focusRequested.subscribe((block) => focused.push(block));

        fixture.debugElement
            .query(By.css('.epg-guide-row__channel'))
            .nativeElement.click();
        fixture.debugElement
            .query(By.css('.epg-guide-row__block'))
            .nativeElement.click();

        expect(focused).toEqual([null, 0]);
    });

    it('exposes the grid roles the guide viewport announces', () => {
        render([program('on now', -20, 40)]);

        expect(fixture.nativeElement.getAttribute('role')).toBe('row');
        expect(
            fixture.debugElement
                .queryAll(By.css('[role="gridcell"]'))
                .map((cell) => (cell.nativeElement as HTMLElement).className)
        ).toEqual(['epg-guide-row__channel-cell', 'epg-guide-row__lane']);
    });

    it('marks its channel cell and cards as guide-owned keyboard surfaces', () => {
        render([program('on now', -20, 40)]);

        expect(
            fixture.debugElement.queryAll(By.css('[data-epg-guide-grid]'))
        ).toHaveLength(2);
    });

    it('puts the catch-up button beside the card button, never inside it', () => {
        render([program('Earlier', -60, -30), program('Current', -10, 20)], {
            catchUpAvailable: true,
        });
        const details = vi.fn();
        const activated = vi.fn();
        component.detailsRequested.subscribe(details);
        component.channelActivated.subscribe(activated);
        const [past, now] = fixture.debugElement
            .queryAll(By.css('.epg-guide-row__card'))
            .map((card) => card.nativeElement as HTMLButtonElement);

        expect(past.tagName).toBe('BUTTON');
        expect(past.querySelector('button, [tabindex]')).toBeNull();
        expect(past.closest('[role="button"]')).toBeNull();
        expect(
            past.parentElement?.querySelector('.epg-guide-row__watch')
        ).not.toBeNull();
        // Named by what it shows, so the name carries the time too.
        expect(past.hasAttribute('aria-label')).toBe(false);
        expect(past.textContent).toContain('Earlier');

        past.click();
        expect(details).toHaveBeenCalledTimes(1);
        now.click();
        expect(activated).toHaveBeenCalledTimes(1);
    });

    it('keeps the ON NOW tag on the time line and marks catch-up blocks', () => {
        render([program('Earlier', -60, -30), program('Current', -10, 20)], {
            catchUpAvailable: true,
        });
        const blocks = fixture.debugElement
            .queryAll(By.css('.epg-guide-row__block'))
            .map((block) => block.nativeElement as HTMLElement);
        const now = blocks.find((block) => block.classList.contains('is-now'));
        const past = blocks.find((block) =>
            block.classList.contains('is-past')
        );

        // The tag shares the time's line (never an absolute overlay on it),
        // and the title is a separate line below.
        const meta = now?.querySelector('.epg-guide-row__meta');
        expect(
            [...(meta?.children ?? [])].map((child) => child.className)
        ).toEqual(['epg-guide-row__time', 'epg-guide-row__tag']);
        expect(meta?.nextElementSibling?.className).toBe(
            'epg-guide-row__title'
        );
        // Past blocks with the catch-up button reserve room for it.
        expect(past?.classList.contains('has-watch')).toBe(true);
        expect(now?.classList.contains('has-watch')).toBe(false);
    });
});
