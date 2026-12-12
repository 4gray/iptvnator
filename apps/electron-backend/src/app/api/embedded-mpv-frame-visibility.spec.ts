jest.mock('electron', () => ({
    ipcRenderer: { invoke: jest.fn(() => Promise.resolve()) },
}));

import { ipcRenderer } from 'electron';
import { EMBEDDED_MPV_SET_FRAME_VISIBLE } from '@iptvnator/shared/interfaces';
import {
    EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY,
    EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY,
    trackFrameVisibility,
    untrackFrameVisibility,
} from './embedded-mpv-frame-visibility';

describe('embedded MPV frame visibility', () => {
    const invoke = ipcRenderer.invoke as jest.Mock;
    const listeners: Array<() => void> = [];
    const stored = new Map<string, string>();
    const page = {
        visibilityState: 'visible',
        addEventListener: (_name: string, listener: () => void) =>
            listeners.push(listener),
    };
    const change = (state: string) => {
        page.visibilityState = state;
        listeners.forEach((listener) => listener());
    };

    beforeAll(() => {
        Object.defineProperty(globalThis, 'document', {
            configurable: true,
            value: page,
        });
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: { getItem: (key: string) => stored.get(key) ?? null },
        });
    });

    afterAll(() => {
        Reflect.deleteProperty(globalThis, 'document');
        Reflect.deleteProperty(globalThis, 'localStorage');
    });

    beforeEach(() => {
        invoke.mockClear();
        stored.clear();
        page.visibilityState = 'visible';
    });

    it('reports the state at attach and on every visibility change', () => {
        trackFrameVisibility('one');
        expect(invoke).toHaveBeenLastCalledWith(
            EMBEDDED_MPV_SET_FRAME_VISIBLE,
            'one',
            true
        );

        change('hidden');
        expect(invoke).toHaveBeenLastCalledWith(
            EMBEDDED_MPV_SET_FRAME_VISIBLE,
            'one',
            false
        );

        change('visible');
        expect(invoke).toHaveBeenLastCalledWith(
            EMBEDDED_MPV_SET_FRAME_VISIBLE,
            'one',
            true
        );
        untrackFrameVisibility('one');
    });

    it('reports hidden for a view attached while the window is hidden', () => {
        page.visibilityState = 'hidden';
        trackFrameVisibility('late');
        expect(invoke).toHaveBeenLastCalledWith(
            EMBEDDED_MPV_SET_FRAME_VISIBLE,
            'late',
            false
        );
        untrackFrameVisibility('late');
    });

    it('reports every attached session and none that was detached', () => {
        trackFrameVisibility('kept');
        trackFrameVisibility('gone');
        untrackFrameVisibility('gone');
        invoke.mockClear();

        change('hidden');
        expect(invoke.mock.calls).toEqual([
            [EMBEDDED_MPV_SET_FRAME_VISIBLE, 'kept', false],
        ]);
        untrackFrameVisibility('kept');
    });

    it('keeps the helper rendering when the kill switch is off', () => {
        stored.set(EMBEDDED_MPV_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY, 'off');
        trackFrameVisibility('switch');
        change('hidden');
        expect(invoke).toHaveBeenLastCalledWith(
            EMBEDDED_MPV_SET_FRAME_VISIBLE,
            'switch',
            true
        );
        untrackFrameVisibility('switch');
    });

    it('governs each session by the kill switch it was tracked under', () => {
        stored.set(
            EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY,
            'off'
        );
        trackFrameVisibility(
            'native',
            EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY
        );
        trackFrameVisibility('copy');
        invoke.mockClear();

        change('hidden');
        expect(invoke.mock.calls).toEqual([
            [EMBEDDED_MPV_SET_FRAME_VISIBLE, 'native', true],
            [EMBEDDED_MPV_SET_FRAME_VISIBLE, 'copy', false],
        ]);
        untrackFrameVisibility('native');
        untrackFrameVisibility('copy');
    });

    it('lets a frame pump re-track a session under its own kill switch', () => {
        stored.set(
            EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY,
            'off'
        );
        trackFrameVisibility(
            'pumped',
            EMBEDDED_MPV_NATIVE_HIDDEN_RENDER_PAUSE_KILL_SWITCH_KEY
        );
        trackFrameVisibility('pumped');
        invoke.mockClear();

        change('hidden');
        expect(invoke.mock.calls).toEqual([
            [EMBEDDED_MPV_SET_FRAME_VISIBLE, 'pumped', false],
        ]);
        untrackFrameVisibility('pumped');
    });

    it('pauses as usual when storage cannot be read', () => {
        Object.defineProperty(globalThis, 'localStorage', {
            configurable: true,
            value: {
                getItem: () => {
                    throw new Error('storage is unavailable');
                },
            },
        });
        try {
            page.visibilityState = 'hidden';
            trackFrameVisibility('blocked');
            expect(invoke).toHaveBeenLastCalledWith(
                EMBEDDED_MPV_SET_FRAME_VISIBLE,
                'blocked',
                false
            );
        } finally {
            untrackFrameVisibility('blocked');
            Object.defineProperty(globalThis, 'localStorage', {
                configurable: true,
                value: { getItem: (key: string) => stored.get(key) ?? null },
            });
        }
    });

    it('survives a session that ended before the report arrived', async () => {
        invoke.mockRejectedValueOnce(new Error('session was not found'));
        trackFrameVisibility('ended');
        await Promise.resolve();
        untrackFrameVisibility('ended');
    });
});
