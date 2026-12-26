import { PlayerMediaSessionComponent } from './player-media-session.component';
import { PlayerSceneListComponent } from './player-scene-list.component';
import { PlayerSceneStepsComponent } from './player-scene-steps.component';
import { PlayerTimelineComponent } from './player-timeline.component';
import { PlayerUpNextCardComponent } from './player-up-next-card.component';

/**
 * Self-contained pieces of the controls' template, imported as one entry so
 * that `player-controls.component.ts` stays within its line limit.
 */
export const PLAYER_CONTROLS_EXTRAS = [
    PlayerMediaSessionComponent,
    PlayerSceneListComponent,
    PlayerSceneStepsComponent,
    PlayerTimelineComponent,
    PlayerUpNextCardComponent,
] as const;
