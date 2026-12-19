import {
    afterNextRender,
    ChangeDetectionStrategy,
    Component,
    computed,
    DestroyRef,
    ElementRef,
    inject,
    input,
    output,
    signal,
    viewChild,
} from '@angular/core';
import { TranslatePipe } from '@ngx-translate/core';
import {
    isExploreAiringLive,
    type ExploreAirings,
    type ExploreAvailability,
    type ExploreGraph,
    type ExploreLink,
    type ExploreNode,
} from '@iptvnator/shared/tmdb-runtime';
import { layoutExploreMap, shortenExploreLabel } from './explore-map.layout';

interface MapNodeView {
    link: ExploreLink;
    x: number;
    y: number;
    w: number;
    h: number;
    label: string;
    available: boolean;
    onAir: ExploreOnAirState;
    clipId: string;
}

/** A node's next airing: on now, or later in the window. */
export type ExploreOnAirState = 'live' | 'soon' | null;

/** Node sizes at scale 1: titles are posters, people are portraits. */
const TITLE_SIZE = { w: 46, h: 68 };
const PERSON_SIZE = { w: 56, h: 56 };
const CENTRE_SIZE = { w: 92, h: 136 };

/**
 * The Explore map: one centre and one ring of links, drawn at the pane's
 * real size. Shape says what a node is (poster = title, circle = person);
 * a solid accent outline says the user's sources have it. Every node is a
 * button, so the map works from the keyboard as well as the list beside it.
 */
@Component({
    selector: 'app-explore-map',
    imports: [TranslatePipe],
    templateUrl: './explore-map.component.html',
    styleUrl: './explore-map.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ExploreMapComponent {
    readonly graph = input.required<ExploreGraph>();
    readonly availability = input<ExploreAvailability>(new Map());
    readonly airings = input<ExploreAirings>(new Map());
    readonly nowMs = input(0);
    /** Dim titles the sources lack; off where availability is unknown. */
    readonly dimUnavailable = input(true);
    readonly nodeSelected = output<ExploreNode>();

    private readonly box = viewChild.required<ElementRef<HTMLElement>>('box');
    private readonly size = signal({ width: 720, height: 520 });
    readonly hovered = signal<string | null>(null);
    private static nextId = 0;
    private readonly uid = `explore-map-${ExploreMapComponent.nextId++}`;

    readonly hasAirings = computed(() => this.airings().size > 0);
    readonly width = computed(() => this.size().width);
    readonly height = computed(() => this.size().height);

    readonly layout = computed(() =>
        layoutExploreMap(this.graph().links.length, this.width(), this.height())
    );

    readonly centre = computed(() => {
        const { centre, scale } = this.layout();
        const w = CENTRE_SIZE.w * scale;
        const h =
            (this.graph().centre.kind === 'person'
                ? CENTRE_SIZE.w
                : CENTRE_SIZE.h) * scale;
        return {
            node: this.graph().centre,
            x: centre.x,
            y: centre.y,
            w,
            h,
            available: this.availability().has(this.graph().centre.key),
            onAir: this.onAirOf(this.graph().centre),
            clipId: `${this.uid}-centre`,
        };
    });

    readonly nodes = computed<MapNodeView[]>(() => {
        const { nodes, scale } = this.layout();
        const available = this.availability();
        return this.graph().links.map((link, index) => {
            const size = link.node.kind === 'person' ? PERSON_SIZE : TITLE_SIZE;
            return {
                link,
                x: nodes[index].x,
                y: nodes[index].y,
                w: size.w * scale,
                h: size.h * scale,
                label: shortenExploreLabel(
                    link.node.title,
                    this.width() < 560 ? 12 : 18
                ),
                available: available.has(link.node.key),
                onAir: this.onAirOf(link.node),
                clipId: `${this.uid}-n${index}`,
            };
        });
    });

    constructor() {
        const destroyRef = inject(DestroyRef);
        afterNextRender(() => {
            const element = this.box().nativeElement;
            const measure = () => {
                const rect = element.getBoundingClientRect();
                if (rect.width > 0 && rect.height > 0) {
                    this.size.set({ width: rect.width, height: rect.height });
                }
            };
            measure();
            if (typeof ResizeObserver === 'undefined') return;
            const observer = new ResizeObserver(measure);
            observer.observe(element);
            destroyRef.onDestroy(() => observer.disconnect());
        });
    }

    private onAirOf(node: ExploreNode): ExploreOnAirState {
        const next = this.airings().get(node.key)?.[0];
        if (!next) return null;
        return isExploreAiringLive(next, this.nowMs()) ? 'live' : 'soon';
    }

    onAirKey(state: ExploreOnAirState): string {
        return state === 'live'
            ? 'EXPLORE.ON_AIR.BADGE_LIVE'
            : 'EXPLORE.ON_AIR.BADGE_SOON';
    }

    relationKey(link: ExploreLink): string {
        return `EXPLORE.RELATION.${link.relation.toUpperCase().replace('-', '_')}`;
    }

    /** Edge label position: two thirds of the way out, clear of the centre. */
    edgeLabel(node: MapNodeView): { x: number; y: number } {
        const { x, y } = this.centre();
        return { x: x + (node.x - x) * 0.58, y: y + (node.y - y) * 0.58 };
    }
}
