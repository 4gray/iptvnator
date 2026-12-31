import type { ComponentChildren } from 'preact';
import { episodeCode, mediaKeyAction, type Media } from '@iptvnator/tv/util';
import { useSeekScrub } from './use-seek-scrub';

const paths = {
    play: 'M7 4.5v15l12-7.5z',
    pause: 'M7 5h3.5v14H7z M13.5 5H17v14h-3.5z',
    replay: 'M5 12a7 7 0 1 0 2.2-5.1 M4.5 4v4h4',
    back: 'M12 5.5a7 7 0 1 1-6.7 5 M12 2.5 8.5 5.5 12 8.5',
    forward: 'M12 5.5a7 7 0 1 0 6.7 5 M12 2.5l3.5 3-3.5 3',
    audio: 'M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z M15 9a4 4 0 0 1 0 6 M17.5 6.5a7.5 7.5 0 0 1 0 11',
    heart: 'M12 19.5 5 12.6a4.3 4.3 0 0 1 6.1-6.1l.9.9.9-.9A4.3 4.3 0 0 1 19 12.6z',
    info: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17z M12 11v5.5 M12 7.4v.2',
    list: 'M4 6.5h16 M4 12h16 M4 17.5h10',
    format: 'M4 7.5h9 M17 7.5h3 M4 16.5h3 M11 16.5h9 M15 5v5 M9 14v5',
};
export type PlayerIcon = keyof typeof paths;

/** Icon button whose name shows as a tooltip while it has focus or hover. */
export function PlayerButton({
    icon,
    label,
    solid,
    badge,
    children,
    ...button
}: {
    icon: PlayerIcon;
    label: string;
    solid?: boolean;
    badge?: string;
    children?: ComponentChildren;
    class?: string;
    disabled?: boolean;
    onClick: () => void;
    onFocus?: () => void;
    'data-focus'?: string;
    'aria-pressed'?: boolean;
}) {
    return (
        <button
            {...button}
            class={`player-icon ${button.class ?? ''}`}
            aria-label={label}
            data-tip={label}
        >
            <svg
                viewBox="0 0 24 24"
                fill={solid ? 'currentColor' : 'none'}
                stroke="currentColor"
                stroke-width="1.8"
                stroke-linecap="round"
                stroke-linejoin="round"
                aria-hidden="true"
            >
                <path d={paths[icon]} />
            </svg>
            {badge ? <small>{badge}</small> : null}
            {children}
        </button>
    );
}

function playerTime(seconds: number) {
    if (!Number.isFinite(seconds)) return '0:00';
    const total = Math.max(0, Math.floor(seconds));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const rest = String(total % 60).padStart(2, '0');
    return hours
        ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}`
        : `${minutes}:${rest}`;
}

const arrow = (event: KeyboardEvent, name: string, code: number) =>
    event.key === name || event.keyCode === code;

/** Up and Down always pass through the seek bar, whatever sits closest. */
export function playerVerticalFocus(event: KeyboardEvent) {
    const up = arrow(event, 'ArrowUp', 38);
    if (!up && !arrow(event, 'ArrowDown', 40)) return;
    const root = event.currentTarget as HTMLElement;
    const from = event.target as HTMLElement;
    const slider = root.querySelector<HTMLElement>('.seek input');
    if (!slider || (!up && from !== slider && !from.closest('.player-top')))
        return;
    if (up && !from.closest('.player-bar')) return;
    // The lower episode button leads to the upper one first.
    if (up && from.matches('.player-episodes button + button')) return;
    // The Up next card sits right above the episode buttons.
    const card =
        from.closest('.player-episodes') &&
        document.querySelector<HTMLElement>('[data-focus="player-up-next"]');
    const target =
        from === slider
            ? root.querySelector<HTMLElement>('[data-focus="player-toggle"]')
            : card || slider;
    event.preventDefault();
    event.stopPropagation();
    target?.focus();
}

export function PlayerSeek({
    position,
    pending,
    duration,
    seekTo,
    toggle,
}: {
    position: number;
    /** Target of a seek the TV has not finished; the next preview starts there. */
    pending?: number;
    duration: number;
    seekTo: (seconds: number) => void;
    toggle: () => void;
}) {
    const max = Number.isFinite(duration) ? duration : 0;
    const scrub = useSeekScrub(pending ?? position, max, seekTo);
    const shown = scrub.preview ?? position;
    const share = max ? Math.min(100, (shown / max) * 100) : 0;
    const keydown = (event: KeyboardEvent) => {
        // While a preview is pending, Rewind and Fast Forward adjust it too.
        const media =
            scrub.preview === undefined
                ? undefined
                : mediaKeyAction(event.keyCode);
        const left = arrow(event, 'ArrowLeft', 37) || media === 'rewind';
        const right = arrow(event, 'ArrowRight', 39) || media === 'forward';
        const enter = arrow(event, 'Enter', 13);
        if (!left && !enter && !right) return;
        event.preventDefault();
        event.stopPropagation();
        if (!enter) scrub.move(left ? -1 : 1);
        else if (!event.repeat && !scrub.commit()) toggle();
    };
    return (
        <div class="seek">
            <span class="filter-label">Playback position</span>
            <span class="seek-time">{playerTime(position)}</span>
            <div class="seek-track">
                {scrub.preview !== undefined ? (
                    <output style={{ left: `${share}%` }}>
                        {playerTime(shown)}
                    </output>
                ) : null}
                <input
                    data-focus="player-seek"
                    aria-label="Playback position"
                    aria-valuetext={playerTime(shown)}
                    type="range"
                    min="0"
                    max={max}
                    value={shown}
                    style={{
                        backgroundImage: `linear-gradient(to right, var(--tv-accent) ${share}%, rgba(var(--tv-focus-rgb), 0.28) ${share}%)`,
                    }}
                    onKeyDown={keydown}
                    // Other controls seek from the position shown here.
                    onBlur={() => scrub.commit()}
                    onInput={(e) => {
                        const seconds = Number(e.currentTarget.value);
                        scrub.cancel();
                        seekTo(seconds);
                    }}
                />
            </div>
            <span class="seek-time">{playerTime(max)}</span>
        </div>
    );
}

export function PlayerEpisodes({
    previous,
    next,
    busy,
    ended,
    play,
}: {
    previous?: Media;
    next?: Media;
    busy: boolean;
    ended: boolean;
    play: (direction: 'previous' | 'next') => void;
}) {
    if (!previous && !next) return null;
    return (
        <div class="player-episodes">
            {previous ? (
                <button
                    data-focus="player-previous-episode"
                    disabled={busy}
                    onClick={() => play('previous')}
                >
                    <span>Previous episode</span>
                    <small>{episodeCode(previous)}</small>
                </button>
            ) : null}
            {next ? (
                <button
                    class={ended ? 'primary' : ''}
                    data-focus="player-next"
                    disabled={busy}
                    onClick={() => play('next')}
                >
                    <span>Next episode</span>
                    <small>{episodeCode(next)}</small>
                </button>
            ) : null}
        </div>
    );
}
