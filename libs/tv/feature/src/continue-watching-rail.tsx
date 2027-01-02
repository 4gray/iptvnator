import type { ComponentChildren } from 'preact';
import { useLayoutEffect, useEffect, useRef, useState } from 'preact/hooks';
import { focusInView, HorizontalRail } from '@iptvnator/tv/ui';
import type { Progress } from '@iptvnator/tv/util';
import { resumeFocusKey } from './use-home-feature';

interface RailMetrics {
    first: number;
    count: number;
    step: number;
}
interface RailProps {
    items: Progress[];
    render: (progress: Progress, focusKey: string) => ComponentChildren;
    onWindow: (start: number, end: number) => void;
    onMore?: (count: number) => void;
    restoreKey?: string;
    playbackKey?: string;
    hidden?: boolean;
    viewSignal: AbortSignal;
}
const INITIAL_COUNT = 6;
export const initialResumeDemand = 2 * INITIAL_COUNT;
const INITIAL_STEP = 224;
const clamp = (value: number, max: number) =>
    Math.max(0, Math.min(value, Math.max(0, max)));

function resumeRailWindow(metrics: RailMetrics, length: number) {
    const first = clamp(metrics.first, length - metrics.count);
    return {
        start: Math.max(0, first - metrics.count),
        end: Math.min(length, first + 2 * metrics.count),
    };
}
function locate(items: Progress[], id?: string) {
    return id ? items.findIndex((p) => resumeFocusKey(p) === id) : -1;
}
function buttonFor(row: HTMLElement, id: string) {
    return Array.from(
        row.querySelectorAll<HTMLButtonElement>('.resume-card[data-focus]')
    ).find((button) => button.dataset.focus === id);
}
function activeResume(row: HTMLElement | null) {
    const active = document.activeElement as HTMLElement | null;
    return active && row?.contains(active) && active.matches('.resume-card')
        ? active.dataset.focus
        : undefined;
}
function rowMetrics(row: HTMLElement, previous: RailMetrics) {
    const card = row.querySelector<HTMLElement>('.resume-entry');
    const step =
        card && card.offsetWidth
            ? card.offsetWidth +
              (parseFloat(window.getComputedStyle(card).marginRight) || 0)
            : previous.step;
    const count = row.clientWidth
        ? Math.max(1, Math.ceil(row.clientWidth / step) + 1)
        : previous.count;
    return { step, count };
}
function sameMetrics(a: RailMetrics, b: RailMetrics) {
    return a.first === b.first && a.count === b.count && a.step === b.step;
}
function nearLoadedEdge(row: HTMLElement, step: number) {
    return (
        row.scrollLeft > 0 &&
        row.scrollLeft + row.clientWidth >= row.scrollWidth - step
    );
}
function spacer(size: number) {
    return size > 0 ? (
        <div
            aria-hidden="true"
            style={{ flex: '0 0 ' + size + 'px', width: size, minWidth: size }}
        />
    ) : null;
}

/** Preserve a continuous scroll extent, but mount only the current viewport
 * and its nearest neighbours. The selected id, never a guessed index, owns
 * lazy navigation and the pending focus after rendering another window. */
