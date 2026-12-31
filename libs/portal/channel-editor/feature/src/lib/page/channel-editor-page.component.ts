import {
    ChangeDetectionStrategy,
    Component,
    computed,
    effect,
    ElementRef,
    inject,
    input,
    resource,
    signal,
    untracked,
    viewChild,
} from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { TranslatePipe } from '@ngx-translate/core';
import {
    registerWorkspaceBack,
    WorkspaceBackNavigationService,
} from '@iptvnator/portal/shared/data-access';
import { FavoriteFolderDialogs } from '@iptvnator/portal/shared/ui';
import { ParentalLockService } from '@iptvnator/services';
import { viewportMediaQuery, widthAbove } from '@iptvnator/ui/breakpoints';
import { StateViewComponent } from '@iptvnator/ui/state';
import { EditorActionBarComponent } from '../action-bar/editor-action-bar.component';
import { EditorBoardComponent } from '../board/editor-board.component';
import {
    ChannelListUnsupportedError,
    type EditorChannel,
} from '../catalog/channel-editor-catalog.model';
import { observePersonalScope } from '@iptvnator/services/profiles/active-scope';
import { ChannelEditorCatalogService } from '../catalog/channel-editor-catalog.service';
import { EditorDetailsComponent } from '../details/editor-details.component';
import { EditorListComponent } from '../list/editor-list.component';
import { EditorRailComponent } from '../rail/editor-rail.component';
import { ACTIVE_ROW_ID } from '../row/editor-row.component';
import {
    ChannelEditorView,
    type EditorFilter,
} from '../state/channel-editor-view';
import { ChannelEditorStore } from '../state/channel-editor.store';
import { EditorToolbarComponent } from '../toolbar/editor-toolbar.component';
import { editorKeyAction, type EditorKeyAction } from './editor-keys';

/** Below this width a side panel covers the channels instead. */
const isWide = (name: 'laptop' | 'desktop') =>
    viewportMediaQuery(widthAbove(name))?.matches ?? true;

/** `/workspace/sources/:sourceId/channels`: every live channel of a source. */
@Component({
    selector: 'app-channel-editor-page',
    imports: [
        EditorActionBarComponent,
        EditorBoardComponent,
        EditorDetailsComponent,
        EditorListComponent,
        EditorRailComponent,
        EditorToolbarComponent,
        MatButtonModule,
        MatProgressBarModule,
        StateViewComponent,
        TranslatePipe,
    ],
    templateUrl: './channel-editor-page.component.html',
    styleUrl: './channel-editor-page.component.scss',
    changeDetection: ChangeDetectionStrategy.OnPush,
    providers: [ChannelEditorStore, ChannelEditorView],
    // On the document: a button that goes away with its own click, such as
    // the last Undo, leaves the focus on the body.
    host: { '(document:keydown)': 'onKeydown($event)' },
})
export class ChannelEditorPageComponent {
    private readonly back = inject(WorkspaceBackNavigationService);
    private readonly catalogs = inject(ChannelEditorCatalogService);
    private readonly folders = inject(FavoriteFolderDialogs);
    private readonly locks = inject(ParentalLockService);
    protected readonly store = inject(ChannelEditorStore);
    protected readonly view = inject(ChannelEditorView);

    readonly sourceId = input.required<string>();
    /** Query parameters: where to start. */
    readonly category = input<string>();
    readonly filter = input<string>();

    private openedId: string | null = null;
    private openedScope = observePersonalScope();
    private readonly listbox = viewChild<ElementRef<HTMLElement>>('listbox');
    private readonly toolbar = viewChild(EditorToolbarComponent);
    private readonly board = viewChild(EditorBoardComponent);
    private readonly list = viewChild(EditorListComponent);

    protected readonly categoriesOpen = signal(isWide('laptop'));
    protected readonly detailsOpen = signal(isWide('desktop'));
    protected readonly activeRowId = computed(() =>
        this.view.active() ? ACTIVE_ROW_ID : null
    );

    // Two profiles with identical lock states can select different groups.
    protected readonly catalog = resource({
        params: () => ({
            id: this.sourceId(),
            lock: this.locks.version(),
            scope: observePersonalScope(),
        }),
        loader: async ({ params, abortSignal }) => {
            // A second load must not read what is still being saved.
            await this.store.settled();
            return this.catalogs.load(params.id, abortSignal);
        },
    });
    protected readonly isUnsupported = computed(
        () => this.catalog.error() instanceof ChannelListUnsupportedError
    );
    /** A portal sends its channels page by page, which can take a while. */
    protected readonly progress = this.catalogs.progress;
    protected readonly hasNoMatches = computed(
        () => this.view.isNarrowed() && this.view.shown().length === 0
    );

