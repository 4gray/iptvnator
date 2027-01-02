import { PlayerButton, PlayerEpisodes, PlayerSeek } from './player-bar';
import { PlayerLiveFormat } from './player-live-format';
import { PlayerTracks } from './player-tracks';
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
    const saved = !!current && tv.isFavorite(current);
    const seek = (delta: number) => tv.player.current?.seek(delta);
    return (
        <>
            {!live ? (
                <PlayerSeek
                    key={current?.id}
                    toggle={toggle}
                    position={element?.currentTime ?? 0}
                    pending={tv.player.current?.pendingSeekTarget}
                    duration={element?.duration ?? 0}
                    seekTo={(seconds) => tv.player.current?.seekTo(seconds)}
                />
            ) : null}
            <div class="player-bar">
                <div class="player-bar-side">
                    <PlayerTracks
                        player={tv.player.current}
                        itemId={current?.id}
                        reveal={reveal}
                    />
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
                    {live ? (
                        <PlayerLiveFormat
                            player={tv.player.current}
                            itemId={current.id}
                            reveal={reveal}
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
