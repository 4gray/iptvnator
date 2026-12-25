import type { VodMultiSourceController } from '@iptvnator/portal/shared/data-access';
import type {
    ResolvedPortalPlayback,
    VodSourceCandidate,
    VodSourceMatchKind,
    VodSourcePin,
} from '@iptvnator/shared/interfaces';
import {
    buildSwitchNotice,
    type VodMultiSourceSwitchNotice,
} from './vod-multi-source-notice';

/**
 * Session mechanics for one open movie: how a discovery folds into the state
 * that is already there, and how failover walks the ranked candidates.
 *
 * Pure functions over the controller — no I/O, no signals — so the host
 * service stays the wiring layer and these stay testable on their own.
 */

/**
 * Why a switch attempt ended. `unresolvable` is the only outcome failover may
 * continue past — `superseded` means something newer already owns the screen.
 */
export type SwitchOutcome = 'switched' | 'unresolvable' | 'superseded';

/**
 * Put a discovery result into the controller without losing the session.
 *
 * Discovery runs again for the SAME movie when metadata enrichment finally
 * supplies its year and TMDB id, and by then the user may have switched to
 * another playlist. Re-listing the sources must not quietly hand the film
 * back to the route's own playlist: the player would keep streaming the
 * source it switched to while every caption named a different one, and
 * failover would see the playing source as untried.
 */
function applyDiscoveredSources(
    controller: VodMultiSourceController,
    route: VodSourceCandidate,
    allDiscovered: VodSourceCandidate[],
    matchKind: VodSourceMatchKind
): void {
    // The catalog title is what tells versions apart ("Dune HD", "Dune 4K");
    // the details often carry the bare name. Facts already on the row stay.
    const own = allDiscovered.find((source) => source.id === route.id);
    const current: VodSourceCandidate = own
        ? {
              ...route,
              rawTitle: own.rawTitle,
              quality: route.quality ?? own.quality,
              codec: route.codec ?? own.codec,
              audio: route.audio ?? own.audio,
          }
        : route;

    // Discovery reads the current playlist too, so it returns the route's OWN
    // row, and prepending `current` again would list one stream
    // twice — a phantom "copy" in the grouping and a chip counting it.
    const discovered = allDiscovered.filter(
        (source) => source.id !== current.id
    );

    const activeId = controller.activeSourceId();
    // Only a source the user actually switched to needs protecting. When the
    // route's own row is playing, the refreshed one supersedes it — it is the
    // same row, now carrying the enriched title and year.
    const switchedTo =
        activeId && activeId !== current.id
            ? controller.findSource(activeId)
            : null;

    if (!switchedTo) {
        controller.setSources([current, ...discovered], matchKind);
        controller.setActiveSource(current.id);
        return;
    }

    // The rerun can legitimately drop the playing row: enrichment supplies the
    // release year, and the year gate then rejects a copy that a yearless
    // search had admitted ("Dune" 1984 while watching the 2021 film). Dropping
    // it from the LIST is right — it is not the same film. Dropping it from
    // the SCREEN is not: it is what the user is watching, so it stays as a row
    // and keeps the playing badge rather than letting the caption name a
    // playlist that is not streaming anything.
    const isDiscovered = discovered.some(
        (source) => source.id === switchedTo.id
    );
    // Catalog rows only ever carry guesses parsed off the title, so the row
    // that a real resolve turned into facts wins over its rediscovered twin.
    const sources = isDiscovered
        ? discovered.map((source) =>
              source.id === switchedTo.id ? switchedTo : source
          )
        : [...discovered, switchedTo];

    controller.setSources([current, ...sources], matchKind);
    controller.markPlaying(switchedTo.id);
}

/**
 * A switch outcome in the pinned-play vocabulary.
 *
 * Only `unresolvable` may fall through to the route source; a superseded
 * attempt means something newer already owns the screen.
 */
export function toPinnedOutcome(
    outcome: SwitchOutcome
): 'played' | 'superseded' | 'unavailable' {
    if (outcome === 'switched') {
        return 'played';
    }

    return outcome === 'superseded' ? 'superseded' : 'unavailable';
}

/** What `switchToSource` needs from the host, without reaching into it. */
export interface SwitchDeps {
    controller: VodMultiSourceController;
    resolve: (
        candidate: VodSourceCandidate,
        options: { startTime: number }
    ) => Promise<{
        playback: ResolvedPortalPlayback;
        candidate: VodSourceCandidate;
    } | null>;
    /** True only when the host accepted and applied this exact handoff. */
    startPlayback: (
        playback: ResolvedPortalPlayback,
        isCurrent: () => boolean
    ) => Promise<boolean>;
    /** False once a newer switch, or another movie, owns the screen. */
    isCurrent: () => boolean;
    setPreviousSource: (sourceId: string | null) => void;
    setNotice: (notice: VodMultiSourceSwitchNotice) => void;
    publish: () => void;
}

