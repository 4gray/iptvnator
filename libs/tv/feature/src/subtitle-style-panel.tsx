import {
    SUBTITLE_DELAY_STEP_MS,
    subtitleChoices,
    type MediaTracks,
    type SubtitleSetting,
} from '@iptvnator/tv/data-access';
import { TvDialog } from '@iptvnator/tv/ui';

const settings: [SubtitleSetting, string][] = [
    ['size', 'Size'],
    ['color', 'Colour'],
    ['background', 'Background'],
    ['position', 'Position'],
];

function Timing({ tracks }: { tracks: MediaTracks }) {
    const delay = tracks.delay / 1000;
    const shift = (steps: number) =>
        tracks.setDelay(
            steps ? tracks.delay + steps * SUBTITLE_DELAY_STEP_MS : 0
        );
    return (
        <div class="style-setting" role="group" aria-label="Timing">
            <h3>
                Timing ·{' '}
                <span role="status">
                    {delay
                        ? `${Math.abs(delay).toFixed(2)} s ${delay > 0 ? 'later' : 'earlier'}`
                        : 'In sync'}
                </span>
            </h3>
            <div class="style-options" data-tv-horizontal>
                <button onClick={() => shift(-1)}>Earlier</button>
                <button onClick={() => shift(1)}>Later</button>
                <button onClick={() => shift(0)}>Reset</button>
            </div>
        </div>
    );
}

/**
 * LG TVs draw the subtitles themselves and accept these choices. Docked to the
 * side, so the picture and its subtitles show every change.
 */
export function SubtitleStylePanel({
    tracks,
    close,
}: {
    tracks: MediaTracks;
    close: () => void;
}) {
    return (
        <TvDialog
            title="Subtitle style"
            className="style-panel"
            clear
            close={close}
        >
            {tracks.refused ? (
                <p class="style-refused" role="alert">
                    The TV did not accept this change.
                </p>
            ) : null}
            <div class="style-list">
                {settings.map(([key, label], row) => (
                    <div
                        class="style-setting"
                        key={key}
                        role="group"
                        aria-label={label}
                    >
                        <h3>{label}</h3>
                        <div class="style-options" data-tv-horizontal>
                            {subtitleChoices[key].map((choice) => {
                                const on =
                                    tracks.prefs.style[key] === choice.id;
                                return (
                                    <button
                                        key={choice.id}
                                        aria-pressed={on}
                                        data-dialog-initial={
                                            on && !row ? '' : undefined
                                        }
                                        onClick={() =>
                                            tracks.setStyle({
                                                [key]: choice.id,
                                            })
                                        }
                                    >
                                        {choice.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                ))}
                <Timing tracks={tracks} />
            </div>
        </TvDialog>
    );
}
