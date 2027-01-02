import { useEffect, useRef, useState } from 'preact/hooks';
import { restoreFocus, TvDialog } from '@iptvnator/tv/ui';
import { PlayerButton } from './player-bar';
import { SubtitleStylePanel } from './subtitle-style-panel';
import {
    mediaTrackOptions,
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
    const [open, setOpen] = useState<boolean | 'style'>(false),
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
    // LG lists the tracks inside a file through its own media service.
    const fromTv =
        player && itemId ? mediaTrackOptions(player.tracks) : undefined;
    const options =
        fromTv ??
        (video && itemId && owns()
            ? nativeTrackOptions(video, owns)
            : { audio: [], subtitles: [] });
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
                label={tracksLabel(options)}
                data-focus="player-tracks"
                onFocus={reveal}
                onClick={() => {
                    setFailed(false);
                    setOpen(true);
                    reveal();
                }}
            />
            {open === 'style' && player ? (
                <SubtitleStylePanel
                    tracks={player.tracks}
                    close={() => {
                        close();
                        // The row that opened it left with the track dialog.
                        restoreFocus('player-tracks');
                    }}
                />
            ) : open ? (
                <TvDialog
                    title="Audio & subtitles"
                    close={close}
                    className="tv-card-menu"
                >
                    <div class="tv-picker-options">
                        {list('Audio', options.audio)}
                        {list('Subtitles', options.subtitles)}
                    </div>
                    {fromTv?.subtitles.length ? (
                        <StyleRow open={() => setOpen('style')} />
                    ) : null}
                    {failed || player?.tracks.refused ? (
                        <p role="alert">Track unavailable. Choose another.</p>
                    ) : null}
                </TvDialog>
            ) : null}
        </>
    );
}

type Options = { audio: TrackOption[]; subtitles: TrackOption[] };
const tracksLabel = ({ audio, subtitles }: Options) =>
    audio.length && subtitles.length
        ? 'Audio & subtitles'
        : audio.length
          ? 'Audio'
          : 'Subtitles';
/** Only LG draws subtitles in a style the app can set. */
function StyleRow({ open }: { open: () => void }) {
    return (
        <div class="tv-picker-options">
            <button data-focus="player-subtitle-style" onClick={open}>
                <span>Subtitle style and timing</span>
            </button>
        </div>
    );
}
