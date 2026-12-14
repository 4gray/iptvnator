import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateService } from '@ngx-translate/core';
import { BehaviorSubject } from 'rxjs';
import { EpgTimelineTrackComponent } from './epg-timeline-track.component';
import { TimelineRenderBlock } from './epg-timeline.utils';

function renderBlock(
    overrides: Partial<TimelineRenderBlock> = {}
): TimelineRenderBlock {
    const startMs = Date.now();
    return {
        kind: 'block',
        key: 'k1',
        leftPx: 0,
        widthPx: 40,
        tier: 'narrow',
        nowFillPercent: 0,
        canCatchUp: false,
        block: {
            key: 'k1',
            program: {
                start: new Date(startMs).toISOString(),
                stop: new Date(startMs + 5 * 60_000).toISOString(),
                channel: 'ch',
                title: 'Breaking News',
                desc: 'A short bulletin.',
                category: null,
            },
            startMs,
            stopMs: startMs + 5 * 60_000,
            when: 'future',
            offsetMin: 0,
            durationMin: 5,
        },
        ...overrides,
    };
}

describe('EpgTimelineTrackComponent', () => {
    let fixture: ComponentFixture<EpgTimelineTrackComponent>;
    let component: EpgTimelineTrackComponent;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EpgTimelineTrackComponent],
            providers: [
                {
                    provide: TranslateService,
                    useValue: {
                        currentLang: 'en',
                        defaultLang: 'en',
                        onLangChange: new BehaviorSubject(null),
                        onTranslationChange: new BehaviorSubject(null),
                        onDefaultLangChange: new BehaviorSubject(null),
                        get: () => new BehaviorSubject(''),
                        stream: () => new BehaviorSubject(''),
                        instant: (key: string) => key,
                    },
                },
            ],
        });
        fixture = TestBed.createComponent(EpgTimelineTrackComponent);
        component = fixture.componentInstance;
    });

    it.each([
        ['simplified Chinese', '测试甲乙', true],
        ['traditional Chinese', '測試甲乙', true],
        ['supplementary Han', '𠀀𠀁', true],
        ['Japanese hiragana', 'てすと', true],
        ['Japanese katakana', 'テスト', true],
        ['half-width katakana', 'ﾃｽﾄ', true],
        ['Korean Hangul', '테스트', true],
        ['Korean Jamo', 'ᄀᄂᄃ', true],
        ['Bopomofo', 'ㄅㄆㄇ', true],
        ['mixed Chinese and Latin', 'Test 12（测试）', true],
        ['mixed Japanese and digits', 'テスト 12', true],
        ['mixed Korean and Latin', 'Test 테스트 12', true],
        ['English', 'Test programme 12', false],
        ['German', 'Testsendung zwölf', false],
        ['French', 'Émission de test', false],
        ['Spanish', 'Emisión de prueba', false],
        ['Italian', 'Trasmissione di prova', false],
        ['Dutch', 'Testuitzending', false],
        ['Polish', 'Próbna audycja', false],
        ['Hungarian', 'Próbaadás', false],
        ['Turkish', 'Deneme yayını', false],
        ['Portuguese', 'Transmissão de teste', false],
        ['Russian', 'Тестовая передача', false],
        ['Ukrainian', 'Тестова передача', false],
        ['Belarusian', 'Тэставая перадача', false],
        ['Greek', 'Δοκιμαστική εκπομπή', false],
        ['Arabic', 'برنامج تجريبي', false],
        ['Moroccan Arabic', 'برنامج ديال التجربة', false],
        ['digits and punctuation', '12 (34) — !', false],
        ['empty title', '', false],
    ])(
        'selects native vertical text for %s independently of UI locale',
        (_, title, upright) => {
            const item = renderBlock();
            item.block.program.title = title;
            fixture.componentRef.setInput('items', [item]);
            fixture.componentRef.setInput(
                'currentLocale',
                upright ? 'en' : 'zh'
            );
            fixture.detectChanges();

            const element: HTMLElement = fixture.nativeElement.querySelector(
                '.epg-timeline__block-title'
            );
            expect(element.hasAttribute('data-upright')).toBe(upright);
            expect(element.textContent?.trim()).toBe(title);
        }
    );

    it('updates title orientation when a reused block receives another script', () => {
        for (const title of ['测试甲乙', 'Test programme', '테스트']) {
            const item = renderBlock();
            item.block.program.title = title;
            fixture.componentRef.setInput('items', [item]);
            fixture.detectChanges();

            const element: HTMLElement = fixture.nativeElement.querySelector(
                '.epg-timeline__block-title'
            );
            expect(element.hasAttribute('data-upright')).toBe(
                title !== 'Test programme'
            );
        }
    });

    it('avoids no-op class mutations when rendering a non-CJK title', () => {
        const observer = new MutationObserver(() => undefined);
        observer.observe(fixture.nativeElement, {
            attributes: true,
            attributeOldValue: true,
            attributeFilter: ['class'],
            subtree: true,
        });
        fixture.componentRef.setInput('items', [renderBlock()]);
        fixture.detectChanges();

        const noOpTitleWrites = observer.takeRecords().filter((record) => {
            const element = record.target as HTMLElement;
            return (
                element.classList.contains('epg-timeline__block-title') &&
                record.oldValue === element.getAttribute('class')
            );
        });
        observer.disconnect();
        expect(noOpTitleWrites).toHaveLength(0);
    });

    it('updates a reused block position and width in one style write', () => {
        const item = renderBlock();
        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();

        const block: HTMLElement = fixture.nativeElement.querySelector(
            '.epg-timeline__block'
        );
        const observer = new MutationObserver(() => undefined);
        observer.observe(block, { attributeFilter: ['style'] });

        fixture.componentRef.setInput('items', [
            { ...item, leftPx: 14.5, widthPx: 83.25 },
        ]);
        fixture.detectChanges();

        const writes = observer.takeRecords();
        observer.disconnect();
        expect(block.style.left).toBe('14.5px');
        expect(block.style.width).toBe('83.25px');
        expect(writes).toHaveLength(1);
    });

    it('shows a popover for a non-wide block on enter', () => {
        const item = renderBlock({ tier: 'narrow' });
        const event = {
            currentTarget: {
                getBoundingClientRect: () => ({
                    left: 100,
                    width: 40,
                    top: 60,
                    bottom: 200,
                }),
            },
        } as unknown as Event;

        component.onBlockEnter(item, event);
        expect(component.popover()?.title).toBe('Breaking News');
        component.onBlockLeave();
        expect(component.popover()).toBeNull();
    });

    // The ribbon window can remove a focused block on scroll; a removed node
    // fires no focusout, so the popover must follow the rendered items.
    it('closes the popover when its block leaves the rendered items', () => {
        const item = renderBlock({ tier: 'narrow' });
        const other = renderBlock({ key: 'k2', tier: 'narrow' });
        fixture.componentRef.setInput('items', [item, other]);
        fixture.detectChanges();
        component.onBlockEnter(item, {
            currentTarget: {
                getBoundingClientRect: () => ({
                    left: 100,
                    width: 40,
                    top: 60,
                    bottom: 200,
                }),
            },
        } as unknown as Event);

        fixture.componentRef.setInput('items', [item]);
        fixture.detectChanges();
        expect(component.popover()?.key).toBe('k1');
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[role="tooltip"]'
            )
        ).not.toBeNull();

        fixture.componentRef.setInput('items', [other]);
        fixture.detectChanges();
        expect(component.popover()).toBeNull();
        expect(
            (fixture.nativeElement as HTMLElement).querySelector(
                '[role="tooltip"]'
            )
        ).toBeNull();
    });

    it('never shows a popover for a wide block', () => {
        const item = renderBlock({ tier: 'wide' });
        component.onBlockEnter(item, {
            currentTarget: {
                getBoundingClientRect: () => ({
                    left: 0,
                    width: 200,
                    bottom: 0,
                }),
            },
        } as unknown as Event);
        expect(component.popover()).toBeNull();
    });

    function wideBlock(
        desc: string | null,
        title = 'Short'
    ): TimelineRenderBlock {
        const base = renderBlock({ tier: 'wide', widthPx: 200 });
        return {
            ...base,
            block: {
                ...base.block,
                program: { ...base.block.program, title, desc },
            },
        };
    }

    it('renders a dimmed description preview inside a wide block with a description', () => {
        fixture.componentRef.setInput('items', [
            wideBlock('First sentence of the description.'),
        ]);
        fixture.detectChanges();

        const desc = fixture.nativeElement.querySelector(
            '.epg-timeline__block-desc'
        );
        expect(desc).toBeTruthy();
        expect(desc.textContent.trim()).toContain('First sentence');
    });

    it('omits the description preview for non-wide tiers', () => {
        // renderBlock() defaults to a 'med' tier with a non-empty desc.
        fixture.componentRef.setInput('items', [
            renderBlock({ tier: 'med', widthPx: 80 }),
        ]);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.epg-timeline__block-desc')
        ).toBeNull();
    });

    it('omits the description preview for a wide block without a description', () => {
        fixture.componentRef.setInput('items', [wideBlock(null)]);
        fixture.detectChanges();

        expect(
            fixture.nativeElement.querySelector('.epg-timeline__block-desc')
        ).toBeNull();
    });

    it('marks the active programme as playing', () => {
        const item = renderBlock();
        fixture.componentRef.setInput('items', [item]);
        fixture.componentRef.setInput('activeProgram', item.block.program);
        expect(component.isPlaying(item)).toBe(true);
        expect(component.isSelected(item)).toBe(false);

        fixture.componentRef.setInput('selectedKey', item.block.key);
        expect(component.isSelected(item)).toBe(true);
    });

    it('activates the block on Enter only when the block itself is focused', () => {
        const item = renderBlock();
        const emitted: unknown[] = [];
        component.blockClick.subscribe((b) => emitted.push(b));

        const node = {} as EventTarget;
        // Enter with the block itself as the target → activates.
        component.onBlockActivate(
            { target: node, currentTarget: node } as unknown as Event,
            item.block
        );
        expect(emitted).toHaveLength(1);

        // Enter bubbled up from a nested watch/info button → ignored, so a
        // keyboard user gets the button's own action, not timeshift playback.
        component.onBlockActivate(
            {
                target: {} as EventTarget,
                currentTarget: node,
            } as unknown as Event,
            item.block
        );
        expect(emitted).toHaveLength(1);
    });

    it('renders the subtle DVR badge only on blocks in dvrScheduledKeys', () => {
        const scheduled = renderBlock({ key: 'k1', tier: 'med', widthPx: 100 });
        const baseNormal = renderBlock({ key: 'k2', tier: 'med', widthPx: 100 });
        const normal = {
            ...baseNormal,
            block: { ...baseNormal.block, key: 'k2' },
        };
        fixture.componentRef.setInput('items', [scheduled, normal]);
        fixture.componentRef.setInput('dvrScheduledKeys', new Set(['k1']));
        fixture.detectChanges();

        const blocks = fixture.nativeElement.querySelectorAll(
            '.epg-timeline__block'
        ) as NodeListOf<HTMLElement>;
        expect(blocks[0].classList.contains('has-dvr')).toBe(true);
        expect(
            blocks[0].querySelector('.epg-timeline__dvr-badge')?.textContent?.trim()
        ).toBe('fiber_manual_record');
        expect(blocks[1].classList.contains('has-dvr')).toBe(false);
        expect(blocks[1].querySelector('.epg-timeline__dvr-badge')).toBeNull();
    });
});
