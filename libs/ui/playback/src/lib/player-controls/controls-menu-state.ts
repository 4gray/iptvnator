import { computed, signal } from '@angular/core';
import {
    anySettingsGroupAvailable,
    getSettingsGroupAvailability,
} from './controls-settings-groups';
import type {
    PlayerControlsCapabilities,
    PlayerControlsState,
} from './player-controls.model';

const CONTROL_MENUS = ['volume', 'settings', 'stats', 'scenes'] as const;

export type ControlsMenu = (typeof CONTROL_MENUS)[number];
export type ControlsMenuAvailability = Readonly<Record<ControlsMenu, boolean>>;

function getControlsMenuAvailability(
    showControls: boolean,
    capabilities: PlayerControlsCapabilities,
    state: PlayerControlsState
): ControlsMenuAvailability {
    return {
        volume: showControls && capabilities.volume,
        settings:
            showControls &&
            anySettingsGroupAvailable(
                getSettingsGroupAvailability(capabilities, state)
            ),
        stats: showControls && capabilities.streamStats,
        // Which files have a scene list is `ControlsScenes`' call.
        scenes: showControls && capabilities.seek,
    };
}

/**
 * Tracks which menu/popover is currently open and exposes individual signals
 * the template binds to. Only one menu can be open at a time. The settings
 * panel is one menu: every track, quality, speed and aspect choice lives
 * inside it.
 */
export class ControlsMenuState {
    readonly volumeOpen = signal(false);
    readonly settingsOpen = signal(false);
    readonly statsOpen = signal(false);
    readonly scenesOpen = signal(false);

    readonly anyOpen = computed(
        () =>
            this.volumeOpen() ||
            this.settingsOpen() ||
            this.statsOpen() ||
            this.scenesOpen()
    );

    /** A panel fills the bottom-right corner; cards and offers yield it. */
    readonly cornerPanelOpen = computed(
        () => this.settingsOpen() || this.scenesOpen()
    );

    toggle(menu: ControlsMenu): void {
        const target = this.signalFor(menu);
        const next = !target();
        this.closeAll();
        target.set(next);
    }

    open(menu: ControlsMenu): void {
        if (this.signalFor(menu)()) {
            return;
        }
        this.closeAll();
        this.signalFor(menu).set(true);
    }

    close(menu: ControlsMenu): void {
        this.signalFor(menu).set(false);
    }

    closeAll(): void {
        this.volumeOpen.set(false);
        this.settingsOpen.set(false);
        this.statsOpen.set(false);
        this.scenesOpen.set(false);
    }

    reconcile(availability: ControlsMenuAvailability): boolean {
        let changed = false;
        for (const menu of CONTROL_MENUS) {
            const open = this.signalFor(menu);
            if (open() && !availability[menu]) {
                this.close(menu);
                changed = true;
            }
        }
        return changed;
    }

    reconcileControllerAvailability(
        showControls: boolean,
        capabilities: PlayerControlsCapabilities,
        state: PlayerControlsState
    ): boolean {
        return this.reconcile(
            getControlsMenuAvailability(showControls, capabilities, state)
        );
    }

    private signalFor(menu: ControlsMenu) {
        switch (menu) {
            case 'volume':
                return this.volumeOpen;
            case 'settings':
                return this.settingsOpen;
            case 'stats':
                return this.statsOpen;
            case 'scenes':
                return this.scenesOpen;
        }
    }
}
