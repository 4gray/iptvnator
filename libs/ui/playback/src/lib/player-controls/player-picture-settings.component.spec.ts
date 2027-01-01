import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { DEFAULT_PICTURE_ADJUSTMENTS } from '@iptvnator/shared/interfaces/picture-adjustments';
import {
    type PictureAdjustmentChange,
    PlayerPictureSettingsComponent,
} from './player-picture-settings.component';

describe('PlayerPictureSettingsComponent', () => {
    let fixture: ComponentFixture<PlayerPictureSettingsComponent>;
    let changes: PictureAdjustmentChange[];

    const query = <T extends HTMLElement = HTMLElement>(selector: string) =>
        fixture.nativeElement.querySelector(selector) as T | null;
    const sliderKeys = () =>
        Array.from(
            fixture.nativeElement.querySelectorAll('[data-picture-key]')
        ).map((row) => (row as HTMLElement).dataset['pictureKey']);

    async function render(
        values = { ...DEFAULT_PICTURE_ADJUSTMENTS, contrast: 12 },
        mode: 'panel' | 'sheet' | 'strip' = 'panel'
    ): Promise<void> {
        await TestBed.configureTestingModule({
            imports: [
                PlayerPictureSettingsComponent,
                TranslateModule.forRoot(),
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(PlayerPictureSettingsComponent);
        fixture.componentRef.setInput('values', values);
        fixture.componentRef.setInput('mode', mode);
        changes = [];
        fixture.componentInstance.changed.subscribe((change) =>
            changes.push(change)
        );
        fixture.detectChanges();
    }

    afterEach(() => fixture?.destroy());

    it('hides hue behind More until it is changed', async () => {
        await render();
        expect(sliderKeys()).toEqual([
            'brightness',
            'contrast',
            'saturation',
            'gamma',
        ]);
        query('[data-test-id="player-picture-more"]')?.click();
        fixture.detectChanges();
        expect(sliderKeys()).toContain('hue');
    });

    it('shows every slider in the native-view strip', async () => {
        await render(DEFAULT_PICTURE_ADJUSTMENTS, 'strip');
        expect(sliderKeys()).toHaveLength(5);
        expect(query('[data-test-id="player-picture-compare"]')).toBeNull();
    });

    it('applies live on input and commits on change', async () => {
        await render();
        const slider = query<HTMLInputElement>(
            '[data-picture-key="brightness"] input'
        );
        if (!slider) throw new Error('slider missing');
        slider.value = '7';
        slider.dispatchEvent(new Event('input'));
        slider.dispatchEvent(new Event('change'));
        expect(changes).toEqual([
            { values: { brightness: 7 }, commit: false },
            { values: { brightness: 7 }, commit: true },
        ]);
    });

    it('resets one value or all of them', async () => {
        await render();
        query(
            '[data-picture-key="contrast"] [data-test-id="player-picture-reset-one"]'
        )?.click();
        query('[data-test-id="player-picture-reset-all"]')?.click();
        expect(changes).toEqual([
            { values: { contrast: 0 }, commit: true },
            { values: DEFAULT_PICTURE_ADJUSTMENTS, commit: true },
        ]);
    });

    it('shows the original while Compare is held and restores afterwards', async () => {
        const values = { ...DEFAULT_PICTURE_ADJUSTMENTS, contrast: 12 };
        await render(values);
        const compare = query('[data-test-id="player-picture-compare"]');
        stubPointerCapture(compare);
        compare?.dispatchEvent(new Event('pointerdown'));
        fixture.componentRef.setInput('values', DEFAULT_PICTURE_ADJUSTMENTS);
        fixture.detectChanges();
        // The sliders keep showing the held values, not the zeroes.
        expect(
            query<HTMLInputElement>('[data-picture-key="contrast"] input')
                ?.value
        ).toBe('12');
        compare?.dispatchEvent(new Event('pointerup'));
        expect(changes).toEqual([
            { values: DEFAULT_PICTURE_ADJUSTMENTS, commit: false },
            { values, commit: false },
        ]);
    });

    it('restores the picture when destroyed mid-compare', async () => {
        const values = { ...DEFAULT_PICTURE_ADJUSTMENTS, gamma: 5 };
        await render(values);
        const compare = query('[data-test-id="player-picture-compare"]');
        stubPointerCapture(compare);
        compare?.dispatchEvent(new Event('pointerdown'));
        fixture.destroy();
        expect(changes.at(-1)).toEqual({ values, commit: false });
    });
});

/**
 * A synthetic pointerdown has no active pointer, and jsdom 31 (like
 * browsers) throws when such a pointer is captured.
 */
function stubPointerCapture(element: Element | null): void {
    if (element) {
        (element as HTMLElement).setPointerCapture = vi.fn();
    }
}
