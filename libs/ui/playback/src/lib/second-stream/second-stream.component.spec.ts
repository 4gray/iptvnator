import type { Mock } from 'vitest';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, convertToParamMap } from '@angular/router';
import {
    SecondStreamCatalogService,
    UnifiedRecentDataService,
    type SecondStreamSelection,
} from '@iptvnator/portal/shared/data-access';
import { PORTAL_PLAYBACK_POSITIONS } from '@iptvnator/portal/shared/util';
import { PLAYBACK_ACTIVITY_EVENTS } from '@iptvnator/services/activity-events';
import { setActivePersonalScope } from '@iptvnator/services/profiles';
import { SourceActivityService } from '@iptvnator/services';
import type { ResolvedPortalPlayback } from '@iptvnator/shared/interfaces';
import { TranslateModule } from '@ngx-translate/core';
import { firstValueFrom, NEVER, Subject } from 'rxjs';
import { EmbeddedMpvPlayerComponent } from '../embedded-mpv-player/embedded-mpv-player.component';
import { createLoadingSession } from '../embedded-mpv-player/embedded-mpv-session-factory';
import { pickerStreamIdentity } from './second-stream-identity';
import type {
    CompanionSlot,
    MultiviewSlot,
    SecondStreamPickerData,
} from './second-stream-open-stream';
import { PLAYER_SERIES_KEY } from '../player-controls/series-track-choice';
import { SecondStreamComponent } from './second-stream.component';

const playback = {
    title: 'Synthetic movie',
    streamUrl: 'https://media.example.test/movie.webm',
    isLive: false,
};
const selection: SecondStreamSelection = {
    playback,
    item: {
        uid: 'synthetic-channel',
        name: 'Synthetic channel',
        sourceType: 'm3u',
        contentType: 'live',
        playlistId: 'synthetic-playlist',
        playlistName: 'Synthetic playlist',
    },
};
const distinctSelection = (slot: CompanionSlot): SecondStreamSelection => ({
    ...selection,
    playback: {
        ...playback,
        title: `Synthetic companion ${slot}`,
        streamUrl: `https://media.example.test/companion-${slot}.webm`,
    },
    item: {
        ...selection.item,
        uid: `synthetic-${slot}`,
        playlistId: `source-${slot}`,
    },
});
const vodSelection = (
    id: number,
    startTime?: number
): SecondStreamSelection => ({
    ...selection,
    playback: {
        ...playback,
        startTime,
        contentInfo: {
            playlistId: 'synthetic-playlist',
            contentType: 'vod',
            contentXtreamId: id,
        },
    },
});

function deferredAck() {
    let resolve!: (value: null) => void;
    const promise = new Promise<null>((done) => (resolve = done));
    return { promise, confirm: () => resolve(null) };
}

