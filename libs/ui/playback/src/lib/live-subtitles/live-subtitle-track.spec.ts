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
        start(
            _video: HTMLVideoElement,
            isLive: () => boolean,
            onView: (view: LiveSubtitleView) => void
        ) {
            this.emit = onView;
            this.live = isLive;
            return { stop: () => (this.stops += 1) };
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
});
