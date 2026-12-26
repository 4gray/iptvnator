import { COUCH_HOME_PRESSED } from '@iptvnator/shared/interfaces';
import { onCouchPageGone } from './couch-page-gone';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Couch mode');

/**
 * The Home key of a TV remote (`VK_BROWSER_HOME`) opens the default browser on
 * Windows, whatever the page does with the key: Windows raises its application
 * command first, and Electron lets it through. Reserving the key as a system
 * hot key is the only way to keep it, so the couch mode does that while its
 * window has the focus.
 */

/** `WM_HOTKEY`, posted to the window that reserved a key. */
const WM_HOTKEY = 0x0312;
const VK_BROWSER_HOME = 0xac;
/** A held key counts once. */
const MOD_NOREPEAT = 0x4000;
/** Identifies this reservation among a window's hot keys. */
export const COUCH_HOME_HOTKEY_ID = 0x4950;

export interface HomeKeyReservation {
    /** False when the key could not be reserved, e.g. another program holds it. */
    reserve(windowHandle: Buffer): boolean;
    release(windowHandle: Buffer): void;
}

type Koffi = typeof import('koffi');

function loadKoffi(): Koffi {
    // Loaded on first use: only Windows with the couch mode on needs it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('koffi') as Koffi;
}

export function createWindowsHomeKeyReservation(
    load: () => Koffi = loadKoffi
): HomeKeyReservation {
    const user32 = load().load('user32.dll');
    const register = user32.func(
        'bool __stdcall RegisterHotKey(uintptr_t hWnd, int id, uint32_t fsModifiers, uint32_t vk)'
    );
    const unregister = user32.func(
        'bool __stdcall UnregisterHotKey(uintptr_t hWnd, int id)'
    );
    const hwnd = (handle: Buffer) =>
        handle.length === 8
            ? handle.readBigUInt64LE(0)
            : handle.readUInt32LE(0);
    return {
        reserve: (handle) =>
            Boolean(
                register(
                    hwnd(handle),
                    COUCH_HOME_HOTKEY_ID,
                    MOD_NOREPEAT,
                    VK_BROWSER_HOME
                )
            ),
        release: (handle) => {
            unregister(hwnd(handle), COUCH_HOME_HOTKEY_ID);
        },
    };
}

const switches = new WeakMap<Electron.WebContents, (active: boolean) => void>();

/** The renderer says whether its couch mode runs. */
export function setCouchHomeKeyActive(
    sender: Electron.WebContents,
    active: boolean
): void {
    switches.get(sender)?.(active);
}

/**
 * Reserves the Home key for `win` while its couch mode runs and it has the
 * focus, so every other application keeps the key. Presses are sent to the
 * page. Windows only: elsewhere the page receives the key itself.
 */
export function attachCouchHomeKey(
    win: Electron.BrowserWindow,
    platform: NodeJS.Platform = process.platform,
    createReservation: () => HomeKeyReservation = createWindowsHomeKeyReservation
): void {
    if (platform !== 'win32') return;

    let active = false;
    let reservation: HomeKeyReservation | undefined;
    // Kept while held: a closed window no longer gives its handle.
    let held: Buffer | undefined;

    const apply = (focused: boolean): void => {
        try {
            if (active && focused && !held) {
                reservation ??= createReservation();
                const handle = win.getNativeWindowHandle();
                if (reservation.reserve(handle)) held = handle;
                else logger.warn('Could not reserve the Home key.');
            } else if (!(active && focused) && held) {
                reservation?.release(held);
                held = undefined;
            }
        } catch (error) {
            logger.warn('Could not reserve the Home key.', error);
        }
    };

    win.on('focus', () => apply(true));
    win.on('blur', () => apply(false));
    win.on('closed', () => apply(false));
    win.hookWindowMessage(WM_HOTKEY, (wParam) => {
        if (
            wParam.readUInt32LE(0) !== COUCH_HOME_HOTKEY_ID ||
            win.isDestroyed() ||
            win.webContents.isDestroyed()
        ) {
            return;
        }
        win.webContents.send(COUCH_HOME_PRESSED);
    });
    const setActive = (next: boolean): void => {
        active = next;
        apply(win.isFocused());
    };
    switches.set(win.webContents, setActive);
    onCouchPageGone(win.webContents, () => setActive(false));
}
