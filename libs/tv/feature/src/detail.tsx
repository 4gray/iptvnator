import {
    Empty,
    TvSelect,
    TvDescription,
    ArtworkImage,
    tvDisplayTitle,
} from '@iptvnator/tv/ui';
import { TvModel } from './use-tv';
import { TvMetadata } from '@iptvnator/tv/data-access';
import { useEffect, useLayoutEffect, useRef } from 'preact/hooks';
import { restoreFocus } from '@iptvnator/tv/ui';
import { EpisodeRail } from './episode-rail';
import { MoreActions, WatchOptions, WatchStatus } from './watch-actions';
import {
    type Media,
    mediaTitle,
    watchLabel,
    watchState,
    resumeLabel,
    seriesAction,
    episodeCode,
} from '@iptvnator/tv/util';
import { MetadataCredits } from './metadata-credits';
import { MetadataChips } from './metadata-chips';
import { useEpisodeMetadata } from './use-episode-metadata';
function DetailPoster({
    item,
    poster = item.poster,
}: {
    item: Media;
    poster?: string;
}) {
    return (
        <div class="detail-poster">
            {poster ? (
                <ArtworkImage key={poster} src={poster} lazy={false} />
            ) : (
                <span>{tvDisplayTitle(item.title)}</span>
            )}
        </div>
    );
}
export function Detail({
    tv,
    metadataClient,
    metadataLoading,
    season,
    selectSeason,
}: {
    tv: TvModel & { detailPoster?: string; featuredDescription?: string };
    metadataClient: TvMetadata;
    metadataLoading: boolean;
    season?: number;
    selectSeason: (season: number) => void;
}) {
    const item = tv.selected ?? tv.route.item;
    const seasons = Array.from(
        new Set(tv.episodes.map((e) => e.season ?? 1))
    ).sort((a, b) => a - b);
    const currentSeason =
        season && seasons.includes(season) ? season : seasons[0];
    const metadata = useEpisodeMetadata(
        item,
        tv.episodes,
        currentSeason,
        metadataClient
    );
    // Cached credits can restore focus before the episode action arrives.
    const entryFocus = useRef(!tv.restoreKey.startsWith('person:'));
    const primary =
        item?.kind === 'series'
            ? seriesAction(item, tv.episodes, tv.data)
            : undefined;
    useLayoutEffect(() => {
        if (!entryFocus.current || !primary || tv.fullscreen) return;
        entryFocus.current = false;
        if (tv.restoreKey.startsWith('person:')) return;
        let owns = true;
        restoreFocus('detail-play', '', undefined, () => owns);
        return () => {
            owns = false;
        };
    }, [!!primary, tv.fullscreen]);
    useEffect(() => {
        if (
            !tv.busy &&
            !tv.movieDetailsPending &&
            !metadataLoading &&
            tv.restoreKey.startsWith('person:')
        )
            tv.finishFocus();
    }, [
        tv.busy,
        tv.movieDetailsPending,
        metadataLoading,
        tv.restoreKey,
        item?.metadata,
    ]);
    if (!item || item.sourceId !== tv.data.activeId) return null;
    const episodes = metadata.items.filter(
        (e) => (e.season ?? 1) === currentSeason
    );
    const action = primary;
    const position = tv.data.positions[item.id];
    return (
        <>
            <section class="detail-hero">
                <DetailPoster item={item} poster={tv.detailPoster} />
                <div>
                    <span class="eyebrow">{item.kind.toUpperCase()}</span>
                    <h1>{tvDisplayTitle(mediaTitle(item))}</h1>
                    {item.kind === 'episode' ? (
                        <div class="muted">
                            S{item.season ?? 1} · E{item.episode ?? 1} ·{' '}
                            {tvDisplayTitle(item.title)}
                        </div>
                    ) : null}
                    <DetailActions tv={tv} item={item} action={primary} />
                    {tv.opening ? <p role="status">Opening video...</p> : null}
                    <MetadataChips item={item} />
                    <DetailDescription
                        item={item}
                        tv={tv}
                        metadataLoading={metadataLoading}
                    />
                    {item.kind !== 'series' ? (
                        <WatchStatus progress={position} />
                    ) : null}
                </div>
            </section>
            {item.kind === 'series' ? (
                <section class="detail-episodes">
                    <div class="section-title">
                        <h2>Episodes</h2>
                        <label>
                            Season
                            <TvSelect
                                label="Season"
                                value={String(currentSeason)}
                                options={seasons.map((s) => ({
                                    value: String(s),
                                    label: `Season ${s}`,
                                }))}
                                onChange={(value) =>
                                    selectSeason(Number(value))
                                }
                            />
                        </label>
                    </div>
                    {metadata.failed ? (
                        <p role="status" class="metadata-notice">
                            Episode metadata is unavailable. Showing provider
                            episodes.{' '}
                            <button onClick={metadata.retry}>
                                Retry episode metadata
                            </button>
                        </p>
                    ) : null}
                    {episodes.length ? (
                        <EpisodeRail
                            key={`${item.id}:${currentSeason}`}
                            tv={tv}
                            episodes={episodes}
                            initial={
                                episodes.some((e) => e.id === tv.restoreKey)
                                    ? tv.restoreKey
                                    : action?.item.id
                            }
                        />
                    ) : null}
                    {!tv.busy && !episodes.length ? (
                        <Empty>
                            No episodes were supplied for this series.
                        </Empty>
                    ) : null}
                </section>
            ) : null}
            <MetadataCredits item={item} open={tv.openPerson} />
        </>
    );
}