export function ContinueWatchingRail({
    items,
    render,
    onWindow,
    onMore,
    restoreKey,
    playbackKey,
    hidden = false,
    viewSignal,
}: RailProps) {
    const row = useRef<HTMLDivElement>(null);
    const initialIndex = locate(items, restoreKey);
    const [metrics, setMetrics] = useState<RailMetrics>(() => ({
        first: Math.max(0, initialIndex),
        count: INITIAL_COUNT,
        step: INITIAL_STEP,
    }));
    const pending = useRef(initialIndex >= 0 ? restoreKey : undefined);
    const restoreWanted = useRef(initialIndex < 0 ? restoreKey : undefined);
    const seenRestore = useRef(restoreKey);
    const owner = useRef(viewSignal);
    const wasHidden = useRef(hidden);
    const previousItems = useRef(items);
    const observed = useRef('');
    const latest = useRef({
        items,
        metrics,
        onWindow,
        onMore,
        viewSignal,
        hidden,
    });
    latest.current = { items, metrics, onWindow, onMore, viewSignal, hidden };
    const { first, start, end } = planResumeWindow({
        items,
        metrics,
        restoreKey,
        playbackKey,
        hidden,
        viewSignal,
        row,
        pending,
        owner,
        wasHidden,
        previousItems,
        restoreWanted,
        seenRestore,
    });
    const update = () =>
        updateResumeWindow(row.current, latest.current, pending, setMetrics);
    const hasItems = items.length > 0;
    useEffect(() => {
        const element = row.current;
        if (!element) return;
        const scrolled = () => {
            update();
            const { metrics, hidden, viewSignal, onMore } = latest.current;
            if (
                !hidden &&
                !viewSignal.aborted &&
                nearLoadedEdge(element, metrics.step)
            )
                onMore?.(metrics.count);
        };
        element.addEventListener('scroll', scrolled, { passive: true });
        window.addEventListener('resize', update);
        return () => {
            element.removeEventListener('scroll', scrolled);
            window.removeEventListener('resize', update);
        };
    }, [hasItems]);
    useEffect(() => {
        const userMoved = () => {
            restoreWanted.current = undefined;
        };
        document.addEventListener('keydown', userMoved, true);
        document.addEventListener('mousedown', userMoved, true);
        return () => {
            document.removeEventListener('keydown', userMoved, true);
            document.removeEventListener('mousedown', userMoved, true);
        };
    }, []);
    useLayoutEffect(() => {
        previousItems.current = items;
        wasHidden.current = hidden;
        const element = row.current;
        if (owner.current !== viewSignal) {
            owner.current = viewSignal;
            restoreWanted.current = undefined;
            seenRestore.current = restoreKey;
            pending.current = undefined;
            if (element) element.scrollLeft = 0;
            observed.current = '';
            setMetrics((value) => ({ ...value, first: 0 }));
        }
        if (!element || hidden) return;
        const measured = rowMetrics(element, metrics);
        if (
            measured.step !== metrics.step ||
            measured.count !== metrics.count
        ) {
            setMetrics({ first, ...measured });
            return;
        }
        const target = pending.current && buttonFor(element, pending.current);
        if (target && !viewSignal.aborted) {
            pending.current = undefined;
            element.scrollLeft =
                clamp(first, items.length - metrics.count) * metrics.step;
            focusInView(target);
        }
        const key = start + ':' + end;
        if (key !== observed.current) {
            observed.current = key;
            onWindow(start, end);
        }
        update();
    });
    // Keep listening for navigation while waiting for a delayed restore, but
    // an empty rail would trap Up from the first populated row on Home.
    if (!hasItems) return null;
    return (
        <HorizontalRail label="Continue watching">
            <div
                class="rail"
                data-tv-horizontal
                role="group"
                aria-label={`Continue watching: ${items.length} titles`}
                ref={row}
                onKeyDown={(event) =>
                    handleResumeKey(
                        event,
                        row.current,
                        items,
                        metrics,
                        pending,
                        setMetrics,
                        update,
                        onMore
                    )
                }
            >
                {spacer(start * metrics.step)}
                {items
                    .slice(start, end)
                    .map((p) => render(p, resumeFocusKey(p)))}
                {spacer((items.length - end) * metrics.step)}
            </div>
        </HorizontalRail>
    );
}

