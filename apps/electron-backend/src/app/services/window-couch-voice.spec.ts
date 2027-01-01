import {
    attachCouchVoiceButton,
    consumerUsage,
    createWindowsRemoteButtons,
    setCouchVoiceButtonActive,
    startCouchDictation,
    VOICE_COMMAND_USAGE,
} from './window-couch-voice';

/** A `RAWINPUT` HID report as a 64-bit system gives it. */
function report(usage: number, { type = 2, size = 3 } = {}) {
    const data = Buffer.alloc(35);
    data.writeUInt32LE(type, 0);
    data.writeUInt32LE(size, 24);
    data.writeUInt32LE(1, 28);
    data.writeUInt8(1, 32);
    data.writeUInt16LE(usage, 33);
    return data;
}

describe('consumerUsage', () => {
    it('reads the usage of a press', () => {
        expect(consumerUsage(report(VOICE_COMMAND_USAGE))).toBe(0xcf);
    });

    it.each([
        ['a release', report(0)],
        ['another kind of device', report(0xcf, { type: 1 })],
        ['a shorter report', report(0xcf, { size: 2 })],
        ['truncated data', Buffer.alloc(20)],
    ])('reads nothing from %s', (_name, data) => {
        expect(consumerUsage(data)).toBe(0);
    });
});

describe('attachCouchVoiceButton', () => {
    const buttons = {
        listen: jest.fn(() => true),
        stopListening: jest.fn(),
        readUsage: jest.fn(() => VOICE_COMMAND_USAGE),
        startDictation: jest.fn(),
    };
    const create = jest.fn(() => buttons);
    let warn: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        buttons.listen.mockReturnValue(true);
        buttons.readUsage.mockReturnValue(VOICE_COMMAND_USAGE);
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => warn.mockRestore());

    function attach(platform: NodeJS.Platform = 'win32') {
        const listeners = new Map<string, () => void>();
        let hook: ((wParam: Buffer, lParam: Buffer) => void) | undefined;
        const win = {
            webContents: {
                send: jest.fn(),
                isDestroyed: () => false,
                on: (event: string, listener: () => void) =>
                    listeners.set(event, listener),
            },
            isFocused: jest.fn(() => true),
            isDestroyed: () => false,
            getNativeWindowHandle: () => Buffer.alloc(8),
            on: (event: string, listener: () => void) =>
                listeners.set(event, listener),
            hookWindowMessage: jest.fn(
                (_message: number, listener: typeof hook) => {
                    hook = listener;
                }
            ),
        };
        attachCouchVoiceButton(
            win as unknown as Electron.BrowserWindow,
            platform,
            create
        );
        const sender = win.webContents as unknown as Electron.WebContents;
        return {
            win,
            input: () => hook?.(Buffer.alloc(8), Buffer.alloc(8)),
            close: () => listeners.get('closed')?.(),
            reload: () => listeners.get('did-navigate')?.(),
            setActive: (active: boolean) =>
                setCouchVoiceButtonActive(sender, active),
            dictate: () => startCouchDictation(sender),
        };
    }

    it('sends the voice button while the couch mode runs', () => {
        const { win, input, setActive } = attach();
        input();
        expect(win.webContents.send).not.toHaveBeenCalled();

        setActive(true);
        setActive(true);
        input();

        expect(buttons.listen).toHaveBeenCalledTimes(1);
        expect(win.webContents.send.mock.calls).toEqual([
            ['COUCH:VOICE_PRESSED'],
        ]);
    });

    it('ignores the other buttons', () => {
        buttons.readUsage.mockReturnValue(0xe9);
        const { win, input, setActive } = attach();
        setActive(true);

        input();

        expect(win.webContents.send).not.toHaveBeenCalled();
    });

    it('stops listening when switched off or closed', () => {
        const { setActive, close } = attach();
        setActive(true);
        setActive(false);
        setActive(true);
        close();

        expect(buttons.stopListening).toHaveBeenCalledTimes(2);
    });

    it('stops listening when the page goes away', () => {
        const { setActive, reload } = attach();
        setActive(true);

        reload();

        expect(buttons.stopListening).toHaveBeenCalledTimes(1);
    });

    it('dictates only for the window in front with the couch mode on', () => {
        const { win, setActive, dictate } = attach();
        dictate();
        setActive(true);
        win.isFocused.mockReturnValueOnce(false);
        dictate();
        expect(buttons.startDictation).not.toHaveBeenCalled();

        dictate();

        expect(buttons.startDictation).toHaveBeenCalledTimes(1);
    });

    it('keeps the application running when Windows cannot be called', () => {
        const { setActive } = attach();
        create.mockImplementationOnce(() => {
            throw new Error('no koffi');
        });

        expect(() => setActive(true)).not.toThrow();
        buttons.listen.mockReturnValueOnce(false);
        setActive(true);

        expect(warn).toHaveBeenCalledTimes(2);
    });

    it('does nothing outside Windows', () => {
        const { win } = attach('darwin');

        expect(win.hookWindowMessage).not.toHaveBeenCalled();
    });
});

describe('createWindowsRemoteButtons', () => {
    const register = jest.fn(() => true);
    const key = jest.fn();
    const read = jest.fn(
        (
            _input: unknown,
            _command: number,
            data: Buffer | null,
            size: number[]
        ) => {
            if (data) report(VOICE_COMMAND_USAGE).copy(data);
            else size[0] = 35;
            return 0;
        }
    );
    const load = () =>
        ({
            load: () => ({
                func: (declaration: string) => {
                    if (declaration.includes('RegisterRawInputDevices')) {
                        return register;
                    }
                    return declaration.includes('GetRawInputData') ? read : key;
                },
            }),
        }) as unknown as typeof import('koffi');

    beforeEach(() => jest.clearAllMocks());

    it('registers the consumer controls for the window, then removes them', () => {
        const handle = Buffer.alloc(8);
        handle.writeBigUInt64LE(BigInt(99));
        const buttons = createWindowsRemoteButtons(load, 8);

        expect(buttons.listen(handle)).toBe(true);
        buttons.stopListening();

        const [added, removed] = register.mock.calls.map(
            (call) => (call as unknown as [Buffer])[0]
        );
        expect([added.readUInt16LE(0), added.readUInt16LE(2)]).toEqual([
            0x0c, 0x01,
        ]);
        expect(added.readUInt32LE(4)).toBe(0);
        expect(added.readBigUInt64LE(8)).toBe(BigInt(99));
        expect(removed.readUInt32LE(4)).toBe(1);
        expect(removed.readBigUInt64LE(8)).toBe(BigInt(0));
    });

    it('reads the usage behind an input handle', () => {
        const buttons = createWindowsRemoteButtons(load, 8);

        expect(buttons.readUsage(Buffer.alloc(8))).toBe(VOICE_COMMAND_USAGE);

        read.mockImplementationOnce(() => 0);
        expect(buttons.readUsage(Buffer.alloc(8))).toBe(0);
    });

    it('presses Windows + H and releases both keys', () => {
        createWindowsRemoteButtons(load, 8).startDictation();

        expect(key.mock.calls.map(([vk, , flags]) => [vk, flags])).toEqual([
            [0x5b, 1],
            [0x48, 0],
            [0x48, 2],
            [0x5b, 3],
        ]);
    });
});
