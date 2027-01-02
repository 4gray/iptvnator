import { Injector, runInInjectionContext, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { AndroidInlineSurface } from './android-inline-surface';
import type { AndroidPlaybackWindow } from './android-native-playback-request';

describe('AndroidInlineSurface', () => {
    let posted: unknown[][];
    let shell: AndroidPlaybackWindow;
    let surface: HTMLElement;
    const pending = signal(true);

    function create(): AndroidInlineSurface {
        return runInInjectionContext(
            TestBed.inject(Injector),
            () => new AndroidInlineSurface(shell, pending)
        );
    }

    beforeEach(() => {
        posted = [];
        pending.set(true);
        shell = window as AndroidPlaybackWindow;
        shell.TvShell = {
            postMessage: (message) => posted.push(JSON.parse(message)),
        };
        document.body.style.backgroundColor = 'rgb(18, 52, 86)';
        surface = document.createElement('div');
        surface.style.backgroundColor = 'rgb(0, 0, 0)';
        document.body.append(surface);
        surface.getBoundingClientRect = () =>
            ({
                left: 10,
                top: 20,
                width: 320,
                height: 180,
                bottom: 200,
            }) as DOMRect;
    });

    afterEach(() => {
        surface.remove();
        document.body.style.backgroundColor = '';
        delete shell.TvShell;
        delete shell.iptvnatorAndroidInlinePlayback;
    });

    it('stays out of the launch when the shell plays in its own screen', () => {
        const inline = create();
        expect(inline.open('a', surface, true)).toBeNull();
        expect(inline.active()).toBe(false);
    });

    it('leaves a temporary portal link to the player screen', () => {
        shell.iptvnatorAndroidInlinePlayback = 'over';
        expect(create().open('a', surface, false)).toBeNull();
    });

    it('reports the player rectangle and keeps the page painted in over mode', () => {
        shell.iptvnatorAndroidInlinePlayback = 'over';
        const inline = create();
        expect(inline.open('a', surface, true)).toEqual([
            10,
            20,
            320,
            180,
            window.innerWidth,
            '#000000',
        ]);
        expect(inline.active()).toBe(true);
        expect(surface.style.backgroundColor).toBe('rgb(0, 0, 0)');
        inline.enterFullscreen();
        expect(posted).toEqual([['nativeFullscreen', 'a', true]]);
    });

    it('parks the video while a menu or dialog is open in over mode', () => {
        shell.iptvnatorAndroidInlinePlayback = 'over';
        const pane = document.createElement('div');
        pane.className = 'cdk-overlay-pane';
        document.body.append(pane);
        expect(create().open('a', surface, true)?.[2]).toBe(0);
        pane.classList.add('mat-mdc-tooltip-panel');
        expect(create().open('b', surface, true)?.[2]).toBe(320);
        pane.remove();
    });

    it('clears the page behind the video in under mode and restores it', () => {
        shell.iptvnatorAndroidInlinePlayback = 'under';
        const inline = create();
        expect(inline.open('a', surface, true)?.[5]).toBe('#123456');
        expect(surface.style.backgroundColor).toBe('transparent');
        expect(document.body.style.backgroundColor).toBe('transparent');

        pending.set(false);
        TestBed.tick();

        expect(inline.active()).toBe(false);
        expect(surface.style.backgroundColor).toBe('rgb(0, 0, 0)');
        expect(document.body.style.backgroundColor).toBe('rgb(18, 52, 86)');
    });
    it('posts the rectangle again only after the player moved', () => {
        shell.iptvnatorAndroidInlinePlayback = 'over';
        const frames: FrameRequestCallback[] = [];
        const request = vi
            .spyOn(window, 'requestAnimationFrame')
            .mockImplementation((callback) => frames.push(callback));
        const inline = create();
        inline.open('a', surface, true);

        frames.shift()?.(0);
        expect(posted).toEqual([]);

        surface.getBoundingClientRect = () =>
            ({
                left: 10,
                top: 60,
                width: 320,
                height: 180,
                bottom: 240,
            }) as DOMRect;
        frames.shift()?.(16);
        expect(posted).toEqual([
            [
                'nativeBounds',
                'a',
                [10, 60, 320, 180, window.innerWidth, '#000000'],
            ],
        ]);

        inline.stop();
        frames.shift()?.(32);
        expect(posted).toHaveLength(1);
        request.mockRestore();
    });

    it('keeps the strip of Android actions clear of the video in over mode', () => {
        shell.iptvnatorAndroidInlinePlayback = 'over';
        const actions = document.createElement('div');
        actions.className = 'web-player-android-actions';
        actions.getBoundingClientRect = () => ({ bottom: 52 }) as DOMRect;
        surface.append(actions);
        expect(create().open('a', surface, true)?.slice(0, 4)).toEqual([
            10, 60, 320, 140,
        ]);
    });

    it('ends the layer and continues once its result arrived', () => {
        shell.iptvnatorAndroidInlinePlayback = 'under';
        const inline = create();
        const done = vi.fn();
        expect(inline.finish(done)).toBe(false);

        inline.open('a', surface, true);
        expect(inline.finish(done)).toBe(true);
        expect(posted).toEqual([['finishNative', 'a']]);
        window.dispatchEvent(new Event('iptvnator:android-playback-result'));
        expect(done).toHaveBeenCalledTimes(1);
    });

    it('treats a page without any background as black', () => {
        shell.iptvnatorAndroidInlinePlayback = 'under';
        document.body.style.backgroundColor = 'rgba(0, 0, 0, 0)';
        surface.style.backgroundColor = '';
        expect(create().open('a', surface, true)?.[5]).toBe('#000000');
    });
});