function handleResumeKey(
    event: KeyboardEvent,
    row: HTMLElement | null,
    items: Progress[],
    metrics: RailMetrics,
    pending: { current?: string },
    setMetrics: (metrics: RailMetrics) => void,
    update: () => void,
    onMore?: (count: number) => void
) {
    const index = locate(items, activeResume(row));
    const right = event.key === 'ArrowRight' || event.keyCode === 39;
    const left = event.key === 'ArrowLeft' || event.keyCode === 37;
    if (index < 0 || (!right && !left)) return;
    const next = index + (right ? 1 : -1);
    if (
        right &&
        next >= items.length - Math.max(1, Math.ceil(metrics.count / 2))
    )
        onMore?.(metrics.count);
    // Only the true leftmost card delegates Left to the sidebar.
    if (next < 0 || next >= items.length) return;
    event.preventDefault();
    event.stopPropagation();
    const key = resumeFocusKey(items[next]);
    const target = row && buttonFor(row, key);
    if (target) {
        focusInView(target);
        update();
    } else {
        pending.current = key;
        setMetrics({ ...metrics, first: next });
    }
}
function updateResumeWindow(
    row: HTMLElement | null,
    {
        items,
        metrics,
        viewSignal,
        hidden,
    }: {
        items: Progress[];
        metrics: RailMetrics;
        viewSignal: AbortSignal;
        hidden: boolean;
    },
    pending: { current?: string },
    setMetrics: (metrics: RailMetrics) => void
) {
    if (!row || hidden || viewSignal.aborted || pending.current) return;
    const measured = rowMetrics(row, metrics);
    const first = clamp(
        Math.floor(row.scrollLeft / measured.step),
        items.length - measured.count
    );
    const next = { ...measured, first };
    const { start, end } = resumeRailWindow(next, items.length);
    const index = locate(items, activeResume(row));
    if (index >= 0 && (index < start || index >= end))
        pending.current = resumeFocusKey(items[first]);
    if (!sameMetrics(next, metrics)) setMetrics(next);
}

interface WindowPlan {
    items: Progress[];
    metrics: RailMetrics;
    restoreKey?: string;
    playbackKey?: string;
    hidden: boolean;
    viewSignal: AbortSignal;
    row: { current: HTMLDivElement | null };
    pending: { current?: string };
    owner: { current: AbortSignal };
    wasHidden: { current: boolean };
    previousItems: { current: Progress[] };
    restoreWanted: { current?: string };
    seenRestore: { current?: string };
}

function planResumeWindow({
    items,
    metrics,
    restoreKey,
    playbackKey,
    hidden,
    viewSignal,
    row,
    pending,
    owner,
    wasHidden,
    previousItems,
    restoreWanted,
    seenRestore,
}: WindowPlan) {
    // During a list refresh, keep the focused identity in the render window.
    // An explicit scroll has already chosen its new target if focus would leave it.
    const changedOwner = owner.current !== viewSignal;
    const focused = changedOwner ? undefined : activeResume(row.current);
    if (!changedOwner)
        rememberRequestedResume({
            items,
            restoreKey,
            playbackKey,
            hidden,
            pending,
            wasHidden,
            restoreWanted,
            seenRestore,
        });
    const anchor = pending.current ?? focused;
    let index = changedOwner ? -1 : locate(items, anchor);
    if (
        focused &&
        index < 0 &&
        previousItems.current !== items &&
        items.length
    ) {
        index = clamp(locate(previousItems.current, focused), items.length - 1);
        pending.current = resumeFocusKey(items[index]);
    }
    if (
        focused &&
        index >= 0 &&
        previousItems.current !== items &&
        locate(previousItems.current, focused) !== index
    )
        pending.current = resumeFocusKey(items[index]);
    let first = changedOwner ? 0 : metrics.first;
    const current = resumeRailWindow({ ...metrics, first }, items.length);
    if (index >= 0 && (index < current.start || index >= current.end)) {
        first = index;
        pending.current = resumeFocusKey(items[index]);
    }
    const { start, end } = resumeRailWindow(
        { ...metrics, first },
        items.length
    );
    return { first, start, end };
}

function rememberRequestedResume({
    items,
    restoreKey,
    playbackKey,
    hidden,
    pending,
    wasHidden,
    restoreWanted,
    seenRestore,
}: Pick<
    WindowPlan,
    | 'items'
    | 'restoreKey'
    | 'playbackKey'
    | 'hidden'
    | 'pending'
    | 'wasHidden'
    | 'restoreWanted'
    | 'seenRestore'
>) {
    if (seenRestore.current !== restoreKey) {
        seenRestore.current = restoreKey;
        if (restoreKey) restoreWanted.current = restoreKey;
    }
    if (locate(items, restoreWanted.current) >= 0) {
        pending.current = restoreWanted.current;
        restoreWanted.current = undefined;
    }
    if (wasHidden.current && !hidden && locate(items, playbackKey) >= 0)
        pending.current = playbackKey;
}
