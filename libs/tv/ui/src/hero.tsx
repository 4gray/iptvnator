import { asName } from './language';
import { tvDisplayTitle } from './display-title';
import {
    mediaTitle,
    progressLabel,
    watchState,
    type Media,
    type Progress,
} from '@iptvnator/tv/util';
const kindLabel: Partial<Record<Media['kind'], string>> = {
    live: 'Live TV',
    movie: 'Film',
    series: 'Series',
    episode: 'Series',
};
function heroDescription(item?: Media, recovered?: string) {
    return (
        item?.description ||
        recovered ||
        'Live television, films and stories from your own sources. Pick something worth staying in for.'
    );
}

export function Hero({
    item,
    description,
    sourceName,
    open,
    play,
    progress,
    compact = false,
    detailsBusy = false,
}: {
    item?: Media;
    description?: string;
    sourceName?: string;
    open: (item: Media) => void;
    play: (item: Media) => void;
    progress?: Progress;
    compact?: boolean;
    detailsBusy?: boolean;
}) {
    return (
        <section
            class={`hero ${compact ? 'compact' : ''} ${progress ? 'resume' : ''}`}
            aria-label="Featured title"
        >
            <div class="hero-copy">
                <span class="eyebrow">
                    {progress
                        ? 'Continue watching'
                        : (item && kindLabel[item.kind]) || 'IPTVnator'}
                </span>
                <h1>
                    {item
                        ? tvDisplayTitle(mediaTitle(item))
                        : 'Make yourself at home.'}
                </h1>
                {sourceName ? (
                    <span class="home-source-name">{asName(sourceName)}</span>
                ) : null}
                {progress ? (
                    <div class="hero-position">
                        {progress.item.kind === 'episode' ? (
                            <span class="hero-episode">
                                S{progress.item.season ?? 1} · E
                                {progress.item.episode ?? 1} ·{' '}
                                {tvDisplayTitle(progress.item.title)}
                            </span>
                        ) : null}
                        <span class="hero-progress">
                            {progress.duration > 0 &&
                            watchState(progress) === 'in-progress' ? (
                                <progress
                                    aria-label="Featured viewing progress"
                                    max={progress.duration}
                                    value={progress.seconds}
                                />
                            ) : null}
                            <span>
                                {progress.item.kind === 'live'
                                    ? 'Live TV'
                                    : watchState(progress) === 'unwatched'
                                      ? 'Next episode'
                                      : watchState(progress) === 'watched'
                                        ? 'Watched'
                                        : progressLabel(progress)}
                            </span>
                        </span>
                    </div>
                ) : (
                    // The description lives in Details once there is
                    // something to continue, so the rail fits on screen.
                    <p>{heroDescription(item, description)}</p>
                )}
                {item ? (
                    <div class="actions">
                        {progress ? (
                            <button
                                class="primary"
                                data-focus="hero-resume"
                                onClick={() => play(progress.item)}
                            >
                                {watchState(progress) === 'in-progress'
                                    ? 'Continue watching'
                                    : 'Next episode'}{' '}
                                ▷
                            </button>
                        ) : null}
                        <button
                            class={progress ? '' : 'primary'}
                            data-focus="hero"
                            disabled={detailsBusy}
                            onClick={() => open(item)}
                        >
                            {detailsBusy
                                ? 'Finding series…'
                                : progress
                                  ? 'Details →'
                                  : item.kind === 'live'
                                    ? 'Watch live ▷'
                                    : 'Explore title →'}
                        </button>
                    </div>
                ) : null}
            </div>
        </section>
    );
}
