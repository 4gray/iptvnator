import {
    attachCouchHomeKey,
    COUCH_HOME_HOTKEY_ID,
    createWindowsHomeKeyReservation,
    setCouchHomeKeyActive,
} from './window-couch-home';

type Listener = () => void;

function fakeWindow(focused = true) {
    const listeners = new Map<string, Listener>();
    let hook: ((wParam: Buffer) => void) | undefined;
    const handle = Buffer.alloc(8);
    handle.writeBigUInt64LE(BigInt(1234));
    const win = {
        webContents: {
            send: jest.fn(),
            isDestroyed: () => false,
            on: (event: string, listener: Listener) =>
                listeners.set(event, listener),
        },
        isFocused: jest.fn(() => focused),
        isDestroyed: jest.fn(() => false),
        getNativeWindowHandle: jest.fn(() => handle),
        on: (event: string, listener: Listener) =>
            listeners.set(event, listener),
        hookWindowMessage: jest.fn(
            (_message: number, listener: (wParam: Buffer) => void) => {
                hook = listener;
            }
        ),
    };
    return {
        win,
        handle,
        browserWindow: win as unknown as Electron.BrowserWindow,
        emit: (event: string) => listeners.get(event)?.(),
        hotKey: (id: number) => {
            const wParam = Buffer.alloc(8);
            wParam.writeUInt32LE(id);
            hook?.(wParam);
        },
    };
}

describe('attachCouchHomeKey', () => {
    const reservation = { reserve: jest.fn(), release: jest.fn() };
    const create = jest.fn(() => reservation);
    let warn: jest.SpyInstance;

    beforeEach(() => {
        jest.clearAllMocks();
        reservation.reserve.mockReturnValue(true);
        warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    });

    afterEach(() => warn.mockRestore());

    function attach(focused = true) {
        const fake = fakeWindow(focused);
        attachCouchHomeKey(fake.browserWindow, 'win32', create);
        const setActive = (active: boolean) =>
            setCouchHomeKeyActive(fake.browserWindow.webContents, active);
        return { ...fake, setActive };
    }

    it('reserves nothing until the couch mode runs', () => {
        const { emit } = attach();

        emit('focus');

        expect(create).not.toHaveBeenCalled();
    });

    it('holds the key only while the couch mode window has the focus', () => {
        const { emit, handle, setActive } = attach();

        setActive(true);
        emit('focus');
        expect(reservation.reserve.mock.calls).toEqual([[handle]]);

        emit('blur');
        expect(reservation.release.mock.calls).toEqual([[handle]]);

        emit('focus');
        setActive(false);
        expect(reservation.reserve).toHaveBeenCalledTimes(2);
        expect(reservation.release).toHaveBeenCalledTimes(2);
    });

    it('waits for the focus', () => {
        const { emit, setActive } = attach(false);

        setActive(true);
        expect(reservation.reserve).not.toHaveBeenCalled();

        emit('focus');
        expect(reservation.reserve).toHaveBeenCalledTimes(1);
    });

    it('releases the key when the window closes', () => {
        const { emit, setActive } = attach();
        setActive(true);

        emit('closed');

        expect(reservation.release).toHaveBeenCalledTimes(1);
    });

    it.each(['did-navigate', 'render-process-gone'])(
        'gives the key back on %s until a page asks again',
        (event) => {
            const { emit, setActive } = attach();
            setActive(true);

            emit(event);
            emit('focus');
            expect(reservation.release).toHaveBeenCalledTimes(1);
            expect(reservation.reserve).toHaveBeenCalledTimes(1);

            setActive(true);
            expect(reservation.reserve).toHaveBeenCalledTimes(2);
        }
    );

    it('sends its own hot key to the page', () => {
        const { win, hotKey } = attach();

        hotKey(COUCH_HOME_HOTKEY_ID + 1);
        expect(win.webContents.send).not.toHaveBeenCalled();

        hotKey(COUCH_HOME_HOTKEY_ID);
        expect(win.webContents.send.mock.calls).toEqual([
            ['COUCH:HOME_PRESSED'],
        ]);

        win.isDestroyed.mockReturnValue(true);
        hotKey(COUCH_HOME_HOTKEY_ID);
        expect(win.webContents.send).toHaveBeenCalledTimes(1);
    });

    it('tries again at the next focus when the key is taken', () => {
        reservation.reserve.mockReturnValueOnce(false);
        const { emit, setActive } = attach();

        setActive(true);
        emit('blur');
        expect(reservation.release).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalledTimes(1);

        emit('focus');
        expect(reservation.reserve).toHaveBeenCalledTimes(2);
    });

    it('keeps the application running when Windows cannot be called', () => {
        const { setActive } = attach();
        create.mockImplementationOnce(() => {
            throw new Error('no koffi');
        });

        expect(() => setActive(true)).not.toThrow();
        expect(warn).toHaveBeenCalledTimes(1);
    });

    it('does nothing outside Windows', () => {
        const fake = fakeWindow();
        attachCouchHomeKey(fake.browserWindow, 'linux', create);

        setCouchHomeKeyActive(fake.browserWindow.webContents, true);

        expect(fake.win.hookWindowMessage).not.toHaveBeenCalled();
        expect(create).not.toHaveBeenCalled();
    });
});

describe('createWindowsHomeKeyReservation', () => {
    const register = jest.fn(() => true);
    const unregister = jest.fn(() => true);
    const load = () =>
        ({
            load: () => ({
                func: (declaration: string) =>
                    declaration.includes('UnregisterHotKey')
                        ? unregister
                        : register,
            }),
        }) as unknown as typeof import('koffi');

    it.each([
        [8, BigInt(77)],
        [4, 77],
    ])('reserves Browser Home for a %i byte window handle', (size, hwnd) => {
        const handle = Buffer.alloc(size);
        handle.writeUInt32LE(77);
        const reservation = createWindowsHomeKeyReservation(load);

        expect(reservation.reserve(handle)).toBe(true);
        reservation.release(handle);

        expect(register).toHaveBeenLastCalledWith(
            hwnd,
            COUCH_HOME_HOTKEY_ID,
            0x4000,
            0xac
        );
        expect(unregister).toHaveBeenLastCalledWith(hwnd, COUCH_HOME_HOTKEY_ID);
    });
});
