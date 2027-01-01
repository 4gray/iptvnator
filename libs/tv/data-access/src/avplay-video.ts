/**
 * Plays files on Samsung TVs through AVPlay behind the app's own <video>.
 * HTML video on Tizen never exposes the subtitles inside a file; AVPlay hands
 * them over as text. The element keeps its interface, so the player code does
 * not know the difference. Live channels, HLS and files AVPlay cannot open
 * stay with the native element.
 */
import {
    AvplaySession,
    subtitleEvent,
    type AvPlay,
    fileSubtitles as subtitles,
} from './avplay-session';
import { restoreSubtitleLanguage } from './avplay-subtitle-options';

const playsFile = (url: string) => {
    try {
        return /\.(mkv|mp4)$/i.test(new URL(url).pathname);
    } catch {
        return false;
    }
};
const sessions = new WeakMap<HTMLVideoElement, AvplaySession>();
const liveNext = new WeakSet<HTMLVideoElement>();
/**
 * Call before setting the source. A live channel may end in .mp4 too, and
 * live playback stays with HTML video.
 */
export function avplayForLive(video: HTMLVideoElement, live: boolean) {
    if (live) liveNext.add(video);
    else liveNext.delete(video);
}
/** Call between setting the source and playing. */
export function startAvplayAt(video: HTMLVideoElement, seconds: number) {
    const session = sessions.get(video);
    if (session) session.startAt = seconds;
}

const samsungPlayer = () =>
    (window as unknown as { webapis?: { avplay?: AvPlay } }).webapis?.avplay;

const SETTING_KEY = 'iptvnator-tv-samsung-file-player';
/** Kept on this TV only: it describes the device, not the viewer. Off by default. */
export const samsungFilePlayer = {
    available: () => !!samsungPlayer(),
    enabled() {
        try {
            return window.localStorage.getItem(SETTING_KEY) === 'on';
        } catch {
            return false;
        }
    },
    set(on: boolean) {
        try {
            window.localStorage.setItem(SETTING_KEY, on ? 'on' : 'off');
        } catch {
            // Without storage the files keep playing in HTML video.
        }
    },
};

/** Returns a cleanup; does nothing on TVs without AVPlay. */
export function installAvplay(
    video: HTMLVideoElement,
    avplay = samsungPlayer()
) {
    if (!avplay) return () => undefined;
    const view = document.createElement('object');
    view.type = 'application/avplayer';
    view.className = 'avplay-view';
    view.hidden = true;
    video.parentElement?.insertBefore(view, video);
    let session: AvplaySession | undefined;
    const media = HTMLMediaElement.prototype;
    const native = (name: string) => {
        const property = Object.getOwnPropertyDescriptor(media, name);
        return property?.get?.call(video);
    };
    const setNative = (name: string, value: unknown) =>
        Object.getOwnPropertyDescriptor(media, name)?.set?.call(video, value);
    const emit = (name: string, detail?: string) =>
        video.dispatchEvent(new CustomEvent(name, { detail }));
    const show = (on: boolean) => {
        view.hidden = !on;
        video.classList.toggle('avplay-active', on);
    };
    const release = () => {
        if (!session) return;
        session.close();
        session = undefined;
        subtitles.delete(video);
        sessions.delete(video);
        show(false);
        emit(subtitleEvent, '');
        emit('emptied');
    };
    const openSession = (url: string) => {
        show(true);
        const created = new AvplaySession(url, avplay, view, emit, () => {
            if (session !== created) return;
            const wanted = created.takeStart();
            release();
            setNative('src', url);
            media.load.call(video);
            if (wanted) media.play.call(video).then(wanted.done, wanted.failed);
        });
        session = created;
        subtitles.set(video, created.subtitles);
        sessions.set(video, created);
    };
    const own = {
        src: {
            get: () => session?.url ?? native('src'),
            set: (url: string) => {
                release();
                if (
                    playsFile(url) &&
                    !liveNext.has(video) &&
                    samsungFilePlayer.enabled()
                )
                    openSession(url);
                else setNative('src', url);
            },
        },
        currentTime: {
            get: () => session?.currentTime ?? native('currentTime'),
            set: (seconds: number) => {
                if (session) session.currentTime = seconds;
                else setNative('currentTime', seconds);
            },
        },
        currentSrc: { get: () => session?.url ?? native('currentSrc') },
        readyState: {
            get: () =>
                session ? (session.ready ? 4 : 0) : native('readyState'),
        },
        error: { get: () => (session ? session.error : native('error')) },
        seekable: {
            get: () =>
                session
                    ? {
                          length: session.ready ? 1 : 0,
                          start: () => 0,
                          end: () => session?.duration ?? 0,
                      }
                    : native('seekable'),
        },
        play: { value: () => session?.play() ?? media.play.call(video) },
        pause: {
            value: () => (session ? session.pause() : media.pause.call(video)),
        },
        load: {
            value: () => (session ? session.open() : media.load.call(video)),
        },
        removeAttribute: {
            value: (name: string) => {
                if (name === 'src') release();
                Element.prototype.removeAttribute.call(video, name);
            },
        },
        getAttribute: {
            value: (name: string) =>
                name === 'src' && session
                    ? session.url
                    : Element.prototype.getAttribute.call(video, name),
        },
    } as Record<string, PropertyDescriptor>;
    for (const name of [
        'paused',
        'ended',
        'seeking',
        'duration',
        'audioTracks',
    ] as const)
        own[name] = { get: () => (session ? session[name] : native(name)) };
    for (const name of Object.keys(own))
        Object.defineProperty(video, name, {
            ...own[name],
            configurable: true,
        });
    const visibility = () => session?.background(document.hidden);
    // Entering or leaving full screen moves the picture.
    const moved = new MutationObserver(() => session?.fitView());
    if (video.parentElement)
        moved.observe(video.parentElement, {
            attributes: true,
            attributeFilter: ['class', 'style'],
        });
    // Registered before the controls listen, so they read the restored choice.
    const restoreLanguage = () => restoreSubtitleLanguage(video);
    video.addEventListener('loadedmetadata', restoreLanguage);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pagehide', release);
    return () => {
        release();
        video.removeEventListener('loadedmetadata', restoreLanguage);
        moved.disconnect();
        document.removeEventListener('visibilitychange', visibility);
        window.removeEventListener('pagehide', release);
        for (const name of Object.keys(own))
            delete (video as unknown as Record<string, unknown>)[name];
        view.remove();
    };
}
