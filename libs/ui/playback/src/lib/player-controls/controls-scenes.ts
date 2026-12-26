import { Signal, computed } from '@angular/core';
import type { TranslateService } from '@ngx-translate/core';
import type { ControlsFeedback } from './controls-feedback';
import type { ControlsMenuState } from './controls-menu-state';
import type { ControlsTimeline } from './controls-timeline';
import type { TimelineSegmentView } from './controls-timeline-segments';
import type { PlayerController } from './player-controls.model';

/** One file chapter, as the scene list shows it. */
export interface PlayerScene {
    /** 1-based place in the film. */
    number: number;
    startSeconds: number;
    /** Null for an untitled chapter and for a "Chapter 12" placeholder. */
    title: string | null;
}

/**
 * Width (px) a chapter needs on the bar, on average, for its separators to
 * be drawn. Below it they run together into a barcode.
 */
const MIN_AVERAGE_CHAPTER_WIDTH_PX = 24;

/** Further than this into a scene, "previous" returns to the scene's start. */
const RESTART_SCENE_AFTER_SECONDS = 3;
/** How long a requested scene stands in for the position while a seek runs. */
const SEEK_SETTLE_MS = 1500;
/** How far playback can move on within that time. */
const SEEK_DRIFT_SECONDS = 2;

/** `Chapter 12`, `Kapitel 3`, `Глава 4`: what tools write without a name. */
const PLACEHOLDER_TITLE =
    /^(?:chapter|scene|part|kapitel|szene|chapitre|scène|cap[ií]tulo|escena|cena|capitolo|scena|hoofdstuk|rozdział|fejezet|bölüm|sahne|глава|сцена|розділ|раздзел|κεφάλαιο|チャプター|챕터|章节|章節)?[\s_#№.:-]*\d*$/iu;
/** `00:12:34.567`: some tools name a chapter by its start time. */
const TIME_TITLE = /^[\d\s:.,]+$/;

/** The chapter's own name, or null when it only repeats its number or time. */
export function sceneTitle(title: string | null): string | null {
    const trimmed = title?.trim();
    return !trimmed ||
        PLACEHOLDER_TITLE.test(trimmed) ||
        TIME_TITLE.test(trimmed)
        ? null
        : trimmed;
}

/** True when chapter separators would crowd a bar `barWidth` px wide. */
export function chaptersCrowdBar(
    segments: readonly TimelineSegmentView[],
    barWidth: number
): boolean {
    const chapters = segments.filter((segment) => segment.chapter).length;
    return (
        chapters > 1 &&
        barWidth > 0 &&
        barWidth / chapters < MIN_AVERAGE_CHAPTER_WIDTH_PX
    );
}

export interface ControlsScenesDeps {
    controller: Signal<PlayerController>;
    timeline: ControlsTimeline;
    menus: ControlsMenuState;
    feedback: ControlsFeedback;
    reveal: () => void;
    translate: TranslateService;
}

/**
 * The film's scenes: the chapters among the timeline segments (never the
 * programmes of a catch-up recording). Page Up / Page Down step through any
 * chapters, except in live views, whose channel lists take those keys first; the list, the step buttons and the caption over the bar need
 * names, because a hundred rows of "Scene 41" help nobody.
 */
export class ControlsScenes {
    /**
     * The last scene asked for, so quick steps add up. `from` holds the
     * places the position may still report while those seeks are under way.
     */
    private requested: { index: number; at: number; from: number[] } | null =
        null;

    constructor(private readonly deps: ControlsScenesDeps) {}

    readonly scenes = computed<PlayerScene[]>(() =>
        this.deps.timeline
            .segments()
            .filter((segment) => segment.chapter)
            .map((segment, index) => ({
                number: index + 1,
                startSeconds: segment.startSeconds,
                title: sceneTitle(segment.title),
            }))
    );

    private readonly canStep = computed(() => {
        const controller = this.deps.controller();
        return (
            this.scenes().length > 1 &&
            controller.capabilities().seek &&
            controller.state().canSeek
        );
    });

    /** At least half of the chapters carry a name of their own. */
    readonly listAvailable = computed(() => {
        const scenes = this.scenes();
        const named = scenes.filter((scene) => scene.title !== null).length;
        return this.canStep() && named * 2 >= scenes.length;
    });

    readonly listOpen = computed(
        () => this.listAvailable() && this.deps.menus.scenesOpen()
    );

    /**
     * Index of the scene at the current position; -1 before the first.
     * Embedded MPV reports whole seconds, rounded down, so a scene counts
     * from the second its start falls in.
     */
    readonly currentIndex = computed(() => {
        const position = this.deps.timeline.value();
        const scenes = this.scenes();
        let index = scenes.length - 1;
        while (
            index >= 0 &&
            Math.floor(scenes[index].startSeconds) > position
        ) {
            index -= 1;
        }
        return index;
    });

    /** The current scene, named over the bar; null without a list. */
    readonly caption = computed(() => {
        const scene = this.scenes()[this.currentIndex()];
        return this.listAvailable() && scene
            ? { title: this.titleOf(scene), number: scene.number }
            : null;
    });

    /** The scene's name, or `Scene 12` for one without. */
    titleOf(scene: PlayerScene): string {
        return (
            scene.title ??
            this.deps.translate.instant('EMBEDDED_MPV.PLAYER.SCENE_NUMBER', {
                number: scene.number,
            })
        );
    }

    toggleList(): void {
        this.deps.menus.toggle('scenes');
        this.deps.reveal();
    }

    closeList(): void {
        this.deps.menus.close('scenes');
    }

    goTo(scene: PlayerScene): void {
        this.deps.reveal();
        if (this.canStep()) {
            this.requested = {
                index: scene.number - 1,
                at: Date.now(),
                from: [
                    ...(this.pending()?.from ?? [this.deps.timeline.value()]),
                    scene.startSeconds,
                ],
            };
            this.deps.controller().commands.seekTo(scene.startSeconds);
        }
    }

    /**
     * To the next scene, or back: to the start of this one when it is well
     * under way, else to the one before. False when the file has no scenes,
     * so the key that asked stays free.
     */
    step(direction: 1 | -1): boolean {
        if (!this.canStep()) {
            return false;
        }
        const scenes = this.scenes();
        const pending = this.pending();
        const index = pending?.index ?? this.currentIndex();
        const intoScene = pending
            ? 0
            : this.deps.timeline.value() - (scenes[index]?.startSeconds ?? 0);
        const target =
            direction < 0 && intoScene > RESTART_SCENE_AFTER_SECONDS
                ? index
                : index + direction;
        const scene = scenes[Math.max(0, target)];
        if (scene) {
            this.goTo(scene);
            this.deps.feedback.flash(
                direction > 0 ? 'last_page' : 'first_page',
                this.titleOf(scene)
            );
        }
        return true;
    }

    /**
     * The remembered request, unless it has had time to land or the position
     * shows another seek (scrub bar, arrows) has replaced it.
     */
    private pending(): { index: number; at: number; from: number[] } | null {
        const requested = this.requested;
        if (!requested || Date.now() - requested.at >= SEEK_SETTLE_MS) {
            return null;
        }
        const position = this.deps.timeline.value();
        const reachable = requested.from.some(
            (place) =>
                position >= Math.floor(place) &&
                position <= place + SEEK_DRIFT_SECONDS
        );
        return reachable ? requested : null;
    }
}
