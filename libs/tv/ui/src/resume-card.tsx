import { tvDisplayTitle } from './display-title';
import { ArtworkImage } from './artwork-image';
import { Progress, mediaTitle, progressLabel } from '@iptvnator/tv/util';
import { TvIcon } from './icon';
import { asName } from './language';

export function ResumeCard({
    progress,
    poster,
    open,
    sourceName,
    date,
    focusKey,
    next = false,
    statusLabel,
    onArtworkFailure,
}: {
    progress: Progress;
    poster?: string;
    sourceName?: string;
    open: () => void;
    date?: number;
    focusKey?: string;
    next?: boolean;
    statusLabel?: string;
    onArtworkFailure?: (src: string) => void;
}) {
    const { item, seconds, duration } = progress;
    const title = tvDisplayTitle(mediaTitle(item));
    const knownDuration = Number.isFinite(duration) && duration > 0;
    return (
        <article class="resume-entry" aria-label={title}>
            <button
                class="resume-card"
                data-focus={focusKey ?? item.id}
                aria-haspopup="dialog"
                onClick={open}
            >
                <span class="poster-art">
                    <span class="resume-fallback" aria-hidden="true">
                        <TvIcon
                            name={
                                item.kind === 'live'
                                    ? 'live'
                                    : item.kind === 'episode'
                                      ? 'series'
                                      : 'movies'
                            }
                        />
                    </span>
                    {poster ? (
                        <ArtworkImage
                            key={poster}
                            src={poster}
                            onFailure={onArtworkFailure}
                        />
                    ) : null}
                    <span class="resume-options" aria-hidden="true">
                        <TvIcon name="more" />
                    </span>
                    {item.kind !== 'live' && knownDuration ? (
                        <progress
                            class="resume-progress"
                            aria-label={`${title}: viewing progress`}
                            max={duration}
                            value={
                                !progress.reset && Number.isFinite(seconds)
                                    ? Math.min(Math.max(seconds, 0), duration)
                                    : 0
                            }
                        />
                    ) : null}
                </span>
                <strong>{title}</strong>
                {item.kind === 'episode' ? (
                    <span class="muted resume-episode">
                        S{item.season ?? 1} · E{item.episode ?? 1} ·{' '}
                        {tvDisplayTitle(item.title)}
                    </span>
                ) : null}
                {sourceName ? (
                    <span class="muted">{asName(sourceName)}</span>
                ) : null}
                <span class="resume-position">
                    {statusLabel ??
                        (next ? 'Next episode' : progressLabel(progress))}
                </span>
                {date !== undefined ? (
                    <time
                        class="resume-date"
                        dateTime={new Date(date).toISOString()}
                    >
                        {new Date(date).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                        })}
                    </time>
                ) : null}
                <span class="resume-action">Options</span>
            </button>
        </article>
    );
}
