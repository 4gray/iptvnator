import { useEffect, useState } from 'preact/hooks';
import { TvDialog } from '@iptvnator/tv/ui';
import { PlayerButton } from './player-bar';
import type { NativePlayer } from '@iptvnator/tv/data-access';
const label = (format: 'm3u8' | 'ts') =>
    format === 'm3u8' ? 'HLS' : 'MPEG-TS';
export function PlayerLiveFormat({
    player,
    itemId,
    reveal,
}: {
    player?: NativePlayer;
    itemId?: string;
    reveal: () => void;
}) {
    const [open, setOpen] = useState(false);
    useEffect(() => setOpen(false), [player, itemId]);
    const choices = player?.liveFormats ?? [];
    if (choices.length < 2) return null;
    const selected = choices.find((item) => item.selected);
    const close = () => {
        setOpen(false);
        reveal();
    };
    return (
        <>
            <PlayerButton
                icon="format"
                label="Stream format"
                badge={
                    selected
                        ? selected.format === 'ts'
                            ? 'TS'
                            : 'HLS'
                        : undefined
                }
                data-focus="player-live-format"
                onFocus={reveal}
                onClick={() => {
                    setOpen(true);
                    reveal();
                }}
            />
            {open ? (
                <TvDialog
                    title="Stream format"
                    close={close}
                    className="tv-card-menu"
                >
                    <div class="tv-picker-options">
                        {choices.map((item) => (
                            <button
                                key={item.format}
                                aria-pressed={item.selected}
                                onClick={() => {
                                    player?.switchLiveFormat(item.format);
                                    close();
                                }}
                            >
                                {label(item.format)}
                            </button>
                        ))}
                    </div>
                </TvDialog>
            ) : null}
        </>
    );
}
