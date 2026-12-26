import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { buildChapterTimelineSegments } from './chapter-timeline-segments';
import { chaptersCrowdBar, sceneTitle } from './controls-scenes';
import { normalizeTimelineSegments } from './controls-timeline-segments';
import {
    DEFAULT_PLAYER_CAPABILITIES,
    createEmptyControlsState,
} from './player-controls-defaults';
import { PlayerControlsComponent } from './player-controls.component';
import type {
    PlayerControlsCommands,
    PlayerControlsState,
    PlayerTimelineSegment,
} from './player-controls.model';

const DURATION = 1000;

function chapters(titles: readonly (string | null)[]) {
    return buildChapterTimelineSegments(
        titles.map((title, index) => ({
            startSeconds: (index * DURATION) / titles.length,
            title,
        })),
        DURATION
    );
}

const NAMED = chapters(['Harbour', 'Storm', null, 'Dawn']);
const NUMBERED = chapters(['Chapter 1', 'Chapter 2', 'Chapter 3', '00:12:30']);

describe('sceneTitle', () => {
    it.each([
        null,
        '',
        '  ',
        'Chapter 12',
        'chapter_03',
        'Kapitel 4',
        'Глава 7',
        'Scene #2',
        '12',
        '00:12:34.567',
    ])('takes %j for a placeholder', (title) => {
        expect(sceneTitle(title)).toBeNull();
    });

    it.each(['Storm', 'Chapter 3: Storm', 'Capítulo final', '2001 A.D.'])(
        'keeps the name %j',
        (title) => {
            expect(sceneTitle(title)).toBe(title);
        }
    );
});

describe('chaptersCrowdBar', () => {
    const view = (segments: PlayerTimelineSegment[] | null) =>
        normalizeTimelineSegments(segments, DURATION);

    it('compares the average chapter with 24 px', () => {
        const ten = view(chapters(Array.from({ length: 10 }, () => null)));
        expect(chaptersCrowdBar(ten, 240)).toBe(false);
        expect(chaptersCrowdBar(ten, 239)).toBe(true);
        // Not measured yet.
        expect(chaptersCrowdBar(ten, 0)).toBe(false);
    });

    it('never counts programmes', () => {
        const programmes = Array.from({ length: 50 }, (_, index) => ({
            startSeconds: index * 20,
            endSeconds: (index + 1) * 20,
            title: `Programme ${index}`,
        }));
        expect(chaptersCrowdBar(view(programmes), 100)).toBe(false);
    });
});