    constructor() {
        registerWorkspaceBack({ run: () => this.close() });
        effect(() => {
            const catalog = this.catalog.hasValue()
                ? this.catalog.value()
                : null;
            untracked(() => {
                if (!catalog) {
                    this.store.catalog.set(null);
                    return;
                }
                this.store.open(catalog);
                this.view.clearSelection();
                // Another source starts unfiltered; a reload of this one
                // keeps the search.
                const scope = observePersonalScope();
                const isReload =
                    this.openedId === this.sourceId() &&
                    this.openedScope === scope;
                this.view.rebaseActive(isReload ? catalog.channels : []);
                if (!isReload) {
                    this.openedId = this.sourceId();
                    this.openedScope = scope;
                    this.view.clearNarrowing();
                    this.view.resetFolds();
                }
                this.applyStart();
            });
        });
    }

    protected close(): void {
        this.back.back(() => ['/workspace', 'sources']);
    }

    protected async addToFolder(
        channels: readonly EditorChannel[]
    ): Promise<void> {
        const catalog = this.store.catalog();
        const items = channels
            .map((channel) => catalog?.toFavorite(channel) ?? null)
            .filter((item) => item !== null);
        if (await this.folders.move(items, { add: true }))
            window.dispatchEvent(new Event('iptvnator-favorites-changed'));
        this.focusChannels();
    }

    protected openCategory(key: string): void {
        if (!isWide('laptop')) this.categoriesOpen.set(false);
        this.board()?.reveal(key);
        this.list()?.reveal(key);
    }

    protected toggleAllFolded(): void {
        this.list()?.toggleAllFolded();
    }

    protected focusChannels(): void {
        if (!this.view.active()) this.view.move('down', false);
        this.listbox()?.nativeElement.focus();
    }

    /**
     * Scrollers and row buttons take the focus on a click but hold no
     * keyboard position, so it goes to the listbox around them.
     */
    protected onChannelsFocus(event: FocusEvent): void {
        const listbox = this.listbox()?.nativeElement;
        if (
            event.target !== listbox &&
            (event.target as HTMLElement).tabIndex < 0
        )
            listbox?.focus({ preventScroll: true });
    }

    protected onKeydown(event: KeyboardEvent): void {
        // A dialog or a menu over the page has its own keys.
        const target = event.target as Element;
        if (target.closest('.cdk-overlay-container')) return;
        const action = editorKeyAction(
            event,
            this.listbox()?.nativeElement === target
        );
        if (!action || !this.store.catalog()) return;
        if (this.run(action)) event.preventDefault();
    }

    /** False when there was nothing to do, so the key keeps its meaning. */
    private run(action: EditorKeyAction): boolean {
        switch (action.kind) {
            case 'move':
                this.view.move(action.step, action.extend);
                return true;
            case 'search':
                this.toolbar()?.focusSearch();
                return true;
            case 'undo':
                this.store.undo();
                return true;
            case 'select-all':
                this.view.selectShown();
                return true;
            case 'select':
                return this.withActive((channel) => this.view.toggle(channel));
            case 'visibility':
                return this.withActive((channel) =>
                    this.store.setHidden(
                        this.view.targets(),
                        !this.store.isHidden()(channel)
                    )
                );
            case 'escape':
                return this.stepBack();
        }
    }

    private withActive(run: (channel: EditorChannel) => void): boolean {
        const channel = this.view.active();
        if (channel) run(channel);
        return channel !== null;
    }

    private stepBack(): boolean {
        if (this.categoriesOpen() && !isWide('laptop')) {
            this.categoriesOpen.set(false);
        } else if (this.detailsOpen() && !isWide('desktop')) {
            this.detailsOpen.set(false);
        } else if (this.view.selection().size > 0) {
            this.view.clearSelection();
        } else if (this.view.isNarrowed()) {
            this.view.clearNarrowing();
        } else {
            return false;
        }
        return true;
    }

    private applyStart(): void {
        const filter = this.filter();
        if (filter === 'new' || filter === 'hidden')
            this.view.filter.set(filter satisfies EditorFilter);
        const category = this.category();
        if (category === undefined) return;
        // The board renders with the catalog, so it exists one frame later.
        requestAnimationFrame(() => this.openCategory(category));
    }
}
