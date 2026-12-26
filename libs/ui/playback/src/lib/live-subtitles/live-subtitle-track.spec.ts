import type { WebVideoControlsOptions } from '../player-controls/web-video-controls.adapter';
import type {
    LiveSubtitleStatus,
    LiveSubtitleView,
} from './live-subtitle-session';
import {
    LIVE_SUBTITLE_TRACK_ID,
    LiveSubtitleTrack,
    type LiveSubtitlesPort,
} from './live-subtitle-track';

function setup(available = true) {
    const host = document.createElement('div');
    const video = document.createElement('video');
    host.appendChild(video);
    document.body.appendChild(host);

    const port = {
        isAvailable: available,
        stops: 0,
        emit: null as ((view: LiveSubtitleView) => void) | null,
        live: null as (() => boolean) | null,
        available() {
            return this.isAvailable;
        },
        trackLabel: () => 'Live translation',
        describe: (status: LiveSubtitleStatus) =>
            status.kind === 'running' ? null : `status: ${status.kind}`,
        starts: 0,
        kept: false,
        reload: null as (() => boolean) | null,
        start(
            _video: HTMLVideoElement,
            isLive: () => boolean,
            onView: (view: LiveSubtitleView) => void,
            reloadReadable?: () => boolean
        ) {
            this.starts += 1;
            this.emit = onView;
            this.live = isLive;
            this.reload = reloadReadable ?? null;
            return { stop: () => (this.stops += 1) };
        },
        keepAcrossReload() {
            this.kept = true;
        },
        takeKept() {
            const kept = this.kept;
            this.kept = false;
            return kept;
        },
    };
    const engine = {
        selected: [] as number[],
        tracks: [{ id: 0, label: 'German', selected: true }],
    };
    const options: WebVideoControlsOptions = {
        getSubtitleTracks: () => engine.tracks,
        setSubtitleTrack: (id) => void engine.selected.push(id),
        isLive: () => true,
    };
    const refresh = vi.fn();
    const track = new LiveSubtitleTrack(refresh);
    track.setPort(port satisfies LiveSubtitlesPort);
    const wrapped = track.bind(video, options);
    const overlay = () =>
        host.querySelector<HTMLElement>('[data-test-id="live-subtitles"]');
    return { track, wrapped, port, engine, refresh, overlay, host, video };
}

describe('LiveSubtitleTrack', () => {
    afterEach(() => {
        document.body.replaceChildren();
    });

    it('adds one entry to the subtitle list while the lab is on', () => {
        const { wrapped, port } = setup();
        expect(wrapped.getSubtitleTracks?.()).toEqual([
            { id: 0, label: 'German', selected: true },
            expect.objectContaining({
                id: LIVE_SUBTITLE_TRACK_ID,
                label: 'Live translation',
                selected: false,
            }),
        ]);
        port.isAvailable = false;
        expect(wrapped.getSubtitleTracks?.()).toHaveLength(1);
    });

    it('leaves the accessors alone without a port', () => {
        const video = document.createElement('video');
        const options: WebVideoControlsOptions = {};
        expect(
            new LiveSubtitleTrack(() => undefined).bind(video, options)
        ).toBe(options);
    });

    it('starts a session when picked and turns the engine subtitles off', () => {
        const { wrapped, port, engine, refresh, overlay } = setup();
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        expect(engine.selected).toEqual([-1]);
        expect(port.live?.()).toBe(true);
        expect(refresh).toHaveBeenCalled();
        expect(
            wrapped
                .getSubtitleTracks?.()
                .find((item) => item.id === LIVE_SUBTITLE_TRACK_ID)?.selected
        ).toBe(true);

        port.emit?.({ text: null, status: { kind: 'listening' } });
        expect(overlay()?.textContent).toBe('status: listening');
        port.emit?.({ text: 'A <b>line</b>', status: { kind: 'running' } });
        expect(overlay()?.textContent).toBe('A <b>line</b>');
        expect(overlay()?.querySelector('b')).toBeNull();
        port.emit?.({ text: null, status: { kind: 'running' } });
        expect(overlay()?.textContent).toBe('');
        // While the picture is held, the reason wins over a cue.
        port.emit?.({
            text: 'A line',
            status: { kind: 'holding', seconds: 5 },
        });
        expect(overlay()?.textContent).toBe('status: holding');
    });

    it('ends the session when another entry or "off" is picked', () => {
        const { wrapped, port, engine, overlay } = setup();
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        void wrapped.setSubtitleTrack?.(0);
        expect(port.stops).toBe(1);
        expect(engine.selected).toEqual([-1, -1, 0]);
        expect(overlay()).toBeNull();

        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        void wrapped.setSubtitleTrack?.(-1);
        expect(port.stops).toBe(2);
    });

    it('keeps the entry of a running session listed when the lab goes off', () => {
        const { wrapped, port } = setup();
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        port.isAvailable = false;
        expect(wrapped.getSubtitleTracks?.()).toHaveLength(2);
    });

    it('ends the session on release and on a new attachment', () => {
        const { track, wrapped, port, overlay, video } = setup();
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        track.release();
        track.release();
        expect(port.stops).toBe(1);
        expect(overlay()).toBeNull();

        const again = track.bind(video, {});
        void again.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        track.bind(video, {});
        expect(port.stops).toBe(2);
    });

    it('comes back by itself on the player that replaces one reloaded for it', () => {
        const { track, wrapped, port, video, overlay } = setup();
        const host = { reloads: 0, allow: true };
        track.setPort(port, {
            reloadReadable: () => {
                host.reloads += 1;
                return host.allow;
            },
        });
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        expect(port.reload?.()).toBe(true);
        expect(host.reloads).toBe(1);
        expect(port.kept).toBe(true);

        // The view mounts the media again: the same choice is still on.
        const reloaded = track.bind(video, {});
        expect(port.stops).toBe(1);
        expect(port.starts).toBe(2);
        expect(reloaded.getSubtitleTracks?.()[0].selected).toBe(true);
        expect(overlay()).not.toBeNull();

        // Only once: the next attachment starts without it.
        const next = track.bind(video, {});
        expect(port.starts).toBe(2);
        expect(next.getSubtitleTracks?.()[0].selected).toBe(false);
    });

    it('comes back once more to say so when the reloaded media did not play', () => {
        const { track, wrapped, port, video, overlay } = setup();
        let lost = false;
        track.setPort(port, {
            reloadReadable: () => true,
            takeReadableLost: () => {
                const was = lost;
                lost = false;
                return was;
            },
        });
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        expect(port.reload?.()).toBe(true);
        track.bind(video, {});
        expect(port.starts).toBe(2);

        // The view starts the media again as it was before the reload.
        lost = true;
        const plain = track.bind(video, {});
        expect(port.starts).toBe(3);
        expect(plain.getSubtitleTracks?.()[0].selected).toBe(true);
        expect(overlay()).not.toBeNull();

        const next = track.bind(video, {});
        expect(port.starts).toBe(3);
        expect(next.getSubtitleTracks?.()[0].selected).toBe(false);
    });

    it('does not wait for a reload the host refuses or that is not needed', () => {
        const { track, wrapped, port } = setup();
        void wrapped.setSubtitleTrack?.(LIVE_SUBTITLE_TRACK_ID);
        // No host at all: nothing can reload.
        expect(port.reload?.()).toBe(false);
        expect(port.kept).toBe(false);

        track.setPort(port, { reloadReadable: () => true });
        expect(port.reload?.()).toBe(true);
        // The sound came on this very player after all.
        port.emit?.({ text: null, status: { kind: 'listening', late: true } });
        expect(port.kept).toBe(false);
    });
});
