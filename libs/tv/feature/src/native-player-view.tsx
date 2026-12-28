import { useLayoutEffect, useState } from 'preact/hooks';
import { PlayerLiveFormat } from './player-live-format';
import { restoreFocus } from '@iptvnator/tv/ui';
import type { RefObject } from 'preact';
import type { VodSequence } from './use-vod-sequence';
import { episodeCode, type Media, mediaTitle } from '@iptvnator/tv/util';
import type { TvModel } from './use-tv';
import type { useLiveOverlay } from './live-overlay';
import type { useSeriesDetails } from './use-series-details';
import { UpNextCard, useUpNext } from './up-next-card';
import type { usePlayerControls } from './player-controls';
import {
    isProgressSaveNoticeFocused,
    ProgressSaveNotice,
} from './progress-save-notice';
import { TrackControls } from './tracks-panel';

const time = (seconds: number) =>
    Number.isFinite(seconds)
        ? `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`
        : 'LIVE';
/** Says what the title alone does not: the episode, or that this is live. */
function PlayerEyebrow({ item }: { item?: Media }) {
    if (item?.season)
        return (
            <span class="eyebrow">
                SEASON {item.season} · EPISODE {item.episode}
            </span>
        );
    return item?.kind === 'live' ? (
        <span class="eyebrow player-live">LIVE</span>
    ) : null;
}
function PlayerError({ tv }: { tv: TvModel }) {
    return tv.error ? (
        <div role="alert" class="error">
            {tv.error}
            {tv.errorRetry ? (
                <button onClick={tv.errorRetry}>{tv.errorRetryLabel}</button>
            ) : null}
            <button onClick={() => tv.setError('')}>Dismiss</button>
        </div>
    ) : null;
}
/** Elapsed and total time flank the bar, so the row needs no caption. */
function PlayerSeek({
    element,
    seekTo,
}: {
    element?: HTMLVideoElement | null;
    seekTo: (seconds: number) => void;
}) {
    const duration = Number.isFinite(element?.duration)
        ? (element?.duration ?? 0)
        : 0;
    return (
        <label class="seek">
            <span class="filter-label">Playback position</span>
            <span class="seek-time">{time(element?.currentTime ?? 0)}</span>
            <input
                aria-label="Playback position"
                type="range"
                min="0"
                max={duration}
                value={element?.currentTime ?? 0}
                onInput={(e) => seekTo(Number(e.currentTarget.value))}
            />
            <span class="seek-time">{time(element?.duration ?? 0)}</span>
        </label>
    );
}
/** Once an episode ended, focus moves to the one that follows. */
function useNextEpisodeFocus(
    tv: TvModel,
    video: RefObject<HTMLVideoElement>,
    vod: VodSequence,
    blocked: boolean
) {
    const nextId =
        tv.fullscreen && !blocked && video.current?.ended
            ? vod.next?.id
            : undefined;
    useLayoutEffect(() => {
        if (!nextId || isProgressSaveNoticeFocused()) return;
        let owns = true;
        restoreFocus(
            'player-next',
            '',
            undefined,
            () => owns && !isProgressSaveNoticeFocused()
        );
        return () => {
            owns = false;
        };
    }, [nextId]);
}
export function NativePlayerView({
    tv,
    video,
    controls,
    overlay,
    seriesDetails,
    back,
    openPlaylist,
    vod,
    previousChannel,
}: {
    tv: TvModel;
    video: RefObject<HTMLVideoElement>;
    controls: ReturnType<typeof usePlayerControls>;
    overlay: ReturnType<typeof useLiveOverlay>;
    seriesDetails: ReturnType<typeof useSeriesDetails>;
    back: () => void;
    openPlaylist: () => void;
    vod: VodSequence;
    previousChannel: { play: () => void; pending: boolean };
}) {
    const current = tv.playing;
    const element = video.current;
    const [choosingTracks, setChoosingTracks] = useState(false);
    const hasProgressWarning = !!tv.progressSaveNotice.message;
    const upNext = useUpNext(
        tv,
        video,
        vod,
        !!overlay.panel || choosingTracks,
        controls.reveal,
        // Autoplay would close the panel; it goes on once the panel closes.
        seriesDetails.busy || choosingTracks
    );
    useNextEpisodeFocus(tv, video, vod, choosingTracks);
    const sourceName =
        tv.data.sources.find((source) => source.id === current?.sourceId)
            ?.name ?? 'Source unavailable';
    // Same action as the Play/Pause button: an ended title starts over.
    const togglePlayback = () =>
        element?.ended && current && current.kind !== 'live'
            ? tv.startOver(current)
            : tv.player.current?.toggle();
    // The visible controls layer sits over the video and receives bare picture clicks.
    const clickPicture = (event: MouseEvent) => {
        if (
            !tv.fullscreen ||
            overlay.panel ||
            !(event.target as Element | null)?.matches?.(
                'video, .player-controls'
            )
        )
            return;
        togglePlayback();
    };
    return (
        <div
            class={`native-player ${tv.fullscreen ? 'fullscreen' : 'preview'}`}
            hidden={!current}
            onClick={clickPicture}
        >
            <video ref={video} playsInline preload="metadata" />
            {tv.fullscreen && upNext.card ? (
                <UpNextCard
                    buttonRef={upNext.buttonRef}
                    card={upNext.card}
                    collapsed={upNext.collapsed}
                    play={upNext.play}
                />
            ) : null}
            {tv.fullscreen ? (
                <div
                    class={`player-controls ${controls.visible || tv.error || hasProgressWarning ? '' : 'dormant'} ${choosingTracks ? 'choosing-tracks' : ''}`}
                    data-controls-idle={
                        !controls.visible && !tv.error ? '' : undefined
                    }
                    hidden={!!overlay.panel}
                >
                    <PlayerTop
                        tv={tv}
                        current={current}
                        back={back}
                        overlay={overlay}
                        previousChannel={previousChannel}
                    />
                    <div class="player-bottom">
                        <PlayerEyebrow item={current} />
                        <h1>{current && mediaTitle(current)}</h1>
                        <p class="player-source-name">{sourceName}</p>
                        {current?.kind === 'episode' ? (
                            <p>{current.title}</p>
                        ) : null}
                        {element?.ended && current?.kind === 'episode' ? (
                            <p role="status">
                                Episode finished.{' '}
                                {vod.next
                                    ? vod.activating
                                        ? 'Playing the next episode…'
                                        : 'Choose Next episode to continue.'
                                    : vod.busy
                                      ? 'Finding the next episode…'
                                      : vod.failed
                                        ? 'Next episode is unavailable.'
                                        : 'No next episode was supplied.'}
                            </p>
                        ) : null}
                        {current?.kind === 'episode' && vod.failed ? (
                            <button onClick={vod.retry}>
                                Retry next episode
                            </button>
                        ) : null}
                        <div class="actions">
                            {vod.next ? (
                                <button
                                    class={element?.ended ? 'primary' : ''}
                                    data-focus="player-next"
                                    disabled={vod.activating}
                                    onClick={() => void vod.playNext()}
                                >
                                    Next episode · {episodeCode(vod.next)} →
                                </button>
                            ) : null}
                            <button
                                data-focus="player-toggle"
                                class="primary"
                                onFocus={controls.reveal}
                                onClick={togglePlayback}
                            >
                                {element?.ended && current?.kind !== 'live'
                                    ? 'Watch again ▶'
                                    : element?.paused
                                      ? 'Play ▶'
                                      : 'Pause Ⅱ'}
                            </button>
                            {current?.kind === 'episode' ? (
                                <button
                                    data-focus="player-series-details"
                                    disabled={seriesDetails.busy}
                                    onClick={() =>
                                        void seriesDetails.open(current)
                                    }
                                >
                                    {seriesDetails.busy
                                        ? 'Finding series…'
                                        : 'Series details →'}
                                </button>
                            ) : null}
                            {current?.kind !== 'live' ? (
                                <>
                                    <button
                                        onClick={() =>
                                            tv.player.current?.seek(-10)
                                        }
                                    >
                                        −10 sec
                                    </button>
                                    <button
                                        onClick={() =>
                                            tv.player.current?.seek(10)
                                        }
                                    >
                                        +10 sec
                                    </button>
                                </>
                            ) : null}
                            <TrackControls
                                key={current?.id}
                                tv={tv}
                                video={element}
                                reveal={controls.reveal}
                                open={choosingTracks}
                                setOpen={setChoosingTracks}
                            />
                            {current?.kind === 'live' ? (
                                <button
                                    data-focus="player-playlist"
                                    onClick={openPlaylist}
                                >
                                    Go to playlist
                                </button>
                            ) : null}
                            {current?.kind === 'live' ? (
                                <PlayerLiveFormat
                                    player={tv.player.current}
                                    itemId={current.id}
                                    reveal={controls.reveal}
                                />
                            ) : null}
                            <button
                                class="tv-toggle"
                                aria-pressed={
                                    !!current && tv.isFavorite(current)
                                }
                                onClick={() => current && tv.favorite(current)}
                            >
                                {current && tv.isFavorite(current)
                                    ? '♥ Saved'
                                    : '♡ Save'}
                            </button>
                        </div>
                        {current?.kind !== 'live' ? (
                            <PlayerSeek
                                element={element}
                                seekTo={(seconds) =>
                                    tv.player.current?.seekTo(seconds)
                                }
                            />
                        ) : null}
                        {tv.player.current?.restoringPosition ? (
                            <p role="status">Restoring saved position…</p>
                        ) : null}
                        <PlayerError tv={tv} />
                        <ProgressSaveNotice
                            notice={tv.progressSaveNotice}
                            focusFallback="player-toggle"
                        />
                    </div>
                </div>
            ) : null}
        </div>
    );
}

function PlayerTop({
    tv,
    current,
    back,
    overlay,
    previousChannel,
}: {
    tv: TvModel;
    current?: Media;
    back: () => void;
    overlay: ReturnType<typeof useLiveOverlay>;
    previousChannel: { play: () => void; pending: boolean };
}) {
    return (
        <div class="player-top">
            <button data-focus="player-back" onClick={back}>
                ← Back
            </button>
            {current?.kind === 'live' ? (
                <div class="actions">
                    {tv.previousChannel ? (
                        <button
                            data-focus="player-previous"
                            disabled={previousChannel.pending}
                            onClick={previousChannel.play}
                        >
                            Previous channel · {tv.previousChannel.title}
                        </button>
                    ) : null}
                    <button
                        data-focus="player-channels"
                        onClick={overlay.openChannels}
                    >
                        Channels
                    </button>
                    <button data-focus="player-grid" onClick={overlay.openGrid}>
                        TV Guide
                    </button>
                    <button
                        data-focus="player-guide"
                        onClick={overlay.openGuide}
                    >
                        Programme
                    </button>
                </div>
            ) : null}
        </div>
    );
}
