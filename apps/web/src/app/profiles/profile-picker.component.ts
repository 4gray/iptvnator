import {
    ChangeDetectionStrategy,
    Component,
    ElementRef,
    EnvironmentInjector,
    computed,
    effect,
    inject,
    signal,
    viewChildren,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TranslatePipe } from '@ngx-translate/core';
import {
    DEFAULT_PROFILE_ID,
    PROFILE_LIMIT,
    type ServerProfile,
} from '@iptvnator/shared/interfaces/profiles';
import { StateViewComponent } from '@iptvnator/ui/state';
import {
    ProfilesKidsLock,
    ProfilesRuntime,
    loadProfileSwitch,
} from '@iptvnator/workspace/runtime/data-access';
import { ProfileChoiceService } from './profile-choice.service';
import { ProfileAvatarComponent } from '@iptvnator/workspace/profiles/ui';
import { markProfilePicked, sanitizeReturnUrl } from './profile-picker-route';

const KIDS_NEEDS_PARENTAL_PIN = 'PROFILES.ERRORS.KIDS_NEEDS_PARENTAL_PIN';

type Direction = 'left' | 'right' | 'up' | 'down' | 'first' | 'last';

const KEY_DIRECTION: Readonly<Record<string, Direction>> = {
    ArrowLeft: 'left',
    ArrowRight: 'right',
    ArrowUp: 'up',
    ArrowDown: 'down',
    Home: 'first',
    End: 'last',
};

/**
 * "Who's watching?": one button per profile. Reached only through the
 * workspace guard. Arrow keys (and the Android TV D-pad) move through the
 * grid, Enter or OK picks, and a PIN profile asks for its PIN first.
 */
@Component({
    selector: 'app-profile-picker',
    changeDetection: ChangeDetectionStrategy.OnPush,
    templateUrl: './profile-picker.component.html',
    styleUrl: './profile-picker.component.scss',
    imports: [
        MatButtonModule,
        MatIconModule,
        ProfileAvatarComponent,
        RouterLink,
        StateViewComponent,
        TranslatePipe,
    ],
})
export class ProfilePickerComponent {
    private readonly runtime = inject(ProfilesRuntime);
    private readonly router = inject(Router);
    private readonly injector = inject(EnvironmentInjector);
    private readonly choice = inject(ProfileChoiceService);
    private readonly returnUrl = sanitizeReturnUrl(
        inject(ActivatedRoute).snapshot.queryParamMap.get('returnUrl')
    );
    private readonly tiles =
        viewChildren<ElementRef<HTMLElement>>('tile');
    private focused = false;

    /** Only Default can be picked while profiles are off. */
    readonly profiles = computed<readonly ServerProfile[]>(() => {
        const list = this.runtime.list();
        return list?.enabled
            ? list.profiles
            : (list?.profiles.filter(
                  (profile) => profile.id === DEFAULT_PROFILE_ID
              ) ?? []);
    });
    /** The tile opens the form in Settings > Profiles; off while profiles are off. */
    readonly canAdd = computed(() => {
        const list = this.runtime.list();
        return !!list?.enabled && list.profiles.length < PROFILE_LIMIT;
    });
    readonly activeId = this.runtime.activeId;
    /** The first refresh has answered; a server without profiles never gives a list. */
    private readonly answered = signal(false);
    readonly loading = computed(() => !this.runtime.list() && !this.answered());
    readonly failed = computed(() => !this.runtime.list() && this.answered());
    readonly busy = signal(false);
    readonly error = signal<string | null>(null);
    /** The kid stays blocked; the button only opens Settings > Parental lock. */
    readonly needsParentalPin = computed(
        () => this.error() === KIDS_NEEDS_PARENTAL_PIN
    );

    constructor() {
        // A direct load skips the runtime loader: the kids lock must still
        // decide before any tile is chosen.
        inject(ProfilesKidsLock);
        void this.refresh();
        // Built before any choice: the switch's first run must not land in
        // the middle of the chosen one and take its place.
        void loadProfileSwitch(this.injector).catch(() => undefined);
        effect(() => {
            const tiles = this.tiles();
            if (this.focused || tiles.length === 0) return;
            this.focused = true;
            const index = this.profiles().findIndex(
                (profile) => profile.id === this.activeId()
            );
            tiles[Math.max(0, index)].nativeElement.focus();
        });
    }

    /** Opening settings from here is an answer too: the guard must not bounce back. */
    markPicked = markProfilePicked;

    retry(): void {
        this.answered.set(false);
        void this.refresh();
    }

    private async refresh(): Promise<void> {
        await this.runtime.refresh();
        this.answered.set(true);
    }

    /** No answer from the server: carry on as Default. */
    continueAsDefault(): void {
        // A later answer from the server must not switch the viewer.
        this.runtime.holdDefault();
        markProfilePicked();
        void this.router.navigateByUrl(this.returnUrl);
    }

    onKeydown(event: KeyboardEvent, index: number): void {
        const direction = KEY_DIRECTION[event.key];
        if (!direction || event.altKey || event.ctrlKey || event.metaKey)
            return;
        const target = this.neighbour(index, direction);
        if (target === null) return; // let the TV layer or the page take it
        event.preventDefault();
        this.tiles()[target].nativeElement.focus();
    }

    async choose(profile: ServerProfile): Promise<void> {
        if (this.busy()) return;
        this.busy.set(true);
        this.error.set(null);
        try {
            const result = await this.choice.choose(profile);
            if (result === 'selected') {
                markProfilePicked();
                await this.router.navigateByUrl(this.returnUrl);
            } else if (result === 'needs-parental-pin')
                this.error.set(KIDS_NEEDS_PARENTAL_PIN);
            else if (result === 'unavailable')
                this.error.set('PROFILES.ERRORS.GENERIC');
        } finally {
            this.busy.set(false);
        }
    }

    /** The tile in `direction` from `index`, or null at the edge of the grid. */
    private neighbour(index: number, direction: Direction): number | null {
        const tiles = this.tiles().map((tile) => tile.nativeElement);
        const last = tiles.length - 1;
        const columns = Math.max(
            1,
            tiles.filter((tile) => tile.offsetTop === tiles[0].offsetTop).length
        );
        const next = {
            left: index % columns === 0 ? -1 : index - 1,
            right: index % columns === columns - 1 ? -1 : index + 1,
            up: index - columns,
            down: index + columns,
            first: 0,
            last,
        }[direction];
        return next < 0 || next > last || next === index ? null : next;
    }
}
