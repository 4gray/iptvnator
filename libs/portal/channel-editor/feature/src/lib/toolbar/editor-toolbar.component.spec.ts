import { OverlayContainer } from '@angular/cdk/overlay';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ChannelVisibilityService } from '@iptvnator/m3u-state';
import { NotificationService } from '@iptvnator/services/notifications';
import { PHONE_VIEWPORT_QUERY } from '@iptvnator/ui/breakpoints';
import { TranslateModule } from '@ngx-translate/core';
import { ChannelEditorStore } from '../state/channel-editor.store';
import { ChannelEditorView } from '../state/channel-editor-view';
import { EditorToolbarComponent } from './editor-toolbar.component';

describe('EditorToolbarComponent', () => {
    let fixture: ComponentFixture<EditorToolbarComponent>;
    const originalMatchMedia = window.matchMedia;
    let phoneListener: (() => void) | undefined;
    let phone = false;
    const host = () => fixture.nativeElement as HTMLElement;
    const inHost = (id: string) =>
        host().querySelector<HTMLElement>(`[data-test-id="${id}"]`);
    const inMenu = (id: string) =>
        TestBed.inject(OverlayContainer)
            .getContainerElement()
            .querySelector<HTMLElement>(`[data-test-id="${id}"]`);
    const view = () => TestBed.inject(ChannelEditorView);

    async function open(onPhone: boolean) {
        phone = onPhone;
        fixture = TestBed.createComponent(EditorToolbarComponent);
        fixture.componentRef.setInput('categoriesOpen', false);
        fixture.componentRef.setInput('detailsOpen', false);
        await fixture.whenStable();
    }
    async function tap(element: HTMLElement | null) {
        expect(element).not.toBeNull();
        element?.click();
        await fixture.whenStable();
    }

    beforeEach(() => {
        phoneListener = undefined;
        window.matchMedia = ((query: string) => ({
            get matches() {
                return phone && query === PHONE_VIEWPORT_QUERY;
            },
            addEventListener: (_: string, listener: () => void) => {
                if (query === PHONE_VIEWPORT_QUERY) phoneListener = listener;
            },
            removeEventListener: () => {
                if (query === PHONE_VIEWPORT_QUERY) phoneListener = undefined;
            },
        })) as unknown as typeof window.matchMedia;
        TestBed.configureTestingModule({
            imports: [EditorToolbarComponent, TranslateModule.forRoot()],
            providers: [
                ChannelEditorStore,
                ChannelEditorView,
                { provide: ChannelVisibilityService, useValue: {} },
                { provide: NotificationService, useValue: {} },
            ],
        });
    });

    afterEach(() => {
        window.matchMedia = originalMatchMedia;
    });

    it('keeps its rows of controls in a wide window', async () => {
        await open(false);

        expect(inHost('channel-editor-filter-all')).not.toBeNull();
        expect(inHost('channel-editor-layout-board')).not.toBeNull();
        expect(inHost('channel-editor-categories')).not.toBeNull();
        expect(inHost('channel-editor-more-menu')).toBeNull();
    });

    it('folds the filter and the tools into two menus on a phone', async () => {
        await open(true);

        expect(inHost('channel-editor-search')).not.toBeNull();
        expect(inHost('channel-editor-filter-all')).toBeNull();
        expect(inHost('channel-editor-layout-board')).toBeNull();
        expect(inHost('channel-editor-categories')).toBeNull();

        // The filter button names the choice; its menu changes it.
        const filter = inHost('channel-editor-filter-menu');
        expect(filter?.textContent).toContain('WORKSPACE.SOURCES.ALL');
        await tap(filter);
        const hidden = inMenu('channel-editor-filter-hidden');
        expect(hidden?.getAttribute('aria-checked')).toBe('false');
        await tap(hidden);
        expect(view().filter()).toBe('hidden');
        expect(inHost('channel-editor-filter-menu')?.textContent).toContain(
            'CHANNEL_VISIBILITY.FILTER_HIDDEN'
        );
    });

    it('offers every tool by name in the phone menu', async () => {
        await open(true);
        const emitted: string[] = [];
        fixture.componentInstance.categoriesToggled.subscribe(() =>
            emitted.push('categories')
        );
        fixture.componentInstance.detailsToggled.subscribe(() =>
            emitted.push('details')
        );
        fixture.componentInstance.foldAllToggled.subscribe(() =>
            emitted.push('fold')
        );
        const more = () => tap(inHost('channel-editor-more-menu'));

        await more();
        expect(inMenu('channel-editor-select-menu')?.textContent).toContain(
            'CHANNEL_VISIBILITY.SELECT'
        );
        // A phone opens as the list: folding is offered, hidden categories
        // belong to the board.
        expect(inMenu('channel-editor-hidden-categories')).toBeNull();
        await tap(inMenu('channel-editor-fold-all'));
        await more();
        await tap(inMenu('channel-editor-categories'));
        await more();
        await tap(inMenu('channel-editor-details'));
        expect(emitted).toEqual(['fold', 'categories', 'details']);

        await more();
        expect(
            inMenu('channel-editor-layout-list')?.getAttribute('aria-checked')
        ).toBe('true');
        await tap(inMenu('channel-editor-layout-board'));
        expect(view().layout()).toBe('board');
        await more();
        const hiddenCategories = inMenu('channel-editor-hidden-categories');
        await tap(hiddenCategories);
        expect(view().showsHiddenCategories()).toBe(true);
    });

    it('follows the window across the phone width', async () => {
        await open(false);
        expect(inHost('channel-editor-more-menu')).toBeNull();

        phone = true;
        phoneListener?.();
        await fixture.whenStable();
        expect(inHost('channel-editor-more-menu')).not.toBeNull();

        fixture.destroy();
        expect(phoneListener).toBeUndefined();
    });
});