function DetailDescription({
    item,
    tv,
    metadataLoading,
}: {
    item: Media;
    tv: TvModel & { featuredDescription?: string };
    metadataLoading: boolean;
}) {
    const description = item.description || tv.featuredDescription;
    return (
        <>
            <TvDescription
                key={item.id}
                text={
                    description ||
                    (tv.descriptionLoading ||
                    tv.busy ||
                    tv.connecting ||
                    metadataLoading
                        ? 'Loading description…'
                        : tv.descriptionFailed || tv.providerFailed
                          ? 'Description is unavailable.'
                          : 'Your provider has not supplied a description for this title.')
                }
            />
            {!description && tv.descriptionFailed && !metadataLoading ? (
                <button type="button" onClick={tv.retryDescription}>
                    Retry description
                </button>
            ) : null}
        </>
    );
}

function DetailActions({
    tv,
    item,
    action,
}: {
    tv: TvModel;
    item: Media;
    action: ReturnType<typeof seriesAction> | undefined;
}) {
    const saved = tv.isFavorite(item);
    const position = tv.data.positions[item.id];
    const options = item.kind === 'series' ? action?.item : item;
    return (
        <div class="actions">
            {item.kind === 'series' && action ? (
                <button
                    class="primary"
                    data-focus="detail-play"
                    aria-busy={tv.opening ? 'true' : undefined}
                    disabled={!tv.ready}
                    onClick={() =>
                        action.kind === 'caught-up'
                            ? tv.startOver(action.item)
                            : tv.play(action.item)
                    }
                >
                    {seriesPlayLabel(action)} · {episodeCode(action.item)} ▶
                </button>
            ) : null}
            {item.kind !== 'series' ? (
                <button
                    class="primary"
                    data-focus="detail-play"
                    aria-busy={tv.opening ? 'true' : undefined}
                    disabled={!tv.ready}
                    onClick={() => tv.play(item)}
                >
                    {resumeLabel(position)} ▶
                </button>
            ) : null}
            {item.kind !== 'series' &&
            watchState(position) === 'in-progress' ? (
                <button
                    data-focus="detail-start-over"
                    onClick={() => tv.startOver(item)}
                >
                    ↺ Start over
                </button>
            ) : null}
            <button
                class="tv-toggle"
                data-focus="favorite"
                aria-pressed={saved}
                onClick={() => tv.favorite(item)}
            >
                {saved ? '♥ Saved' : '♡ Add to favorites'}
            </button>
            {options ? (
                <MoreActions
                    title={
                        options === item
                            ? tvDisplayTitle(mediaTitle(item))
                            : `${episodeCode(options)} · ${tvDisplayTitle(options.title)}`
                    }
                    focusKey="detail-more"
                >
                    {(close) => (
                        <WatchOptions
                            tv={tv}
                            item={options}
                            close={close}
                            returnFocus="detail-more"
                            startOver={options !== item}
                        />
                    )}
                </MoreActions>
            ) : null}
        </div>
    );
}

function seriesPlayLabel(action: NonNullable<ReturnType<typeof seriesAction>>) {
    return action.kind === 'caught-up'
        ? 'Caught up - Watch again'
        : action.kind === 'start'
          ? 'Start'
          : action.kind === 'resume'
            ? watchLabel(action.progress)
            : 'Continue';
}
