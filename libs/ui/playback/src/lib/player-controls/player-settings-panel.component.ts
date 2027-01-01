import { VIDEO_FIT_MODES } from './video-fit';
import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    OnDestroy,
    afterNextRender,
    computed,
    inject,
    input,
    output,
    signal,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TranslatePipe } from '@ngx-translate/core';
import type { ControlsMenuSelection } from './controls-menu-selection';
import type { ControlsSettings } from './controls-settings';
import type { ControlsSubtitleSettings } from './controls-subtitle-settings';
import type { PlayerController } from './player-controls.model';
import { changedPictureEntries } from './picture-adjustments-format';
import { PlayerPictureSettingsComponent } from './player-picture-settings.component';
import {
    SettingsRadioDirective,
    SettingsRadioGroupDirective,
} from './settings-radio-group.directive';
import {
    SUBTITLE_COLOR_PRESETS,
    SUBTITLE_DELAY_STEP_SECONDS,
    SUBTITLE_SIZE_PRESETS,
    steppedSubtitleRaise,
    subtitleDelayLabel,
    subtitleRaiseLabel,
} from './subtitle-style';

export type PlayerSettingsPanelMode = 'panel' | 'sheet';

let nextPanelId = 0;

/**
 * The settings surface behind the dock's `tune` button: audio, subtitles
 * (tracks, file loading, delay, size, position and color), quality, speed and aspect
 * ratio in one place. Wide players show it as a right-hand panel beside the
 * video, compact players as a bottom sheet. It only renders state and
 * forwards choices to the collaborators the controls component owns.
 */
@Component({
    selector: 'app-player-settings-panel',
    templateUrl: './player-settings-panel.component.html',
    styleUrl: './player-settings-panel.component.scss',
    imports: [
        MatButtonModule,
        MatIconModule,
        MatTooltipModule,
        PlayerPictureSettingsComponent,
        SettingsRadioDirective,
        SettingsRadioGroupDirective,
        TranslatePipe,
    ],
    changeDetection: ChangeDetectionStrategy.OnPush,
    host: {
        class: 'player-settings',
        role: 'dialog',
        tabindex: '-1',
        '[class.player-settings--sheet]': 'mode() === "sheet"',
        '[attr.aria-labelledby]': 'headingId("title")',
        '(focusin)': 'focusInside = true',
        '(focusout)': 'onFocusOut($event)',
    },
})
export class PlayerSettingsPanelComponent implements OnDestroy {
    private readonly host: HTMLElement =
        inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;
    /** Several players can be mounted at once: heading ids stay unique. */
    private readonly idPrefix = `player-settings-${nextPanelId++}`;
    readonly controller = input.required<PlayerController>();
    readonly settings = input.required<ControlsSettings>();
    readonly selection = input.required<ControlsMenuSelection>();
    readonly subtitleSettings = input.required<ControlsSubtitleSettings>();
    readonly mode = input<PlayerSettingsPanelMode>('panel');
    readonly title = input('');
    readonly closeRequested = output<void>();

    readonly state = computed(() => this.controller().state());
    readonly capabilities = computed(() => this.controller().capabilities());
    readonly groups = computed(() => this.settings().groups());
    readonly defaultAspect = computed(() => this.settings().defaultAspect());

    /** The "Color and brightness" sub-view replaces the groups while open. */
    private readonly pictureRequested = signal(false);
    readonly pictureOpen = computed(
        () => this.pictureRequested() && this.groups().picture
    );
    readonly pictureSummary = computed(() =>
        changedPictureEntries(this.state().picture)
    );

    readonly videoFitModes = VIDEO_FIT_MODES;
    readonly subtitleSizePresets = SUBTITLE_SIZE_PRESETS;
    readonly subtitleColorPresets = SUBTITLE_COLOR_PRESETS;
    readonly subtitleDelayStep = SUBTITLE_DELAY_STEP_SECONDS;
    readonly subtitleDelayLabel = subtitleDelayLabel;
    readonly subtitleRaise = computed(
        () => this.state().subtitleStyle.raisePercent ?? 0
    );
    readonly subtitleRaiseLabel = subtitleRaiseLabel;
    readonly steppedRaise = (direction: 1 | -1): number =>
        steppedSubtitleRaise(this.state().subtitleStyle, direction);

    /** The control that opened the panel, and whether the keyboard did. */
    private readonly opener = document.activeElement;
    private readonly openedByKeyboard =
        this.opener instanceof HTMLElement &&
        this.opener !== document.body &&
        !!this.opener.closest('.player-controls-host') &&
        matchesFocusVisible(this.opener);
    focusInside = false;
    /** Recorded after render: on destroy the panel is already detached. */
    private controlsHost: Element | null = null;

    constructor() {
        // Keyboard users land inside the dialog; a pointer open leaves focus
        // alone (a focused control would capture Space from the shortcuts).
        afterNextRender(() => {
            this.controlsHost = this.host.closest('.player-controls-host');
            this.controller().commands.discoverSubtitleTracks?.();
            if (this.openedByKeyboard) {
                this.host.focus({ preventScroll: true });
                this.focusInside = this.host.contains(document.activeElement);
            }
        });
    }

    onFocusOut(event: FocusEvent): void {
        const next = event.relatedTarget;
        if (next instanceof Node) {
            this.focusInside = this.host.contains(next);
            return;
        }
        // No related target: focus went to the page, or the panel is being
        // removed with focus inside, which Chromium reports with this event
        // while the panel is still attached. The close destroys the panel in
        // the same task, before this microtask runs, so a removal leaves the
        // flag for ngOnDestroy to act on.
        queueMicrotask(() => {
            this.focusInside =
                this.host.isConnected &&
                this.host.contains(document.activeElement);
        });
    }

    /**
     * Closing with focus inside (Escape, the close button by keyboard)
     * returns it to the `tune` button rather than dropping it on the page.
     * Track focus by flag because the view's DOM is already detached when
     * this hook runs.
     */
    ngOnDestroy(): void {
        if (!this.focusInside) {
            return;
        }
        const controls = this.controlsHost;
        queueMicrotask(() =>
            controls
                ?.querySelector<HTMLElement>('.player-controls__tune')
                ?.focus({ preventScroll: true })
        );
    }

    /** Keeps keyboard focus inside the panel when the view switches. */
    private focusAfterRender(selector: string): void {
        if (!this.host.contains(document.activeElement)) {
            return;
        }
        requestAnimationFrame(() =>
            this.host
                .querySelector<HTMLElement>(selector)
                ?.focus({ preventScroll: true })
        );
    }

    /** The id of a heading that names the dialog or one of its groups. */
    headingId(name: string): string {
        return `${this.idPrefix}-${name}`;
    }

    openPicture(): void {
        this.pictureRequested.set(true);
        this.focusAfterRender('.player-picture__slider');
    }

    closePicture(): void {
        this.pictureRequested.set(false);
        this.focusAfterRender('.player-settings__drill');
    }

    loadExternalSubtitle(): void {
        if (!this.capabilities().externalSubtitles) {
            return;
        }
        this.selection().externalSubtitle();
    }
}

function matchesFocusVisible(element: Element | null): boolean {
    try {
        return (
            element instanceof HTMLElement && element.matches(':focus-visible')
        );
    } catch {
        return false;
    }
}