/**
 * Put one source on screen, carrying the timecode across.
 *
 * The controller is taken from `deps` rather than read live, because `load()`
 * swaps in a fresh one for a new movie and the continuation after the await
 * must never touch that one.
 */
export async function switchToSource(
    candidate: VodSourceCandidate,
    deps: SwitchDeps
): Promise<SwitchOutcome> {
    const { controller } = deps;

    // The LIVE position, not the persisted one: the stored value lags by up to
    // the save throttle and switching would visibly rewind.
    const resumeSeconds = Math.floor(controller.getResumeSeconds());
    const previous = controller.findSource(controller.activeSourceId() ?? '');

    const resolved = await deps.resolve(candidate, {
        startTime: resumeSeconds,
    });
    if (!deps.isCurrent()) {
        // Superseded mid-flight — dropping the result is the whole point.
        return 'superseded';
    }

    if (!resolved) {
        // Mark it tried without making it active: a source we cannot even
        // build a URL for must not be offered again by failover, but it never
        // started playing either.
        controller.markTried(candidate.id);
        deps.publish();
        return 'unresolvable';
    }

    // Ownership must be rechecked inside the playback seam after any external
    // teardown wait but before it applies the new source. A post-launch check
    // alone can reject a stale handoff only after its player already exists.
    const started = await deps.startPlayback(resolved.playback, deps.isCurrent);
    if (!started || !deps.isCurrent()) {
        // Teardown may fail before the host can apply the replacement, or a
        // newer start may take ownership while that teardown is in flight.
        // In either case the old source remains the only truthful selection.
        return 'superseded';
    }

    controller.updateSource(resolved.candidate);
    deps.setPreviousSource(previous?.id ?? null);
    controller.markPlaying(candidate.id);
    controller.setResumeSeconds(resumeSeconds);

    deps.setNotice(
        buildSwitchNotice(
            candidate,
            resolved.candidate,
            previous,
            resumeSeconds
        )
    );
    deps.publish();
    return 'switched';
}

/**
 * Move to the best untried source after a playback failure.
 *
 * Keeps going past candidates that cannot be resolved at all: a dead account
 * or a failing `get_vod_info` on the top-ranked source must not end the
 * attempt, because production calls this once — on the original failure — so
 * giving up here would strand a healthy lower-ranked source. Every attempt is
 * marked tried, which is what makes the loop terminate.
 */
export async function runFailover(
    controller: VodMultiSourceController,
    switchTo: (candidate: VodSourceCandidate) => Promise<SwitchOutcome>
): Promise<boolean> {
    // Whatever is on screen just failed, so it is spent — whichever way it got
    // there. Relying on the start paths to have marked it would leave one hole
    // per path, and the cost of missing it is an infinite ping-pong between
    // two sources.
    const failing = controller.activeSourceId();
    if (failing) {
        controller.markTried(failing);
    }

    for (;;) {
        const target = controller.pickFailoverTarget();
        if (!target) {
            return false;
        }

        const outcome = await switchTo(target);
        if (outcome === 'switched') {
            return true;
        }
        if (outcome === 'superseded') {
            // A newer switch or another movie already owns the screen.
            return false;
        }
        // 'unresolvable': the candidate is now marked tried, so the next pick
        // is strictly a different source and the loop terminates.
    }
}

/** What one discovery pass needs from the host, without reaching into it. */
export interface DiscoveryRunDeps {
    controller: VodMultiSourceController;
    /** False once a newer `load()` superseded this one. */
    isCurrent: () => boolean;
    readPin: () => Promise<VodSourcePin | null>;
    /** Applied the moment it is read — see below. */
    applyPin: (pin: VodSourcePin) => void;
    discover: () => Promise<{
        sources: VodSourceCandidate[];
        matchKind: VodSourceMatchKind;
    }>;
    routeSource: VodSourceCandidate;
    publish: () => void;
}

/**
 * One discovery pass, from the pin lookup to the published source list.
 *
 * The pin is applied the moment it is read rather than after the source lookup:
 * holding that snapshot across the await lets it overwrite a pin the user
 * makes in the meantime, leaving the row naming a source the database no
 * longer holds. Applying it first makes the later write simply win.
 */
export async function runDiscovery(deps: DiscoveryRunDeps): Promise<void> {
    const pin = await deps.readPin();
    if (!deps.isCurrent()) {
        return;
    }

    if (pin) {
        deps.applyPin(pin);
    }

    const result = await deps.discover();
    if (!deps.isCurrent()) {
        return;
    }

    applyDiscoveredSources(
        deps.controller,
        deps.routeSource,
        result.sources,
        result.matchKind
    );
    deps.publish();
}
