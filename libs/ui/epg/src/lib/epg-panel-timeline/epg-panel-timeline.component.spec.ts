import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { EpgProgram } from '@iptvnator/shared/interfaces';
import { TranslateService } from '@ngx-translate/core';
import { of, Subject } from 'rxjs';
import type {
    EpgGuideChannel,
    EpgGuideWindow,
} from '../epg-guide/epg-guide-source';
import { EpgProgrammeDialogService } from '../epg-programme-dialog.service';
import { EpgPanelTimelineComponent } from './epg-panel-timeline.component';
import { PANEL_TIMELINE_LOAD_DEBOUNCE_MS } from './epg-panel-timeline-loader';

function channel(id: string, name = `Channel ${id}`): EpgGuideChannel {
    return { id, number: 1, name, logoUrl: null, epgKey: id };
}

function nowProgram(channelId: string): EpgProgram {
    return {
        start: new Date(Date.now() - 10 * 60_000).toISOString(),
        stop: new Date(Date.now() + 20 * 60_000).toISOString(),
        channel: channelId,
        title: `${channelId} now`,
        desc: null,
        category: null,
    };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function keydown(key: string, target: EventTarget): KeyboardEvent {
    const event = new KeyboardEvent('keydown', { key, cancelable: true });
    Object.defineProperty(event, 'target', { value: target });
    return event;
}

describe('EpgPanelTimelineComponent', () => {
    let fixture: ComponentFixture<EpgPanelTimelineComponent>;
    let component: EpgPanelTimelineComponent;
    const rows = [
        channel('a', 'Alpha'),
        channel('b', 'Beta'),
        channel('c', 'Gamma'),
    ];
    const load = jest.fn(
        async (window: EpgGuideWindow) =>
            new Map<string, EpgProgram[] | null>(
                window.channels.map((row) => [row.id, [nowProgram(row.id)]])
            )
    );
    const dialogOpen = jest.fn(() => of(undefined));

    beforeEach(() => {
        load.mockClear();
        dialogOpen.mockClear();
        TestBed.configureTestingModule({
            imports: [EpgPanelTimelineComponent],
            providers: [
                {
                    provide: EpgProgrammeDialogService,
                    useValue: { open: dialogOpen },
                },
                { provide: MatDialog, useValue: { openDialogs: [] } },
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
        fixture = TestBed.createComponent(EpgPanelTimelineComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('channels', rows);
        fixture.componentRef.setInput('loadPrograms', load);
        fixture.componentRef.setInput('activeChannelId', 'b');
    });

    afterEach(() => fixture.destroy());

    /** jsdom has no layout, so the viewport's rendered range is set here. */
    function render(start = 0, end = rows.length): void {
        (
            component as unknown as {
                onRenderedRange(range: { start: number; end: number }): void;
            }
        ).onRenderedRange({ start, end });
        fixture.detectChanges();
    }

    it('loads programmes for the rendered rows once the scroll settles', async () => {
        fixture.detectChanges();
        render();
        await wait(PANEL_TIMELINE_LOAD_DEBOUNCE_MS + 50);
        fixture.detectChanges();

        expect(load).toHaveBeenCalledTimes(1);
        expect(load.mock.calls[0][0].channels.map((row) => row.id)).toEqual([
            'a',
            'b',
            'c',
        ]);
        expect(component.loader.statusFor('b')).toBe('loaded');
        expect(component.loader.programsFor('c')[0].title).toBe('c now');
    });

    it('asks for nothing while the panel is slid out', async () => {
        fixture.componentRef.setInput('open', false);
        fixture.detectChanges();
        render();
        await wait(PANEL_TIMELINE_LOAD_DEBOUNCE_MS + 50);
        expect(load).not.toHaveBeenCalled();

        fixture.componentRef.setInput('open', true);
        fixture.detectChanges();
        await wait(PANEL_TIMELINE_LOAD_DEBOUNCE_MS + 50);
        expect(load).toHaveBeenCalledTimes(1);
    });

    it('filters rows by the search and shows an empty state', () => {
        fixture.componentRef.setInput('searchTerm', 'gam');
        fixture.detectChanges();
        expect(component.rows().map((row) => row.id)).toEqual(['c']);

        fixture.componentRef.setInput('searchTerm', 'nothing');
        fixture.detectChanges();
        expect(component.rows()).toEqual([]);
        expect(
            fixture.nativeElement.querySelector('.epg-panel-timeline__empty')
        ).not.toBeNull();
    });

    it('falls back to the playing row when the search drops the focused one', () => {
        fixture.detectChanges();
        expect(component.tabbableRow()).toBe(1);

        component.focus.set({ row: 2, block: 0 });
        expect(component.tabbableRow()).toBe(2);
        expect(component.focusedBlockFor(2)).toBe(0);
        expect(component.focusedBlockFor(1)).toBeNull();

        fixture.componentRef.setInput('searchTerm', 'alp');
        fixture.detectChanges();
        expect(component.tabbableRow()).toBe(0);
    });

    it('switches on Space, commits on Enter and leaves Escape to the panel', () => {
        fixture.detectChanges();
        const activated: string[] = [];
        const committed: string[] = [];
        component.channelActivated.subscribe((row) => activated.push(row.id));
        component.channelCommitted.subscribe((row) => committed.push(row.id));
        const cell = document.createElement('div');
        cell.className = 'epg-guide-row__channel';
        fixture.nativeElement.appendChild(cell);

        const space = keydown(' ', cell);
        component.onKeydown(space);
        expect(space.defaultPrevented).toBe(true);
        expect(activated).toEqual(['b']);

        component.onKeydown(keydown('Enter', cell));
        expect(committed).toEqual(['b']);

        const escape = keydown('Escape', cell);
        component.onKeydown(escape);
        expect(escape.defaultPrevented).toBe(false);
    });

    it('opens the programme dialog for a card', () => {
        fixture.detectChanges();
        component.openDetails(rows[0], {
            kind: 'block',
            key: 'k',
            block: {
                program: nowProgram('a'),
                startMs: Date.now() - 600_000,
                stopMs: Date.now() + 1_200_000,
                when: 'now',
            },
            leftPx: 0,
            widthPx: 100,
            tier: 'full',
            nowFillPercent: 30,
            canCatchUp: false,
        } as never);
        expect(dialogOpen).toHaveBeenCalled();
    });
});