describe('PlayerControlsComponent scenes', () => {
    let fixture: ComponentFixture<PlayerControlsComponent>;
    const seekTo = vi.fn();
    let now = 0;
    const state = signal(createEmptyControlsState());

    const query = <T extends HTMLElement>(id: string) =>
        fixture.nativeElement.querySelector(
            `[data-test-id="${id}"]`
        ) as T | null;
    const all = (selector: string) =>
        Array.from(
            fixture.nativeElement.querySelectorAll(selector)
        ) as HTMLElement[];
    const rows = () => all('.player-scene-list__row');
    const click = (id: string) => {
        query(id)?.click();
        fixture.detectChanges();
    };
    const press = (key: string) => {
        const event = new KeyboardEvent('keydown', { key, cancelable: true });
        document.dispatchEvent(event);
        fixture.detectChanges();
        return event;
    };
    const show = (
        segments: PlayerTimelineSegment[] | null,
        overrides: Partial<PlayerControlsState> = {}
    ) => {
        state.set({
            ...createEmptyControlsState(),
            status: 'playing',
            canSeek: true,
            durationSeconds: DURATION,
            ...overrides,
        });
        fixture.componentRef.setInput('timelineSegments', segments);
        fixture.detectChanges();
    };

    beforeEach(async () => {
        seekTo.mockClear();
        vi.spyOn(Date, 'now').mockImplementation(() => now);
        await TestBed.configureTestingModule({
            imports: [PlayerControlsComponent, TranslateModule.forRoot()],
        }).compileComponents();
        const translate = TestBed.inject(TranslateService);
        translate.setTranslation('en', {
            EMBEDDED_MPV: { PLAYER: { SCENE_NUMBER: 'Scene {{number}}' } },
        });
        translate.use('en');
        fixture = TestBed.createComponent(PlayerControlsComponent);
        fixture.componentRef.setInput('controller', {
            capabilities: signal({
                ...DEFAULT_PLAYER_CAPABILITIES,
                seek: true,
            }),
            state,
            commands: { seekTo } as unknown as PlayerControlsCommands,
        });
    });

    afterEach(() => {
        fixture.destroy();
        vi.restoreAllMocks();
    });

    /** Long enough for the last seek to have landed. */
    const settle = () => (now += 5000);

    it('lists named scenes, marks the current one and seeks to a row', () => {
        show(NAMED, { positionSeconds: 300 });
        click('player-controls-scenes-button');

        expect(
            rows().map((row) => row.textContent?.replace(/\s+/g, ' ').trim())
        ).toEqual(['0:00Harbour', '4:10Storm', '8:20Scene 3', '12:30Dawn']);
        expect(
            rows().findIndex((row) => row.hasAttribute('aria-current'))
        ).toBe(1);

        rows()[3].click();
        fixture.detectChanges();
        expect(seekTo).toHaveBeenCalledWith(750);
        expect(query('player-controls-scene-list')).not.toBeNull();
    });

    it('names the current scene over the bar until the label shows', () => {
        show(NAMED, { positionSeconds: 300 });
        expect(
            query('player-controls-timeline-scene')?.textContent?.replace(
                /\s+/g,
                ''
            )
        ).toBe('Storm2/4');

        fixture.componentInstance.timelineLabel.pointerSeconds.set(800);
        fixture.detectChanges();
        expect(query('player-controls-timeline-scene')).toBeNull();
        expect(query('player-controls-timeline-chapter')?.style.left).toBe(
            '75%'
        );
    });

    it('offers no list for numbered chapters, but still steps by key', () => {
        show(NUMBERED, { positionSeconds: 10 });
        expect(query('player-controls-scenes-button')).toBeNull();
        expect(query('player-controls-next-scene')).toBeNull();
        expect(query('player-controls-timeline-scene')).toBeNull();

        expect(press('PageDown').defaultPrevented).toBe(true);
        expect(seekTo).toHaveBeenLastCalledWith(250);
    });

    it('goes back to the start of the scene first, then to the one before', () => {
        show(NAMED, { positionSeconds: 300 });
        click('player-controls-previous-scene');
        expect(seekTo).toHaveBeenLastCalledWith(250);

        settle();
        show(NAMED, { positionSeconds: 250 });
        press('PageUp');
        expect(seekTo).toHaveBeenLastCalledWith(0);
        settle();
        press('PageDown');
        expect(seekTo).toHaveBeenLastCalledWith(500);
    });

    it('moves on from a fractional start reported in whole seconds', () => {
        show(
            buildChapterTimelineSegments(
                [
                    { startSeconds: 0, title: 'Harbour' },
                    { startSeconds: 250.5, title: 'Storm' },
                    { startSeconds: 500, title: 'Dawn' },
                ],
                DURATION
            ),
            { positionSeconds: 250 }
        );
        expect(query('player-controls-timeline-scene')?.textContent).toContain(
            'Storm'
        );
        press('PageDown');
        expect(seekTo).toHaveBeenLastCalledWith(500);
    });

    it('does not enter a scene a second early', () => {
        show(NAMED, { positionSeconds: 249 });
        press('PageDown');
        expect(seekTo).toHaveBeenLastCalledWith(250);
    });

    it('adds up quick steps before the position catches up', () => {
        show(NAMED, { positionSeconds: 10 });
        press('PageDown');
        press('PageDown');
        expect(seekTo.mock.calls).toEqual([[250], [500]]);
        press('PageUp');
        expect(seekTo).toHaveBeenLastCalledWith(250);
    });

    it('drops the requested scene when the viewer seeks elsewhere', () => {
        show(NAMED, { positionSeconds: 10 });
        press('PageDown');
        show(NAMED, { positionSeconds: 800 });
        press('PageUp');
        expect(seekTo).toHaveBeenLastCalledWith(750);
    });

    it('leaves the keys alone without chapters or for programmes', () => {
        show(null);
        expect(press('PageDown').defaultPrevented).toBe(false);
        show([{ startSeconds: 0, endSeconds: 500, title: 'News' }]);
        expect(press('PageDown').defaultPrevented).toBe(false);
        expect(query('player-controls-scenes-button')).toBeNull();
        expect(seekTo).not.toHaveBeenCalled();
    });

    it('closes the list on Escape and when the next file has no scenes', () => {
        const { menus } = fixture.componentInstance;
        show(NAMED);
        click('player-controls-scenes-button');
        press('Escape');
        expect(query('player-controls-scene-list')).toBeNull();

        click('player-controls-scenes-button');
        expect(menus.anyOpen()).toBe(true);
        show(null);
        expect(menus.anyOpen()).toBe(false);
    });

    it('draws a plain bar when chapters crowd it', () => {
        const width = vi
            .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
            .mockReturnValue({ left: 0, right: 90, width: 90 } as DOMRect);
        const original = globalThis.ResizeObserver;
        const callbacks: (() => void)[] = [];
        globalThis.ResizeObserver = class {
            constructor(callback: () => void) {
                callbacks.push(callback);
            }
            observe = vi.fn();
            unobserve = vi.fn();
            disconnect = vi.fn();
        } as unknown as typeof ResizeObserver;
        try {
            show(NAMED);
            expect(all('.player-controls__timeline-separator')).toHaveLength(3);
            callbacks.forEach((callback) =>
                (callback as (entries: unknown[]) => void)([])
            );
            fixture.detectChanges();
            expect(all('.player-controls__timeline-separator')).toHaveLength(0);
            expect(all('.player-controls__timeline-segment')).toHaveLength(1);
        } finally {
            globalThis.ResizeObserver = original;
            width.mockRestore();
        }
    });
});
