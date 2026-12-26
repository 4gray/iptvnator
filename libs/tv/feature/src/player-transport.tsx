import { PlayerButton, PlayerEpisodes, PlayerSeek } from './player-bar';
import { useAudioTracks } from './use-audio-tracks';
import { SubtitleButton } from './player-subtitles';
import type { TvModel } from './use-tv';
import type { VodSequence } from './use-vod-sequence';

function PlayToggle({
    paused,
    ended,
    reveal,
    toggle,
}: {
    paused: boolean;
    ended: boolean;
    reveal: () => void;
    toggle: () => void;
}) {
    const icon = ended ? 'replay' : paused ? 'play' : 'pause';
    return (
        <PlayerButton
            icon={icon}
            label={
                { replay: 'Watch again', play: 'Play', pause: 'Pause' }[icon]
            }
            solid={!ended}
            class="player-main primary"
            data-focus="player-toggle"
            onFocus={reveal}
            onClick={toggle}
        />
    );
}

/** The seek bar and the button row below it. */
export function PlayerTransport({
    tv,
    element,
    vod,
    reveal,
    toggle,
    openPlaylist,
}: {
    tv: TvModel;
    element: HTMLVideoElement | null;
    vod: VodSequence;
    reveal: () => void;
    toggle: () => void;
    openPlaylist: () => void;
}) {
    const current = tv.playing;
    const live = current?.kind === 'live';
    const audio = useAudioTracks(element);
    const saved = !!current && tv.isFavorite(current);
    const seek = (delta: number) => tv.player.current?.seek(delta);
    return (
        <>
            {!live ? (
                <PlayerSeek
                    key={current?.id}
                    toggle={toggle}
                    position={element?.currentTime ?? 0}
                    duration={element?.duration ?? 0}
                    seekTo={(seconds) => tv.player.current?.seekTo(seconds)}
                />
            ) : null}
            <div class="player-bar">
                <div class="player-bar-side">
                    {audio.count > 1 ? (
                        <PlayerButton
                            icon="audio"
                            label={['Audio', audio.name]
                                .filter(Boolean)
                                .join(' · ')}
                            badge={audio.code}
                            data-focus="player-audio"
                            onFocus={reveal}
                            onClick={audio.next}
                        />
                    ) : null}
                    <SubtitleButton element={element} reveal={reveal} />
                    <PlayerButton
                        icon="heart"
                        label={saved ? 'Saved' : 'Save'}
                        solid={saved}
                        class="tv-toggle"
                        aria-pressed={saved}
                        onClick={() => current && tv.favorite(current)}
                    />
                    {live ? (
                        <PlayerButton
                            icon="list"
                            label="Go to playlist"
                            data-focus="player-playlist"
                            onClick={openPlaylist}
                        />
                    ) : null}
                </div>
                {!live ? (
                    <PlayerButton
                        icon="back"
                        label="Back 10 seconds"
                        badge="10"
                        onClick={() => seek(-10)}
                    />
                ) : null}
                <PlayToggle
                    paused={!!element?.paused}
                    ended={!live && !!element?.ended}
                    reveal={reveal}
                    toggle={toggle}
                />
                {!live ? (
                    <PlayerButton
                        icon="forward"
                        label="Forward 10 seconds"
                        badge="10"
                        onClick={() => seek(10)}
                    />
                ) : null}
                <div class="player-bar-side end">
                    <PlayerEpisodes
                        previous={vod.previous}
                        next={vod.next}
                        busy={vod.activating}
                        ended={!!element?.ended}
                        play={(direction) =>
                            void (direction === 'next'
                                ? vod.playNext()
                                : vod.playPrevious())
                        }
                    />
                </div>
            </div>
        </>
    );
}
