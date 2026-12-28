import {
    hasLunaBus,
    SUBTITLE_DELAY_STEP_MS,
    subtitleChoices,
    type MediaTracks,
    type SubtitleSetting,
} from '@iptvnator/tv/data-access';
import { TvDialog, TvIcon } from '@iptvnator/tv/ui';
import { useEffect, useLayoutEffect, useState } from 'preact/hooks';
import { PlayerTracks } from './player-tracks';
import type { TvModel } from './use-tv';

const settings: [SubtitleSetting, string][] = [
    ['size', 'Size'],
    ['color', 'Colour'],
    ['background', 'Background'],
    ['position', 'Position'],
];
type Tab = 'subtitles' | 'style' | 'audio';

function Choice({
    label,
    on,
    initial,
    choose,
}: {
    label: string;
    on: boolean;
    initial?: boolean;
    choose: () => void;
}) {
    return (
        <button
            class="track-choice"
            aria-pressed={on}
            data-dialog-initial={initial ? '' : undefined}
            onClick={choose}
        >
            <span class="track-check">
                {on ? <TvIcon name="check" /> : null}
            </span>
            {label}
        </button>
    );
}

function StyleChoices({ tracks }: { tracks: MediaTracks }) {
    const delay = tracks.delay / 1000;
    return (
        <>
            {settings.map(([key, label]) => (
                <div
                    class="track-setting"
                    key={key}
                    role="group"
                    aria-label={label}
                >
                    <h3>{label}</h3>
                    <div class="track-options" data-tv-horizontal>
                        {subtitleChoices[key].map((choice) => (
                            <button
                                key={choice.id}
                                aria-pressed={
                                    tracks.prefs.style[key] === choice.id
                                }
                                onClick={() =>
                                    tracks.setStyle({ [key]: choice.id })
                                }
                            >
                                {choice.label}
                            </button>
                        ))}
                    </div>
                </div>
            ))}
            <div class="track-setting" role="group" aria-label="Timing">
                <h3>
                    Timing ·{' '}
                    <span role="status">
                        {delay
                            ? `${Math.abs(delay).toFixed(2)} s ${delay > 0 ? 'later' : 'earlier'}`
                            : 'In sync'}
                    </span>
                </h3>
                <div class="track-options" data-tv-horizontal>
                    <button
                        onClick={() =>
                            tracks.setDelay(
                                tracks.delay - SUBTITLE_DELAY_STEP_MS
                            )
                        }
                    >
                        Earlier
                    </button>
                    <button
                        onClick={() =>
                            tracks.setDelay(
                                tracks.delay + SUBTITLE_DELAY_STEP_MS
                            )
                        }
                    >
                        Later
                    </button>
                    <button onClick={() => tracks.setDelay(0)}>Reset</button>
                </div>
            </div>
        </>
    );
}

/** Docked to the side, so the picture and its subtitles show every change. */
function TracksPanel({
    tracks,
    close,
}: {
    tracks: MediaTracks;
    close: () => void;
}) {
    const [tab, setTab] = useState<Tab>('subtitles');
    // The list can arrive after the panel opened with only Close to focus.
    useLayoutEffect(() => {
        if (document.activeElement?.closest('.tracks-panel .tv-dialog-header'))
            document
                .querySelector<HTMLElement>(
                    '.tracks-panel [data-dialog-initial]'
                )
                ?.focus();
    }, [tracks.subtitles.length]);
    const tabs: [Tab, string][] = [
        ['subtitles', 'Subtitles'],
        ['style', 'Style'],
        ...(tracks.audio.length > 1
            ? ([['audio', 'Audio']] as [Tab, string][])
            : []),
    ];
    return (
        <TvDialog
            title="Subtitles and audio"
            className="tracks-panel"
            close={close}
        >
            <div class="track-tabs" data-tv-horizontal>
                {tabs.map(([id, label]) => (
                    <button
                        key={id}
                        aria-pressed={tab === id}
                        onClick={() => setTab(id)}
                    >
                        {label}
                    </button>
                ))}
            </div>
            {tracks.refused ? (
                <p class="track-refused" role="alert">
                    The TV did not accept this change.
                </p>
            ) : null}
            <div class="track-list">
                {tab === 'style' ? (
                    <StyleChoices tracks={tracks} />
                ) : tab === 'audio' ? (
                    tracks.audio.map((track) => (
                        <Choice
                            key={track.index}
                            label={track.label}
                            on={tracks.audioTrack === track.index}
                            choose={() => tracks.selectAudio(track.index)}
                        />
                    ))
                ) : tracks.subtitles.length ? (
                    <>
                        <Choice
                            label="Off"
                            on={tracks.subtitle === undefined}
                            initial={tracks.subtitle === undefined}
                            choose={() => tracks.selectSubtitle()}
                        />
                        {tracks.subtitles.map((track) => (
                            <Choice
                                key={track.index}
                                label={track.label}
                                on={tracks.subtitle === track.index}
                                initial={tracks.subtitle === track.index}
                                choose={() =>
                                    tracks.selectSubtitle(track.index)
                                }
                            />
                        ))}
                    </>
                ) : (
                    <p class="muted">
                        {tracks.listed
                            ? 'The TV found no subtitles in this stream.'
                            : 'The TV has not listed the tracks of this stream.'}
                    </p>
                )}
            </div>
        </TvDialog>
    );
}

/** The Subtitles button and its panel on LG TVs, the native track lists elsewhere. */
export function TrackControls({
    tv,
    video,
    reveal,
    open,
    setOpen,
}: {
    tv: TvModel;
    video?: HTMLVideoElement | null;
    reveal: () => void;
    open: boolean;
    setOpen: (open: boolean) => void;
}) {
    const tracks = tv.player.current?.tracks;
    // Another title or leaving the player removes this button and its panel.
    useEffect(() => () => setOpen(false), []);
    if (!hasLunaBus())
        return (
            <PlayerTracks
                video={video}
                itemId={tv.playing?.id}
                reveal={reveal}
            />
        );
    if (!tracks) return null;
    const subtitle = tracks.subtitles.find(
        (track) => track.index === tracks.subtitle
    );
    return (
        <>
            <button data-focus="player-tracks" onClick={() => setOpen(true)}>
                Subtitles · {subtitle?.label ?? 'Off'}
            </button>
            {open ? (
                <TracksPanel tracks={tracks} close={() => setOpen(false)} />
            ) : null}
        </>
    );
}