describe('SecondStreamComponent', () => {
    let component: SecondStreamComponent;
    let fixture: ComponentFixture<SecondStreamComponent>;
    let first: EmbeddedMpvPlayerComponent;
    let volume: Mock;
    let opened: Subject<void>;
    let afterClosed: Subject<SecondStreamSelection | undefined>;
    const dialogClose = vi.fn();
    const openDialog = vi.fn();
    const savePlaybackPosition = vi.fn();
    const recordPlayback = vi.fn();
    const activity = {
        active: vi.fn(() => false),
        begin: vi.fn().mockResolvedValue(undefined),
        checkpoint: vi.fn().mockResolvedValue(undefined),
    };
    const blocked = signal<readonly string[]>([]);
    const lockedCategory = signal<number | null>(null);
    const rebindLiveCategory = vi.fn();
    const originalElectron = Object.getOwnPropertyDescriptor(
        window,
        'electron'
    );
    const route = {
        snapshot: {
            pathFromRoot: [
                {
                    routeConfig: { path: 'xtreams/:id' },
                    paramMap: convertToParamMap({ id: 'source-1' }),
                },
                {
                    routeConfig: { path: 'movies' },
                    paramMap: convertToParamMap({}),
                },
            ],
        },
    };
    const companionPlayers = signal<EmbeddedMpvPlayerComponent[]>([]);
    function makePlayer(
        slot: MultiviewSlot,
        content: ResolvedPortalPlayback,
        gain = 0
    ) {
        const playerFixture = TestBed.createComponent(
            EmbeddedMpvPlayerComponent
        );
        playerFixture.componentRef.setInput('playback', content);
        playerFixture.componentRef.setInput('multiviewSlot', slot);
        const player = playerFixture.componentInstance;
        player.controller.support.set({
            supported: true,
            engine: 'frame-copy',
            platform: 'test',
        });
        player.controller.sessionId.set(`session-${slot}`);
        player.controller.session.set({
            ...createLoadingSession(content, gain),
            id: `session-${slot}`,
            status: 'playing',
        });
        return player;
    }

    beforeEach(() => {
        volume = vi.fn().mockResolvedValue(null);
        opened = new Subject();
        afterClosed = new Subject();
        companionPlayers.set([]);
        dialogClose
            .mockReset()
            .mockImplementation(() => afterClosed.next(undefined));
        openDialog.mockReset().mockImplementation(() => {
            queueMicrotask(() => opened.next());
            return { close: dialogClose, afterClosed: () => afterClosed };
        });
        savePlaybackPosition.mockReset().mockResolvedValue(undefined);
        recordPlayback.mockReset().mockResolvedValue(undefined);
        blocked.set([]);
        lockedCategory.set(null);
        rebindLiveCategory.mockReset();
        activity.active.mockReturnValue(false);
        activity.begin.mockClear();
        activity.checkpoint.mockClear();
        Object.defineProperty(window, 'electron', {
            configurable: true,
            value: { setEmbeddedMpvVolume: volume },
        });
        TestBed.configureTestingModule({
            providers: [
                { provide: PLAYBACK_ACTIVITY_EVENTS, useValue: activity },
                {
                    provide: MatDialog,
                    useValue: {
                        open: openDialog,
                        openDialogs: [],
                        afterOpened: NEVER,
                        afterAllClosed: NEVER,
                    },
                },
                {
                    provide: PORTAL_PLAYBACK_POSITIONS,
                    useValue: { savePlaybackPosition },
                },
                {
                    provide: UnifiedRecentDataService,
                    useValue: { recordPlayback },
                },
                { provide: ActivatedRoute, useValue: route },
                {
                    provide: SecondStreamCatalogService,
                    useValue: {
                        rebindLiveCategory,
                        isAllowed: (item: SecondStreamSelection['item']) =>
                            !blocked().includes(item.playlistId) &&
                            (lockedCategory() === null ||
                                item.categoryId !== lockedCategory()),
                    },
                },
            ],
            imports: [
                TranslateModule.forRoot(),
                SecondStreamComponent,
                EmbeddedMpvPlayerComponent,
            ],
        });
        TestBed.overrideComponent(EmbeddedMpvPlayerComponent, {
            set: { template: '' },
        });
        first = makePlayer(1, playback, 0.5);
        fixture = TestBed.createComponent(SecondStreamComponent);
        fixture.componentRef.setInput('primary', first);
        component = fixture.componentInstance;
        Object.defineProperty(component, 'companionPlayers', {
            value: companionPlayers,
        });
    });

    afterEach(() => {
        TestBed.resetTestingModule();
        setActivePersonalScope('shared');
        if (originalElectron)
            Object.defineProperty(window, 'electron', originalElectron);
        else Reflect.deleteProperty(window, 'electron');
    });

    async function dialogFor(slot?: CompanionSlot, replace = false) {
        const ready = firstValueFrom(opened);
        const result = component.openPicker(slot, replace);
        await ready;
        return {
            result,
            data: openDialog.mock.lastCall?.[1].data as SecondStreamPickerData,
        };
    }

    async function choose(
        slot: CompanionSlot,
        choice = distinctSelection(slot),
        replace = false
    ) {
        const { result } = await dialogFor(slot, replace);
        afterClosed.next(choice);
        expect(await result).toBe(slot);
        const accepted = component.selectionAt(slot)?.playback;
        if (!accepted) throw new Error('Missing companion playback');
        const player = makePlayer(slot, accepted);
        companionPlayers.update((players) => [
            ...players.filter((p) => p.multiviewSlot() !== slot),
            player,
        ]);
        return player;
    }

    function report(
        slot: CompanionSlot,
        player: EmbeddedMpvPlayerComponent,
        currentTime: number,
        status: 'playing' | 'paused' | 'ended' = 'playing'
    ) {
        const current = player.playback();
        if (!current) throw new Error('Missing player playback');
        player.controller.session.update(
            (session) => session && { ...session, status }
        );
        component.savePosition(slot, current, player, {
            currentTime,
            duration: 120,
            playing: status === 'playing',
        });
    }

    it('forwards the primary caption preference to a new companion', async () => {
        vi.spyOn(first, 'showCaptions').mockReturnValue(false);
        await choose(2);
        fixture.detectChanges();

        const companion = fixture.debugElement.query(
            By.directive(EmbeddedMpvPlayerComponent)
        ).componentInstance as EmbeddedMpvPlayerComponent;
        expect(companion.showCaptions()).toBe(false);
    });

    it('keeps the track choice of a companion with its own series', async () => {
        await choose(2, {
            ...selection,
            playback: {
                ...playback,
                contentInfo: {
                    playlistId: 'companion-source',
                    contentXtreamId: 5,
                    contentType: 'episode',
                    seriesXtreamId: 7,
                },
            },
        });
        fixture.detectChanges();

        const seriesKey = fixture.debugElement
            .query(By.directive(EmbeddedMpvPlayerComponent))
            .injector.get(PLAYER_SERIES_KEY);
        expect(seriesKey()).toBe('["shared","companion-source",7]');
    });

    it('keeps number shortcuts on the grid stage after a pointer selects a control', () => {
        component.setLayout('grid');
        const stage = document.createElement('div');
        stage.dataset['multiviewStage'] = '';
        stage.tabIndex = 0;
        const strip = stage.appendChild(document.createElement('div'));
        const control = strip.appendChild(document.createElement('button'));
        control.setAttribute('aria-pressed', 'false');
        (fixture.nativeElement as HTMLElement).appendChild(stage);
        strip.addEventListener('click', (event) =>
            component.onStripClick(event)
        );
        const click = new MouseEvent('click', { bubbles: true });
        Object.defineProperty(click, 'pointerType', { value: 'mouse' });

        control.focus();
        control.dispatchEvent(click);

        expect(document.activeElement).toBe(stage);
    });

    it('keeps Focus active while adding windows and when the large window closes', async () => {
        component.setLayout('focus');
        expect(component.layout()).toBe('focus');
        const second = await choose(2);
        const fourth = await choose(4);
        expect(await component.selectSound(4)).toBe(true);
        expect(component.layout()).toBe('focus');
        expect(component.controlsSlot()).toBe(4);
        expect(component.audioSlot()).toBe(4);
        expect(first.controller.sessionId()).toBe('session-1');
        expect(second.controller.sessionId()).toBe('session-2');
        expect(fourth.controller.sessionId()).toBe('session-4');

        await component.close(4);
        await component.close(2);
        expect(component.layout()).toBe('focus');
        expect(component.controlsSlot()).toBe(1);
    });

    it('keeps the fullscreen strip in Grid and Focus only', async () => {
        const stage = { left: 0, top: 0, width: 800, height: 600 };
        component.placement.measure(stage, stage, true);
        expect(component.stripVisible()).toBe(false);

        for (const layout of ['grid', 'focus'] as const) {
            component.setLayout(layout);
            expect(component.stripVisible()).toBe(true);
        }
        await choose(2);
        for (const layout of ['pip', 'side-by-side'] as const) {
            component.setLayout(layout);
            expect(component.multiviewOpen()).toBe(true);
            expect(component.stripVisible()).toBe(false);
        }

        component.placement.measure(stage, stage, false);
        expect(component.stripVisible()).toBe(true);
        expect(component.layout()).toBe('side-by-side');
    });

    it('keeps stable slot numbers and playback through layout changes and reuses the first empty slot', async () => {
        expect(component.layout()).toBe('single');
        expect(component.stripVisible()).toBe(false);
        component.setLayout('grid');
        expect(component.layout()).toBe('grid');
        expect(component.stripVisible()).toBe(true);
        expect(component.active()).toBe(false);
        const fourth = await choose(4);
        const retained = component.selectionAt(4);
        await choose(2);
        component.setLayout('side-by-side');
        expect(component.layout()).toBe('grid');
        await component.close(2);
        component.setLayout('side-by-side');
        expect(component.pairedSlot()).toBe(4);
        expect(component.openStreams().map((stream) => stream.slot)).toEqual([
            1, 4,
        ]);
        component.setLayout('pip');
        component.setLayout('grid');
        expect(component.selectionAt(4)).toBe(retained);
        expect(component.firstEmptySlot()).toBe(2);
        const { result } = await dialogFor();
        afterClosed.next(distinctSelection(2));
        expect(await result).toBe(2);
        await choose(3);
        expect(component.firstEmptySlot()).toBeUndefined();
        expect(await component.openPicker()).toBeNull();
        expect(fourth.controller.sessionId()).toBe('session-4');
        expect(first.controller.sessionId()).toBe('session-1');
    });

    it('opens one picker on the active portal and applies its selection', async () => {
        const opening = dialogFor();
        expect(await component.openPicker()).toBeNull();
        const { result, data } = await opening;
        expect(openDialog).toHaveBeenCalledTimes(1);
        expect(data).toEqual(
            expect.objectContaining({
                slot: 2,
                replace: false,
                returningToOriginal: false,
                initialPlaylist: 'source-1',
            })
        );
        afterClosed.next(selection);
        expect(await result).toBe(2);
        expect(component.selectionAt(2)).toBe(selection);
        expect(component.layout()).toBe('pip');
        expect(component.editing()).toBe(false);
    });

    it('closes the picker when frame-copy support is lost', async () => {
        const opening = component.openPicker();
        first.controller.support.set(null);
        expect(await opening).toBeNull();
        expect(openDialog).not.toHaveBeenCalled();
        first.controller.support.set({
            supported: true,
            engine: 'frame-copy',
            platform: 'test',
        });
        const { result } = await dialogFor();
        first.controller.support.set(null);
        TestBed.tick();
        expect(await result).toBeNull();
        expect(dialogClose).toHaveBeenCalledTimes(1);
        expect(component.editing()).toBe(false);
    });

    it('discards picker results from an earlier route or an exited grid', async () => {
        const { result: stale } = await dialogFor(4);
        route.snapshot = { ...route.snapshot };
        afterClosed.next(selection);
        expect(await stale).toBeNull();
        component.setLayout('grid');
        const { result: exited } = await dialogFor(4);
        dialogClose.mockImplementationOnce(() => undefined);
        await component.close();
        afterClosed.next(selection);
        expect(await exited).toBeNull();
        expect(component.layout()).toBe('single');
        expect(component.selectionAt(4)).toBeNull();
    });

    it('discards a stale picker result after primary playback changes', async () => {
        const { result } = await dialogFor(2);
        Object.defineProperty(first, 'playback', {
            value: signal({ ...playback }),
        });
        afterClosed.next(selection);
        expect(await result).toBeNull();
        expect(component.active()).toBe(false);
    });

    it('closes the old picker and allows a new one while the same live primary stays mounted', async () => {
        const live = { ...playback, isLive: true };
        Object.defineProperty(first, 'playback', { value: signal(live) });
        const { result } = await dialogFor(2);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        window.dispatchEvent(new Event('iptvnator-profile-switched'));
        expect(dialogClose).toHaveBeenCalledTimes(1);
        expect(component.editing()).toBe(false);
        // Reopen before the old afterClosed continuation gets a turn.
        const incoming = dialogFor(2);
        expect(await result).toBeNull();
        const openedIncoming = await incoming;
        expect(component.editing()).toBe(true);
        afterClosed.next(vodSelection(42, 18));
        expect(await openedIncoming.result).toBe(2);
        expect(first.playback()).toBe(live);
        expect(component.selectionAt(2)?.playback.startTime).toBe(18);
    });

    it.each([false, true])(
        'rejects a pending movie resume after a profile change (return=%s)',
        async (returnToDefault) => {
            const live = { ...playback, isLive: true };
            Object.defineProperty(first, 'playback', { value: signal(live) });
            const { result } = await dialogFor(2);
            // The resolver read Default's resume before finishing its provider request.
            const oldResume = vodSelection(42, 75);
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            if (returnToDefault) setActivePersonalScope('shared');
            afterClosed.next(oldResume);
            expect(await result).toBeNull();
            expect(first.playback()).toBe(live);
            expect(component.selectionAt(2)).toBeNull();
            expect(savePlaybackPosition).not.toHaveBeenCalled();
            expect(recordPlayback).not.toHaveBeenCalled();
            const incoming = await choose(2, vodSelection(42, 18));
            expect(incoming.playback()?.startTime).toBe(18);
            report(2, incoming, 24);
            expect(savePlaybackPosition).toHaveBeenCalled();
        }
    );

    it('rejects a profile change while the companion picker chunk is loading', async () => {
        const pending = component.openPicker(2);
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        setActivePersonalScope('shared');
        // Also drain the old dialog on the unfixed implementation, avoiding a hung test.
        await new Promise((resolve) => setTimeout(resolve, 0));
        afterClosed.next(vodSelection(42, 75));
        expect(await pending).toBeNull();
        expect(openDialog).not.toHaveBeenCalled();
    });

    it('rejects a replacement resume when the profile changes during audio handoff', async () => {
        await choose(2, vodSelection(41));
        await component.swap();
        const { result } = await dialogFor(2, true);
        const mute = deferredAck();
        volume.mockReturnValueOnce(mute.promise);
        afterClosed.next(vodSelection(42, 75));
        await Promise.resolve();
        setActivePersonalScope('profile:11111111-1111-4111-8111-111111111111');
        mute.confirm();
        expect(await result).toBeNull();
        expect(
            component.selectionAt(2)?.playback.contentInfo?.contentXtreamId
        ).toBe(41);
    });

    it('reclamps the floating window on viewport changes and removes listeners on destroy', () => {
        const stage = document.createElement('section');
        const measure = vi.spyOn(component.placement, 'measure');
        const resizeObserver = Object.getOwnPropertyDescriptor(
            globalThis,
            'ResizeObserver'
        );
        const observe = vi.fn();
        const disconnect = vi.fn();
        Object.defineProperty(globalThis, 'ResizeObserver', {
            configurable: true,
            value: class {
                observe = observe;
                disconnect = disconnect;
            },
        });
        try {
            fixture.componentRef.setInput('fullscreenTarget', stage);
            fixture.detectChanges();
            expect(observe).toHaveBeenCalledWith(stage);
            expect(measure).toHaveBeenCalledTimes(1);
            window.dispatchEvent(new Event('resize'));
            document.dispatchEvent(new Event('fullscreenchange'));
            expect(measure).toHaveBeenCalledTimes(3);
            fixture.destroy();
            expect(disconnect).toHaveBeenCalledTimes(1);
            window.dispatchEvent(new Event('resize'));
            document.dispatchEvent(new Event('fullscreenchange'));
            expect(measure).toHaveBeenCalledTimes(3);
        } finally {
            fixture.destroy();
            if (resizeObserver)
                Object.defineProperty(
                    globalThis,
                    'ResizeObserver',
                    resizeObserver
                );
            else Reflect.deleteProperty(globalThis, 'ResizeObserver');
        }
    });

    it('lists both streams in view order and pauses the small window after a swap', async () => {
        const second = await choose(2);
        const companion = second.playback();
        TestBed.tick();
        expect(component.openStreams()).toEqual([
            { slot: 1, playback, small: false, muted: false },
            { slot: 2, playback: companion, small: true, muted: true },
        ]);
        expect(await component.swap()).toBe(true);
        expect(
            component.openStreams().map((stream) => stream.playback)
        ).toEqual([companion, playback]);
        const pause = vi
            .spyOn(first.controller, 'togglePaused')
            .mockResolvedValue(undefined);
        component.pauseSmall();
        expect(pause).toHaveBeenCalledTimes(1);
    });

    it('keeps paired layout order and moves sound with the chosen window', async () => {
        const fourth = await choose(4);
        expect(await component.swap()).toBe(true);
        component.setLayout('side-by-side');
        expect(component.controlsSlot()).toBe(4);
        expect(component.audioController()).toBe(fourth.controller);
        expect(component.openStreams().map((stream) => stream.slot)).toEqual([
            1, 4,
        ]);
        expect(await component.selectSound(1)).toBe(true);
        expect(component.controlsSlot()).toBe(1);
        expect(component.audioSlot()).toBe(1);
        expect(component.flashSlot()).toBe(1);
        expect(component.audioController()).toBe(first.controller);
        component.setLayout('pip');
        expect(component.controlsSlot()).toBe(1);
        expect(component.openStreams()[0]?.slot).toBe(1);
        component.setLayout('grid');
        expect(component.controlsSlot()).toBe(1);
    });

    it('returns to the original player and floating default when a pair closes', async () => {
        await choose(2);
        component.setLayout('side-by-side');
        component.selectControls(2);
        await component.close(2);
        expect(component.layout()).toBe('single');
        expect(component.controlsSlot()).toBe(1);
        expect(first.controller.sessionId()).toBe('session-1');
        await choose(2);
        expect(component.layout()).toBe('pip');
    });

    it.each(['live', 'vod'] as const)(
        'keeps a %s companion confirmation with the profile that launched it',
        async (kind) => {
            activity.active.mockReturnValue(true);
            const choice =
                kind === 'vod'
                    ? {
                          ...vodSelection(42),
                          item: {
                              ...selection.item,
                              sourceType: 'xtream' as const,
                              contentType: 'movie' as const,
                              xtreamId: 42,
                          },
                      }
                    : {
                          ...selection,
                          playback: { ...playback, isLive: true },
                      };
            const second = await choose(2, choice);
            report(2, second, 10);
            setActivePersonalScope(
                'profile:11111111-1111-4111-8111-111111111111'
            );
            window.dispatchEvent(new Event('iptvnator-profile-switched'));
            report(2, second, 12);
            expect(recordPlayback).not.toHaveBeenCalled();

            const third = await choose(
                3,
                kind === 'vod'
                    ? {
                          ...vodSelection(43),
                          item: {
                              ...distinctSelection(3).item,
                              sourceType: 'xtream' as const,
                              contentType: 'movie' as const,
                              xtreamId: 43,
                          },
                      }
                    : {
                          ...distinctSelection(3),
                          playback: { ...playback, isLive: true },
                      }
            );
            report(3, third, 10);
            report(3, third, 12);
            expect(recordPlayback).toHaveBeenCalledTimes(1);
            expect(recordPlayback).toHaveBeenCalledWith(
                component.selectionAt(3)?.item
            );
        }
    );

    it('records independent local progress and history, flushing only the closed companion', async () => {
        const second = await choose(2, vodSelection(42, 20));
        const third = await choose(3, vodSelection(43));
        report(2, second, 12);
        expect(savePlaybackPosition).not.toHaveBeenCalled();
        report(2, second, 22);
        report(3, third, 12);
        report(2, second, 24);
        report(3, third, 14);
        report(2, second, 28);
        report(3, third, 17);
        expect(recordPlayback).toHaveBeenCalledTimes(2);
        expect(await component.selectSound(3)).toBe(true);
        savePlaybackPosition.mockClear();
        await component.close(2);
        expect(component.controlsSlot()).toBe(3);
        expect(savePlaybackPosition).toHaveBeenCalledTimes(1);
        expect(savePlaybackPosition).toHaveBeenLastCalledWith(
            'synthetic-playlist',
            expect.objectContaining({
                contentXtreamId: 42,
                positionSeconds: 28,
            })
        );
        report(3, third, 22, 'paused');
        expect(savePlaybackPosition).toHaveBeenLastCalledWith(
            'synthetic-playlist',
            expect.objectContaining({
                contentXtreamId: 43,
                positionSeconds: 22,
            })
        );
    });

    it('owns separate activity IDs and checkpoints, ignoring pre-resume and stale replacement events', async () => {
        activity.active.mockReturnValue(true);
        const second = await choose(2, vodSelection(42, 20));
        const owned = second.playback();
        const id = owned?.contentInfo?.activitySessionId;
        expect(id).toBeTruthy();
        expect(activity.begin).toHaveBeenCalledWith(
            owned?.contentInfo,
            20,
            owned?.title
        );
        report(2, second, 4);
        expect(activity.checkpoint).not.toHaveBeenCalled();
        component.setLayout('side-by-side');
        component.setLayout('grid');
        expect(activity.begin).toHaveBeenCalledTimes(1);
        const third = await choose(3, vodSelection(43));
        expect(third.playback()?.contentInfo?.activitySessionId).not.toBe(id);
        report(2, second, 22);
        report(2, second, 28);
        report(3, third, 44);
        const replacement = await choose(2, vodSelection(44), true);
        expect(activity.checkpoint).toHaveBeenLastCalledWith(
            expect.objectContaining({
                activitySessionId: id,
                positionSeconds: 28,
            })
        );
        activity.checkpoint.mockClear();
        report(2, second, 91, 'paused');
        expect(activity.checkpoint).not.toHaveBeenCalled();
        report(2, replacement, 12, 'paused');
        expect(activity.checkpoint).toHaveBeenLastCalledWith(
            expect.objectContaining({
                contentXtreamId: 44,
                positionSeconds: 12,
            })
        );
        expect(savePlaybackPosition).not.toHaveBeenCalled();
    });

    it('uses the canonical VOD position key to reject duplicates in picker and host', async () => {
        activity.active.mockReturnValue(true);
        await choose(4, vodSelection(42));
        const { result, data } = await dialogFor(2);
        const duplicate = {
            ...vodSelection(42),
            playback: {
                ...vodSelection(42).playback,
                title: 'Different title',
                streamUrl: 'https://media.example.test/alternate.webm',
            },
        };
        expect(data.findDuplicateSlot(duplicate.playback)).toBe(4);
        afterClosed.next(duplicate);
        expect(await result).toBeNull();
        expect(component.selectionAt(2)).toBeNull();
        expect(activity.begin).toHaveBeenCalledTimes(1);
    });

    it('matches live entries across URLs and collections while respecting playlist identity', async () => {
        const catalogIdentity = {
            playlistId: 'source-2',
            type: 'live' as const,
            id: 42,
        };
        const live = distinctSelection(2);
        await choose(2, {
            ...live,
            playback: { ...live.playback, isLive: true, catalogIdentity },
        });
        const { result, data } = await dialogFor(3);
        const favorite = {
            ...live.item,
            uid: 'synthetic-favorite',
            sourceType: 'stalker' as const,
            stalkerId: '42',
        };
        expect(data.findDuplicateSlot(pickerStreamIdentity(favorite))).toBe(2);
        expect(
            data.findDuplicateSlot(
                pickerStreamIdentity({ ...favorite, playlistId: 'other' })
            )
        ).toBeUndefined();
        afterClosed.next({
            item: favorite,
            playback: {
                ...live.playback,
                isLive: true,
                catalogIdentity,
                streamUrl: 'https://media.example.test/refreshed',
            },
        });
        expect(await result).toBeNull();
    });

    it('rejects a cached Xtream companion choice when the catalog commits during dialog close', async () => {
        const available = distinctSelection(2);
        const stale = {
            ...available,
            item: { ...available.item, sourceType: 'xtream' as const },
            catalogRevision: 0,
        };
        const { result } = await dialogFor(2);
        TestBed.inject(SourceActivityService).notifyLiveCatalogReplacement(
            stale.item.playlistId
        );
        afterClosed.next(stale);
        expect(await result).toBeNull();
        expect(component.selectionAt(2)).toBeNull();

        await choose(2, { ...stale, catalogRevision: 1 });
    });

    it('drops an Xtream replacement choice when the catalog commits during audio handoff', async () => {
        await choose(2);
        expect(await component.swap()).toBe(true);
        const retained = component.selectionAt(2);
        const muted = deferredAck();
        volume.mockClear().mockReturnValueOnce(muted.promise);
        const available = distinctSelection(3);
        const stale = {
            ...available,
            item: { ...available.item, sourceType: 'xtream' as const },
            catalogRevision: 0,
        };
        const { result } = await dialogFor(2, true);
        afterClosed.next(stale);
        await Promise.resolve();
        expect(volume.mock.calls).toEqual([['session-2', 0]]);
        TestBed.inject(SourceActivityService).notifyLiveCatalogReplacement(
            stale.item.playlistId
        );
        muted.confirm();

        expect(await result).toBeNull();
        expect(component.selectionAt(2)).toBe(retained);
    });

    it('returns sound and the large window to the primary before replacing a swapped companion', async () => {
        await choose(2);
        expect(await component.swap()).toBe(true);
        volume.mockClear();
        const replacement = {
            ...selection,
            playback: { ...playback, title: 'Synthetic replacement' },
        };
        await choose(2, replacement, true);
        expect(component.swapped()).toBe(false);
        expect(component.selectionAt(2)).toBe(replacement);
        expect(first.controller.sessionId()).toBe('session-1');
        expect(volume.mock.calls).toEqual([
            ['session-2', 0],
            ['session-1', 0.5],
        ]);
    });

    it('keeps the old companion playback if the replacement audio handoff fails', async () => {
        await choose(2);
        expect(await component.swap()).toBe(true);
        const retained = component.selectionAt(2);
        volume.mockRejectedValueOnce(new Error('helper closed'));
        const { result } = await dialogFor(2, true);
        afterClosed.next(selection);
        expect(await result).toBeNull();
        expect(component.swapped()).toBe(true);
        expect(component.selectionAt(2)).toBe(retained);
        expect(component.error()).toBe(true);
    });

    it('relocks one companion immediately and does not restart it after unlock', async () => {
        await choose(2);
        const third = await choose(3);
        blocked.set(['source-2']);
        expect(component.openStreams().map(({ slot }) => slot)).toEqual([1, 3]);
        TestBed.tick();
        expect(component.isWithheld(2)).toBe(true);
        blocked.set([]);
        await component.close(2);
        expect(component.selectionAt(2)).toBeNull();
        expect(component.active()).toBe(true);
        expect(third.controller.sessionId()).toBe('session-3');
    });

    it.each([true, false])(
        'rechecks an accepted companion against its refreshed category (locked: %s)',
        async (locked) => {
            const fixtureChoice = distinctSelection(2);
            const item: SecondStreamSelection['item'] = {
                ...fixtureChoice.item,
                sourceType: 'xtream',
                xtreamId: 42,
                categoryId: 50,
                xtreamCategoryRowId: 5,
            };
            const moved = { ...item, categoryId: 60, xtreamCategoryRowId: 6 };
            const companion = await choose(2, {
                item,
                playback: { ...fixtureChoice.playback, isLive: true },
            });
            const originalPlayback = component.selectionAt(2)?.playback;
            const { result } = await dialogFor(2, true);
            if (locked) lockedCategory.set(60);
            rebindLiveCategory.mockResolvedValue(moved);

            TestBed.inject(SourceActivityService).notifyLiveCatalogReplacement(
                item.playlistId
            );
            await new Promise((resolve) => setTimeout(resolve, 0));
            TestBed.tick();

            expect(rebindLiveCategory).toHaveBeenCalledWith(item);
            if (locked) {
                expect(await result).toBeNull();
                expect(dialogClose).toHaveBeenCalledTimes(1);
                expect(component.openStreams().map(({ slot }) => slot)).toEqual(
                    [1]
                );
                await component.close(2);
                expect(component.selectionAt(2)).toBeNull();
                return;
            }
            expect(component.selectionAt(2)?.item).toEqual(moved);
            expect(component.selectionAt(2)?.playback).toBe(originalPlayback);
            expect(companion.controller.sessionId()).toBe('session-2');
            expect(dialogClose).not.toHaveBeenCalled();
            const replacement = distinctSelection(3);
            afterClosed.next(replacement);
            expect(await result).toBe(2);
            expect(component.selectionAt(2)).toBe(replacement);
        }
    );

    it('waits for an exact mute acknowledgement before restoring primary sound on relock', async () => {
        await choose(2);
        await component.swap();
        volume.mockClear();
        const mute = deferredAck();
        volume.mockReturnValueOnce(mute.promise);
        blocked.set(['source-2']);
        expect(component.busy()).toBe(true);
        expect(component.audioController()).toBeUndefined();
        TestBed.tick();
        expect(component.active()).toBe(false);
        expect(volume.mock.calls).toEqual([['session-2', 0]]);
        mute.confirm();
        await component.close(2);
        expect(volume.mock.calls).toEqual([
            ['session-2', 0],
            ['session-1', 0.5],
        ]);
    });

    it('keeps the primary muted if a relocked companion cannot acknowledge a mute', async () => {
        await choose(2);
        await component.swap();
        volume
            .mockClear()
            .mockRejectedValueOnce(new Error('helper unavailable'));
        blocked.set(['source-2']);
        TestBed.tick();
        await component.close(2);
        expect(component.selectionAt(2)).toBeNull();
        expect(component.audioSlot()).toBe(1);
        expect(component.audibleVolume()).toBe(0);
        expect(component.error()).toBe(true);
        expect(volume.mock.calls).toEqual([['session-2', 0]]);
    });

    it('does not unmute a companion locked before the outgoing mute resolves', async () => {
        await choose(2);
        const mute = deferredAck();
        volume.mockReturnValueOnce(mute.promise);
        const pending = component.swap();
        blocked.set(['source-2']);
        TestBed.tick();
        mute.confirm();
        expect(await pending).toBe(false);
        await component.close(2);
        expect(component.audioSlot()).toBe(1);
        expect(volume.mock.calls).toEqual([
            ['session-1', 0],
            ['session-1', 0.5],
        ]);
    });

    it('silences the exact incoming session when it relocks during an in-flight unmute', async () => {
        await choose(2);
        const unmuteStarted = deferredAck();
        const unmute = deferredAck();
        volume.mockResolvedValueOnce(null).mockImplementationOnce(() => {
            unmuteStarted.confirm();
            return unmute.promise;
        });
        const pending = component.swap();
        await unmuteStarted.promise;
        blocked.set(['source-2']);
        TestBed.tick();
        expect(component.isWithheld(2)).toBe(true);
        const cleanup = deferredAck();
        const cleanupStarted = deferredAck();
        volume.mockImplementationOnce(() => {
            cleanupStarted.confirm();
            return cleanup.promise;
        });
        unmute.confirm();
        await cleanupStarted.promise;
        expect(volume.mock.calls).toEqual([
            ['session-1', 0],
            ['session-2', 0.5],
            ['session-2', 0],
        ]);
        cleanup.confirm();
        expect(await pending).toBe(false);
        await component.close(2);
        expect(volume.mock.lastCall).toEqual(['session-1', 0.5]);
    });

    it('serializes a 2-to-3 handoff and ignores another choice meanwhile', async () => {
        const second = await choose(2);
        expect(await component.swap()).toBe(true);
        const third = await choose(3);
        await choose(4);
        volume.mockClear();
        const muted = deferredAck();
        volume.mockReturnValueOnce(muted.promise);
        const pending = component.selectSound(3);
        expect(component.busy()).toBe(true);
        expect(component.audioController()).toBeUndefined();
        expect(component.audioSlot()).toBe(2);
        expect(await component.selectSound(4)).toBe(false);
        expect(volume.mock.calls).toEqual([['session-2', 0]]);
        muted.confirm();
        expect(await pending).toBe(true);
        expect(component.controlsSlot()).toBe(3);
        expect(component.audioController()).toBe(third.controller);
        expect(second.controller.sessionId()).toBe('session-2');
        expect(volume.mock.calls).toEqual([
            ['session-2', 0],
            ['session-3', 0.5],
        ]);
    });

    it('invalidates a handoff when its incoming session ID changes', async () => {
        const second = await choose(2);
        const muted = deferredAck();
        volume.mockReturnValueOnce(muted.promise);
        const pending = component.swap();
        second.controller.sessionId.set('replacement-session');
        muted.confirm();
        expect(await pending).toBe(false);
        expect(component.audioSlot()).toBe(1);
        expect(volume.mock.calls).toEqual([
            ['session-1', 0],
            ['session-1', 0.5],
        ]);
    });

    it('restores only the previous owner if an incoming unmute fails', async () => {
        await choose(2);
        volume
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(new Error('helper stopped'));
        expect(await component.swap()).toBe(false);
        expect(component.audioSlot()).toBe(1);
        expect(component.error()).toBe(true);
        expect(volume.mock.calls).toEqual([
            ['session-1', 0],
            ['session-2', 0.5],
            ['session-1', 0.5],
        ]);
    });

    it('keeps the active window when a tiled handoff fails', async () => {
        await choose(2);
        component.setLayout('side-by-side');
        expect(component.controlsSlot()).toBe(1);
        volume
            .mockResolvedValueOnce(null)
            .mockRejectedValueOnce(new Error('helper stopped'));
        expect(await component.selectSound(2)).toBe(false);
        expect(component.audioSlot()).toBe(1);
        expect(component.controlsSlot()).toBe(1);
        expect(component.flashSlot()).toBeNull();
    });

    it('moves the active window back to the heard primary when replacing the audible tile', async () => {
        await choose(2);
        component.setLayout('side-by-side');
        expect(await component.selectSound(2)).toBe(true);
        expect(component.controlsSlot()).toBe(2);
        await choose(2, distinctSelection(3), true);
        expect(component.audioSlot()).toBe(1);
        expect(component.controlsSlot()).toBe(1);
    });

    it('gives the controls to the new sound owner while another window closes', async () => {
        await choose(2);
        await choose(4);
        component.setLayout('grid');
        const muted = deferredAck();
        volume.mockReturnValueOnce(muted.promise);
        const moving = component.selectSound(2);
        const closing = component.close(4);
        muted.confirm();

        expect(await moving).toBe(true);
        await closing;
        expect(component.audioSlot()).toBe(2);
        expect(component.controlsSlot()).toBe(2);
    });

    it('serializes exit with handoff, leaving the same primary mounted', async () => {
        await choose(2);
        const muted = deferredAck();
        volume.mockReturnValueOnce(muted.promise);
        const pending = component.swap();
        const exiting = component.close();
        muted.confirm();
        expect(await pending).toBe(false);
        await exiting;
        expect(component.audioSlot()).toBe(1);
        expect(component.layout()).toBe('single');
        expect(first.controller.sessionId()).toBe('session-1');
        expect(volume.mock.calls).toEqual([
            ['session-1', 0],
            ['session-1', 0.5],
        ]);
    });

    it('restores the pre-handoff gain if the outgoing companion closes during mute', async () => {
        const second = await choose(2);
        expect(await component.swap()).toBe(true);
        await choose(3);
        second.controller.session.update(
            (session) => session && { ...session, volume: 0.5 }
        );
        volume.mockClear();
        const muted = deferredAck();
        volume.mockReturnValueOnce(muted.promise);
        const moving = component.selectSound(3);
        const closing = component.close(2);
        second.controller.session.update(
            (session) => session && { ...session, volume: 0 }
        );
        muted.confirm();

        expect(await moving).toBe(false);
        await closing;
        expect(volume.mock.calls).toEqual([
            ['session-2', 0],
            ['session-2', 0],
            ['session-1', 0.5],
        ]);
    });

    it('keeps an ended owner muted when sound moves to the primary', async () => {
        const second = await choose(2);
        expect(await component.swap()).toBe(true);
        second.controller.session.update(
            (session) => session && { ...session, status: 'ended', volume: 0 }
        );
        volume.mockClear();

        expect(await component.swap()).toBe(true);
        expect(volume.mock.calls).toEqual([
            ['session-2', 0],
            ['session-1', 0],
        ]);
    });

    it('retains a zero audible gain across handoff and owner retry', async () => {
        first.controller.session.update(
            (state) => state && { ...state, volume: 0 }
        );
        const second = await choose(2);
        expect(await component.swap()).toBe(true);
        expect(component.audibleVolume()).toBe(0);
        second.controller.session.set(null);
        TestBed.tick();
        expect(component.audibleVolume()).toBe(0);
        Object.defineProperty(second, 'retryEnabled', { value: signal(false) });
        const retry = vi.spyOn(second.controller, 'retry');
        second.retry();
        expect(retry).not.toHaveBeenCalled();
        expect(volume.mock.calls).toEqual([
            ['session-1', 0],
            ['session-2', 0],
        ]);
    });

    it('closes a failed audible companion without restarting the primary', async () => {
        await choose(2);
        await component.swap();
        volume.mockClear().mockRejectedValueOnce(new Error('helper closed'));
        await component.close();
        expect(component.active()).toBe(false);
        expect(component.audioSlot()).toBe(1);
        expect(first.controller.sessionId()).toBe('session-1');
        expect(volume).not.toHaveBeenCalledWith('session-1', expect.anything());
    });

    it('restores the latest acknowledged owner gain when closing it', async () => {
        const second = await choose(2);
        await component.swap();
        volume.mockClear();
        second.controller.session.update(
            (session) => session && { ...session, volume: 0.25 }
        );
        await component.close(2);
        expect(volume.mock.calls).toEqual([
            ['session-2', 0],
            ['session-1', 0.25],
        ]);
    });
});
