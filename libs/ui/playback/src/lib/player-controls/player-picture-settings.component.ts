import {
    ChangeDetectionStrategy,
    Component,
    OnDestroy,
    computed,
    input,
    output,
    signal,
} from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { TranslatePipe } from '@ngx-translate/core';
import {
    type PlayerPictureAdjustmentKey,
    type PlayerPictureAdjustments,
} from '@iptvnator/shared/interfaces';
import {
    DEFAULT_PICTURE_ADJUSTMENTS,
    PICTURE_ADJUSTMENT_MAX,
    PICTURE_ADJUSTMENT_MIN,
    clampPictureAdjustment,
    isDefaultPictureAdjustments,
} from '@iptvnator/shared/interfaces/picture-adjustments';
import { formatPictureValue } from './picture-adjustments-format';

export interface PictureAdjustmentChange {
    values: Partial<PlayerPictureAdjustments>;
    /** False while a slider moves, true once a value is settled. */
    commit: boolean;
}

/** Hue is rarely needed and easy to knock off: it sits behind "More". */
const PRIMARY_KEYS: readonly PlayerPictureAdjustmentKey[] = [
    'brightness',
    'contrast',
    'saturation',
    'gamma',
];

let nextPictureSettingsId = 0;

/**
 * The "Color and brightness" sub-view of the player settings panel: five
 * centre-zero sliders over mpv's -100..100 scale. Values apply live while a
 * slider moves and are committed on release. Pressing a value resets that
 * slider; holding Compare shows the original picture without touching the
 * stored values.
 */
@Component({
    selector: 'app-player-picture-settings',
    templateUrl: './player-picture-settings.component.html',
    styleUrl: './player-picture-settings.component.scss',
    imports: [MatIconModule, TranslatePipe],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-picture',
        '[class.player-picture--sheet]': 'mode() === "sheet"',
        '[class.player-picture--strip]': 'mode() === "strip"',
    },
})
export class PlayerPictureSettingsComponent implements OnDestroy {
    readonly values = input.required<PlayerPictureAdjustments>();
    /** `strip`: one row inside the native-view MPV dock. */
    readonly mode = input<'panel' | 'sheet' | 'strip'>('panel');
    readonly changed = output<PictureAdjustmentChange>();

    readonly idPrefix = `player-picture-${nextPictureSettingsId++}`;
    readonly min = PICTURE_ADJUSTMENT_MIN;
    readonly max = PICTURE_ADJUSTMENT_MAX;
    readonly format = formatPictureValue;

    /** Values held while Compare shows the original picture. */
    private readonly held = signal<PlayerPictureAdjustments | null>(null);
    readonly comparing = computed(() => this.held() !== null);
    readonly shown = computed(() => this.held() ?? this.values());
    readonly showMore = signal(false);
    readonly keys = computed(() =>
        this.showMore() || this.shown().hue !== 0 || this.mode() === 'strip'
            ? [...PRIMARY_KEYS, 'hue' as const]
            : PRIMARY_KEYS
    );
    readonly modified = computed(
        () => !isDefaultPictureAdjustments(this.shown())
    );

    labelKey(key: PlayerPictureAdjustmentKey): string {
        return `PLAYER_PICTURE.${key.toUpperCase()}`;
    }

    /** Where the slider fill starts and ends, in percent of the track. */
    fill(value: number): { start: number; end: number } {
        const position = ((value - this.min) / (this.max - this.min)) * 100;
        return { start: Math.min(50, position), end: Math.max(50, position) };
    }

    onInput(key: PlayerPictureAdjustmentKey, event: Event): void {
        this.emit(key, event, false);
    }

    onChange(key: PlayerPictureAdjustmentKey, event: Event): void {
        this.emit(key, event, true);
    }

    reset(key: PlayerPictureAdjustmentKey): void {
        this.endCompare();
        this.changed.emit({ values: { [key]: 0 }, commit: true });
    }

    resetAll(): void {
        this.endCompare();
        this.changed.emit({
            values: { ...DEFAULT_PICTURE_ADJUSTMENTS },
            commit: true,
        });
    }

    startCompare(event?: Event): void {
        if (this.held() || !this.modified()) return;
        event?.preventDefault();
        this.held.set(this.values());
        this.changed.emit({
            values: { ...DEFAULT_PICTURE_ADJUSTMENTS },
            commit: false,
        });
    }

    endCompare(): void {
        const held = this.held();
        if (!held) return;
        this.held.set(null);
        this.changed.emit({ values: held, commit: false });
    }

    onCompareKey(event: KeyboardEvent, pressed: boolean): void {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        if (pressed) this.startCompare();
        else this.endCompare();
    }

    ngOnDestroy(): void {
        // Closing the panel mid-compare must not leave the original showing.
        this.endCompare();
    }

    private emit(
        key: PlayerPictureAdjustmentKey,
        event: Event,
        commit: boolean
    ): void {
        if (this.held()) return;
        const target = event.target as HTMLInputElement | null;
        const value = clampPictureAdjustment(target?.value);
        this.changed.emit({ values: { [key]: value }, commit });
    }
}
