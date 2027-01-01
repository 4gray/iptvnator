import { COUCH_VOICE_PRESSED } from '@iptvnator/shared/interfaces';
import { onCouchPageGone } from './couch-page-gone';
import { createLogger } from '@iptvnator/shared/logging';

const logger = createLogger('Couch mode');

/**
 * A TV remote's voice button sends a HID "consumer control" usage that Windows
 * turns into no key, so the page never sees it. While the couch mode runs, the
 * main process reads it through Raw Input, which blocks nothing, and starts
 * Windows voice typing (Win+H) when the page asks.
 */

const WM_INPUT = 0x00ff;
const RID_INPUT = 0x10000003;
const RIM_TYPE_HID = 2;
const RIDEV_REMOVE = 0x1;
const CONSUMER_PAGE = 0x0c;
const CONSUMER_CONTROL = 0x01;
/** HID consumer usage "Voice Command". */
export const VOICE_COMMAND_USAGE = 0x00cf;

const VK_LWIN = 0x5b;
const VK_H = 0x48;
const KEY_EXTENDED = 0x1;
const KEY_UP = 0x2;

/** `RAWINPUTHEADER`: two 32-bit fields and two pointers. */
const headerSize = (pointerSize: number) => 8 + 2 * pointerSize;

export interface RemoteButtons {
    /** Asks for the consumer reports sent while the window is in front. */
    listen(windowHandle: Buffer): boolean;
    stopListening(): void;
    /** The usage pressed in a `WM_INPUT` message, 0 for anything else. */
    readUsage(inputHandle: Buffer): number;
    startDictation(): void;
}

/**
 * The usage of a button press in a `RAWINPUT` HID report laid out as report id
 * then a 16-bit usage; 0 for other devices, shorter reports and releases.
 */
export function consumerUsage(data: Buffer, pointerSize = 8): number {
    const header = headerSize(pointerSize);
    // header, report size, report count, report id, usage
    if (data.length < header + 11) return 0;
    if (data.readUInt32LE(0) !== RIM_TYPE_HID) return 0;
    if (data.readUInt32LE(header) < 3) return 0;
    return data.readUInt16LE(header + 9);
}

type Koffi = typeof import('koffi');

function loadKoffi(): Koffi {
    // Loaded on first use: only Windows with the couch mode on needs it.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('koffi') as Koffi;
}

const pointerValue = (handle: Buffer) =>
    handle.length === 8 ? handle.readBigUInt64LE(0) : handle.readUInt32LE(0);

export function createWindowsRemoteButtons(
    load: () => Koffi = loadKoffi,
    pointerSize = process.arch === 'ia32' ? 4 : 8
): RemoteButtons {
    const user32 = load().load('user32.dll');
    const register = user32.func(
        'bool __stdcall RegisterRawInputDevices(void *pDevices, uint32_t uiNumDevices, uint32_t cbSize)'
    );
    const read = user32.func(
        'uint32_t __stdcall GetRawInputData(uintptr_t hRawInput, uint32_t uiCommand, void *pData, _Inout_ uint32_t *pcbSize, uint32_t cbSizeHeader)'
    );
    const key = user32.func(
        'void __stdcall keybd_event(uint8_t bVk, uint8_t bScan, uint32_t dwFlags, uintptr_t dwExtraInfo)'
    );

    /** One `RAWINPUTDEVICE`: usage page, usage, flags, target window. */
    const device = (flags: number, windowHandle?: Buffer) => {
        const data = Buffer.alloc(8 + pointerSize);
        data.writeUInt16LE(CONSUMER_PAGE, 0);
        data.writeUInt16LE(CONSUMER_CONTROL, 2);
        data.writeUInt32LE(flags, 4);
        windowHandle?.copy(data, 8, 0, pointerSize);
        return data;
    };
    const set = (data: Buffer) => Boolean(register(data, 1, data.length));

    return {
        listen: (windowHandle) => set(device(0, windowHandle)),
        stopListening: () => {
            set(device(RIDEV_REMOVE));
        },
        readUsage: (inputHandle) => {
            const input = pointerValue(inputHandle);
            const header = headerSize(pointerSize);
            const size = [0];
            read(input, RID_INPUT, null, size, header);
            if (!size[0]) return 0;
            const data = Buffer.alloc(size[0]);
            read(input, RID_INPUT, data, size, header);
            return consumerUsage(data, pointerSize);
        },
        startDictation: () => {
            key(VK_LWIN, 0, KEY_EXTENDED, 0);
            key(VK_H, 0, 0, 0);
            key(VK_H, 0, KEY_UP, 0);
            key(VK_LWIN, 0, KEY_EXTENDED | KEY_UP, 0);
        },
    };
}

interface VoiceSwitch {
    setActive(active: boolean): void;
    dictate(): void;
}

const switches = new WeakMap<Electron.WebContents, VoiceSwitch>();

/** The renderer says whether its couch mode runs. */
export function setCouchVoiceButtonActive(
    sender: Electron.WebContents,
    active: boolean
): void {
    switches.get(sender)?.setActive(active);
}

/** Voice typing, for the window in front whose couch mode runs. */
export function startCouchDictation(sender: Electron.WebContents): void {
    switches.get(sender)?.dictate();
}

/** Windows only: the other systems have no such reading here. */
export function attachCouchVoiceButton(
    win: Electron.BrowserWindow,
    platform: NodeJS.Platform = process.platform,
    createButtons: () => RemoteButtons = createWindowsRemoteButtons
): void {
    if (platform !== 'win32') return;

    let buttons: RemoteButtons | undefined;
    let listening = false;
    const guard = (what: string, action: () => void) => {
        try {
            action();
        } catch (error) {
            logger.warn(`Could not ${what}.`, error);
        }
    };
    const setActive = (active: boolean) =>
        guard('listen to the voice button', () => {
            if (active && !listening) {
                buttons ??= createButtons();
                listening = buttons.listen(win.getNativeWindowHandle());
                if (!listening) {
                    logger.warn('Could not listen to the voice button.');
                }
            } else if (!active && listening) {
                listening = false;
                buttons?.stopListening();
            }
        });

    win.on('closed', () => setActive(false));
    onCouchPageGone(win.webContents, () => setActive(false));
    win.hookWindowMessage(WM_INPUT, (_wParam, lParam) =>
        guard('read the voice button', () => {
            if (
                !listening ||
                win.isDestroyed() ||
                win.webContents.isDestroyed() ||
                buttons?.readUsage(lParam) !== VOICE_COMMAND_USAGE
            ) {
                return;
            }
            win.webContents.send(COUCH_VOICE_PRESSED);
        })
    );
    switches.set(win.webContents, {
        setActive,
        dictate: () =>
            guard('start voice typing', () => {
                // The keys go to the window in front: never to another one.
                if (listening && !win.isDestroyed() && win.isFocused()) {
                    buttons?.startDictation();
                }
            }),
    });
}
