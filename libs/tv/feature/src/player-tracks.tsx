import { useEffect, useRef, useState } from 'preact/hooks';
import { TvDialog } from '@iptvnator/tv/ui';
import { PlayerButton } from './player-bar';
import {
    nativeTrackLists,
    nativeTrackOptions,
    type NativePlayer,
    type TrackOption,
} from '@iptvnator/tv/data-access';

export function PlayerTracks({
    player,
    itemId,
    reveal,
}: {
    player?: NativePlayer;
    itemId?: string;
    reveal: () => void;
}) {
    const video = player?.video;
    const [open, setOpen] = useState(false),
        [revision, refresh] = useState(0),
        [failed, setFailed] = useState(false);
    const latest = useRef({ video, itemId });
    latest.current = { video, itemId };
    const source = video?.currentSrc;
    useEffect(() => {
        setOpen(false);
        setFailed(false);
        if (!video || !itemId) return;
        let lists: EventTarget[] = [];
        const update = () => refresh((n) => n + 1);
        const events = ['addtrack', 'removetrack', 'change'];
        const clear = () =>
            lists.forEach((list) =>
                events.forEach((event) =>
                    list.removeEventListener(event, update)
                )
            );
        const bind = () => {
            clear();
            lists = nativeTrackLists(video);
            lists.forEach((list) =>
                events.forEach((event) => list.addEventListener(event, update))
            );
            update();
        };
        video.addEventListener('loadedmetadata', bind);
        video.addEventListener('emptied', bind);
        bind();
        return () => {
            clear();
            video.removeEventListener('loadedmetadata', bind);
            video.removeEventListener('emptied', bind);
        };
    }, [video, itemId, source]);
    const owns = () =>
        latest.current.video === video &&
        latest.current.itemId === itemId &&
        !!source &&
        video?.currentSrc === source &&
        video.readyState >= 1;
    const options =
        video && itemId && owns()
            ? nativeTrackOptions(video, owns)
            : { audio: [], subtitles: [] };
    // Changes may arrive asynchronously after metadata; the revision rerenders these options.
    void revision;
    if (!options.audio.length && !options.subtitles.length) return null;
    const close = () => {
        setOpen(false);
        reveal();
    };
    const list = (title: string, tracks: TrackOption[]) =>
        tracks.length ? (
            <section class="track-options" aria-label={title}>
                <h3>{title}</h3>
                {tracks.map((track, index) => (
                    <button
                        key={index}
                        aria-pressed={track.selected}
                        onClick={() => {
                            const chosen = track.choose();
                            if (chosen && tracks === options.audio)
                                player?.rememberAudioChoice();
                            setFailed(!chosen);
                            refresh((n) => n + 1);
                            reveal();
                        }}
                    >
                        <span>{track.label}</span>
                    </button>
                ))}
            </section>
        ) : null;
    return (
        <>
            <PlayerButton
                icon="audio"
                label={
                    options.audio.length && options.subtitles.length
                        ? 'Audio & subtitles'
                        : options.audio.length
                          ? 'Audio'
                          : 'Subtitles'
                }
                data-focus="player-tracks"
                onFocus={reveal}
                onClick={() => {
                    setFailed(false);
                    setOpen(true);
                    reveal();
                }}
            />
            {open ? (
                <TvDialog
                    title="Audio & subtitles"
                    close={close}
                    className="tv-card-menu"
                >
                    <div class="tv-picker-options">
                        {list('Audio', options.audio)}
                        {list('Subtitles', options.subtitles)}
                    </div>
                    {failed ? (
                        <p role="alert">Track unavailable. Choose another.</p>
                    ) : null}
                </TvDialog>
            ) : null}
        </>
    );
}
