export type KeyboardShortcutGroupId =
    'global' | 'navigation' | 'playback' | 'dialogs';

interface PlatformShortcutChord {
    mac: readonly string[];
    other: readonly string[];
}

export type KeyboardShortcutChord =
    string | readonly string[] | PlatformShortcutChord;

export interface KeyboardShortcutDefinition {
    id: string;
    group: KeyboardShortcutGroupId;
    labelKey: string;
    keys: readonly KeyboardShortcutChord[];
    order: number;
    electronOnly?: boolean;
}

export const KEYBOARD_SHORTCUT_GROUPS: readonly {
    id: KeyboardShortcutGroupId;
    labelKey: string;
}[] = [
    {
        id: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.GLOBAL',
    },
    {
        id: 'navigation',
        labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.NAVIGATION',
    },
    {
        id: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.PLAYBACK',
    },
    {
        id: 'dialogs',
        labelKey: 'WORKSPACE.SHORTCUTS.GROUPS.DIALOGS',
    },
];

const commandChord = (key: string): PlatformShortcutChord => ({
    mac: ['Cmd', key],
    other: ['Ctrl', key],
});

export const APP_KEYBOARD_SHORTCUTS: readonly KeyboardShortcutDefinition[] = [
    {
        id: 'open-keyboard-shortcuts',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.OPEN_KEYBOARD_SHORTCUTS',
        keys: ['?'],
        order: 0,
    },
    {
        id: 'open-command-palette',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.OPEN_COMMAND_PALETTE',
        keys: [commandChord('K')],
        order: 10,
    },
    {
        id: 'open-playlist-switcher',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.OPEN_PLAYLIST_SWITCHER',
        keys: [commandChord('P')],
        order: 15,
    },
    {
        id: 'open-global-search',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.OPEN_GLOBAL_SEARCH',
        keys: [commandChord('F')],
        order: 20,
        electronOnly: true,
    },
    {
        id: 'open-recently-viewed',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.OPEN_RECENTLY_VIEWED',
        keys: [commandChord('R')],
        order: 30,
        electronOnly: true,
    },
    {
        id: 'submit-shell-search',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.SUBMIT_SHELL_SEARCH',
        keys: ['Enter'],
        order: 40,
    },
    {
        // OS-level window fullscreen, distinct from the player's `F`
        // (HTML-element fullscreen). Desktop only: the PWA leaves F11 to
        // the browser.
        id: 'toggle-window-fullscreen',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.TOGGLE_WINDOW_FULLSCREEN',
        keys: ['F11'],
        order: 50,
        electronOnly: true,
    },
    {
        // Frame-bound app zoom (issue #1109); the PWA leaves these keys to
        // the browser's own zoom.
        id: 'zoom-in-out',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.ZOOM_IN_OUT',
        keys: [commandChord('Plus'), commandChord('Minus')],
        order: 60,
        electronOnly: true,
    },
    {
        id: 'reset-zoom',
        group: 'global',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.RESET_ZOOM',
        keys: [commandChord('0')],
        order: 70,
        electronOnly: true,
    },
    {
        // The header's Back, like the browser chord on each platform. The
        // mouse Back button and the macOS trackpad swipe run it too.
        id: 'navigate-back',
        group: 'navigation',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.GO_BACK',
        keys: [{ mac: ['Cmd', '['], other: ['Alt', 'ArrowLeft'] }],
        order: 0,
    },
    {
        id: 'toggle-sidebar',
        group: 'navigation',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.TOGGLE_SIDEBAR',
        keys: [commandChord('B')],
        order: 10,
    },
    {
        id: 'm3u-channel-number',
        group: 'navigation',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.M3U_CHANNEL_NUMBER',
        keys: ['0-9'],
        order: 20,
    },
    {
        id: 'play-pause',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.PLAY_PAUSE',
        keys: ['Space', 'K'],
        order: 10,
    },
    {
        id: 'toggle-fullscreen',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.TOGGLE_FULLSCREEN',
        keys: ['F'],
        order: 20,
    },
    {
        id: 'toggle-fill-window',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.TOGGLE_FILL_WINDOW',
        keys: ['T'],
        order: 25,
    },
    {
        id: 'seek',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.SEEK',
        keys: ['ArrowLeft', 'ArrowRight'],
        order: 30,
    },
    {
        id: 'adjust-volume',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.ADJUST_VOLUME',
        keys: ['ArrowUp', 'ArrowDown'],
        order: 40,
    },
    {
        id: 'mute-audio',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.MUTE_AUDIO',
        keys: ['M'],
        order: 50,
    },
    {
        id: 'step-scene',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.STEP_SCENE',
        keys: ['PageUp', 'PageDown'],
        order: 52,
    },
    {
        // The key only acts when the mini player is enabled.
        id: 'toggle-mini-player',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.TOGGLE_MINI_PLAYER',
        keys: ['I'],
        order: 55,
    },
    {
        id: 'close-player-popovers',
        group: 'playback',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.CLOSE_PLAYER_POPOVERS',
        keys: ['Escape'],
        order: 60,
        electronOnly: true,
    },
    {
        id: 'command-palette-navigation',
        group: 'dialogs',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.COMMAND_PALETTE_NAVIGATION',
        keys: ['ArrowUp', 'ArrowDown'],
        order: 10,
    },
    {
        id: 'command-palette-run',
        group: 'dialogs',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.COMMAND_PALETTE_RUN',
        keys: ['Enter'],
        order: 20,
    },
    {
        id: 'close-dialogs',
        group: 'dialogs',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.CLOSE_DIALOGS',
        keys: ['Escape'],
        order: 30,
    },
    {
        id: 'downloads-open-item',
        group: 'dialogs',
        labelKey: 'WORKSPACE.SHORTCUTS.ITEMS.DOWNLOADS_OPEN_ITEM',
        keys: ['Enter', 'Space'],
        order: 40,
    },
];
