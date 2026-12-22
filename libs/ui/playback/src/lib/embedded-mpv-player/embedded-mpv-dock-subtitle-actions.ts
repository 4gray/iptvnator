import { signal } from '@angular/core';
import type {
    PlayerController,
    PlayerSubtitleStyle,
} from '../player-controls/player-controls.model';
import {
    SUBTITLE_COLOR_PRESETS,
    SUBTITLE_DELAY_STEP_SECONDS,
    SUBTITLE_SIZE_PRESETS,
    subtitleDelayLabel,
} from '../player-controls/subtitle-style';
import type {
    EmbeddedMpvDockChip,
    EmbeddedMpvDockPanelView,
} from './embedded-mpv-dock-panels';

const RAISE_STEP_PERCENT = 5;
const RAISE_MAX_PERCENT = 90;

export interface EmbeddedMpvDockSubtitleActionsDeps {
    readonly controls: Pick<
        PlayerController,
        'capabilities' | 'state' | 'commands'
    >;
    readonly translateLabel: (key: string) => string;
}

/**
 * File, timing and appearance chips of the native-view subtitle panel. Every
 * chip runs a shared controls command and leaves the panel open, because its
 * result shows in the panel or on the video. Appearance has its own panel, so
 * its controls stay reachable however many tracks the movie has.
 */
export class EmbeddedMpvDockSubtitleActions {
    readonly styleOpen = signal(false);

    private readonly actions: Partial<Record<string, () => void>> = {
        load: () => this.deps.controls.commands.addExternalSubtitleFile(),
        style: () => this.styleOpen.set(true),
        'delay-decrease': () => this.shiftDelay(-SUBTITLE_DELAY_STEP_SECONDS),
        'delay-reset': () => this.deps.controls.commands.setSubtitleDelay(0),
        'delay-increase': () => this.shiftDelay(SUBTITLE_DELAY_STEP_SECONDS),
        'size-decrease': () => this.setStyle({ sizePercent: this.size(-1) }),
        'size-reset': () => this.setStyle({ sizePercent: 100 }),
        'size-increase': () => this.setStyle({ sizePercent: this.size(1) }),
        'position-down': () => this.setStyle({ raisePercent: this.raise(-1) }),
        'position-reset': () => this.setStyle({ raisePercent: 0 }),
        'position-up': () => this.setStyle({ raisePercent: this.raise(1) }),
        color: () => this.setStyle({ color: this.nextColor().value }),
    };

    constructor(private readonly deps: EmbeddedMpvDockSubtitleActionsDeps) {}

    /** False when the chip is not one of these actions, i.e. a track. */
    run(chipId: string): boolean {
        const run = this.actions[chipId];
        run?.();
        return run !== undefined;
    }

    /** Opens the appearance panel; without a track there is nothing to style. */
    styleChips(): EmbeddedMpvDockChip[] {
        return this.deps.controls.capabilities().subtitleStyle &&
            this.hasTracks()
            ? [action('style', 'format_size', this.text('SUBTITLE_APPEARANCE'))]
            : [];
    }

    trailingChips(): EmbeddedMpvDockChip[] {
        const capabilities = this.deps.controls.capabilities();
        const chips: EmbeddedMpvDockChip[] = [];
        if (capabilities.externalSubtitles) {
            const load = this.text('LOAD_SUBTITLE_FILE');
            chips.push(action('load', 'upload_file', load, load));
        }
        if (capabilities.subtitleDelay && this.hasTracks()) {
            const delay = `${this.text('SUBTITLE_DELAY')}: ${subtitleDelayLabel(
                this.deps.controls.state().subtitleDelaySeconds
            )}`;
            chips.push(
                action(
                    'delay-decrease',
                    'remove',
                    this.text('SUBTITLE_DELAY_DECREASE')
                ),
                action(
                    'delay-reset',
                    'restart_alt',
                    `${delay}. ${this.text('SUBTITLE_DELAY_RESET')}`,
                    delay
                ),
                action(
                    'delay-increase',
                    'add',
                    this.text('SUBTITLE_DELAY_INCREASE')
                )
            );
        }
        return chips;
    }

    stylePanel(): EmbeddedMpvDockPanelView {
        const style = this.style();
        const size = (percent: number) =>
            `${this.text('SUBTITLE_SIZE')}: ${percent}%`;
        const position = (percent: number) =>
            `${this.text('SUBTITLE_POSITION')}: ${percent > 0 ? '+' : ''}${percent}%`;
        const color = SUBTITLE_COLOR_PRESETS.find(
            (preset) => preset.value === style.color
        );
        const colorLabel = `${this.text('SUBTITLE_COLOR')}: ${
            color ? this.deps.translateLabel(color.label) : style.color
        }`;
        const sizeLabel = size(style.sizePercent);
        const positionLabel = position(style.raisePercent ?? 0);
        return {
            kind: 'subtitle-style',
            title: this.text('SUBTITLE_APPEARANCE'),
            actions: true,
            chips: [
                action('size-decrease', 'text_decrease', size(this.size(-1))),
                action('size-reset', 'restart_alt', sizeLabel, sizeLabel),
                action('size-increase', 'text_increase', size(this.size(1))),
                action(
                    'position-down',
                    'arrow_downward',
                    position(this.raise(-1))
                ),
                action(
                    'position-reset',
                    'restart_alt',
                    positionLabel,
                    positionLabel
                ),
                action('position-up', 'arrow_upward', position(this.raise(1))),
                action('color', 'palette', colorLabel, colorLabel),
            ],
        };
    }

    private text(key: string): string {
        return this.deps.translateLabel(`EMBEDDED_MPV.PLAYER.${key}`);
    }

    private hasTracks(): boolean {
        return this.deps.controls.state().subtitleTracks.length > 0;
    }

    private style(): PlayerSubtitleStyle {
        return this.deps.controls.state().subtitleStyle;
    }

    private setStyle(change: Partial<PlayerSubtitleStyle>): void {
        this.deps.controls.commands.setSubtitleStyle({
            ...this.style(),
            ...change,
        });
    }

    private shiftDelay(seconds: number): void {
        const { state, commands } = this.deps.controls;
        commands.setSubtitleDelay(state().subtitleDelaySeconds + seconds);
    }

    /** The neighbouring preset, or the current size at either end. */
    private size(direction: 1 | -1): number {
        const current = this.style().sizePercent;
        const sizes = SUBTITLE_SIZE_PRESETS.map((preset) => preset.value);
        const next =
            direction > 0
                ? sizes.find((value) => value > current)
                : sizes.reverse().find((value) => value < current);
        return next ?? current;
    }

    private raise(direction: 1 | -1): number {
        const next =
            (this.style().raisePercent ?? 0) + direction * RAISE_STEP_PERCENT;
        return Math.max(0, Math.min(RAISE_MAX_PERCENT, next));
    }

    private nextColor() {
        const index = SUBTITLE_COLOR_PRESETS.findIndex(
            (preset) => preset.value === this.style().color
        );
        return SUBTITLE_COLOR_PRESETS[
            (index + 1) % SUBTITLE_COLOR_PRESETS.length
        ];
    }
}

function action(
    id: string,
    icon: string,
    description: string,
    label = ''
): EmbeddedMpvDockChip {
    return { id, icon, label, description, selected: false, action: true };
}
