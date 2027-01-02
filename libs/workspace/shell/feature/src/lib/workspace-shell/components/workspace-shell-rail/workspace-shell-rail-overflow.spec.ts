import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MatDivider } from '@angular/material/divider';
import { MatIcon } from '@angular/material/icon';
import { MatMenu, MatMenuItem, MatMenuTrigger } from '@angular/material/menu';
import { MatTooltip } from '@angular/material/tooltip';
import { provideRouter, RouterLink } from '@angular/router';
import { TranslatePipe, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { PortalRailLink } from '@iptvnator/portal/shared/util';
import { WorkspaceShellRailComponent } from './workspace-shell-rail.component';

@Component({
    selector: 'app-workspace-shell-rail-links',
    template: `@for (link of links(); track link.icon) {
        <a class="portal-rail-link" href="#" [attr.data-icon]="link.icon"></a>
    }`,
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: true,
})
class RailLinksStubComponent {
    readonly label = input<string>();
    readonly links = input<PortalRailLink[]>([]);
    readonly selectedSection = input<string | null>(null);
    readonly activeClass = input('active');
    readonly labelled = input(false);
}

const link = (icon: string, yields = false): PortalRailLink => ({
    icon,
    tooltip: icon,
    path: ['/workspace', icon],
    yields,
});

/**
 * jsdom lays nothing out, so the spec is the layout: 46px for a link or the
 * menu's trigger, 11px for the tools group's divider and its margins, and a footer
 * at the bottom of a rail `height` tall.
 */
const SLOT = 46;
const TOOLS_CHROME = 11;
const FOOTER = 60;

describe('WorkspaceShellRailComponent overflow menu', () => {
    let fixture: ComponentFixture<WorkspaceShellRailComponent>;
    let host: HTMLElement;
    let height: number;
    let styles: HTMLStyleElement;
    let resized: () => void;
    const observed: Element[] = [];
    const originalObserver = globalThis.ResizeObserver;
    const originalHeight = Object.getOwnPropertyDescriptor(
        HTMLElement.prototype,
        'offsetHeight'
    );

    const shownIcons = () =>
        Array.from(host.querySelectorAll('.portal-rail-link')).map((element) =>
            element.getAttribute('data-icon')
        );
    const more = () => host.querySelector<HTMLElement>('.rail-overflow');
    const settle = async () => {
        for (let pass = 0; pass < 4; pass++) {
            fixture.detectChanges();
            await fixture.whenStable();
        }
    };
    /** Height of everything above the footer. */
    const contentHeight = () =>
        SLOT *
            host.querySelectorAll('.portal-rail-link, .rail-overflow').length +
        (host.querySelector('.rail-divider') ? TOOLS_CHROME : 0);
    const resize = async (next: number) => {
        height = next;
        resized();
        await settle();
    };

    beforeEach(async () => {
        height = 900;
        observed.length = 0;
        globalThis.ResizeObserver = class {
            constructor(callback: () => void) {
                resized = callback;
            }
            observe(element: Element) {
                observed.push(element);
            }
            disconnect() {
                observed.length = 0;
            }
            unobserve() {
                /* not used */
            }
        } as unknown as typeof ResizeObserver;
        Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
            configurable: true,
            get(this: HTMLElement) {
                return this.classList.contains('portal-rail-link') ? SLOT : 1;
            },
        });

        await TestBed.configureTestingModule({
            imports: [WorkspaceShellRailComponent],
            providers: [
                provideRouter([]),
                {
                    provide: TranslateService,
                    useValue: {
                        instant: (key: string) => key,
                        get: (key: string) => of(key),
                        stream: (key: string) => of(key),
                        onLangChange: of(null),
                        onTranslationChange: of(null),
                        onDefaultLangChange: of(null),
                        currentLang: 'en',
                        defaultLang: 'en',
                    },
                },
            ],
        })
            .overrideComponent(WorkspaceShellRailComponent, {
                set: {
                    imports: [
                        MatDivider,
                        MatIcon,
                        MatMenu,
                        MatMenuItem,
                        MatMenuTrigger,
                        MatTooltip,
                        RailLinksStubComponent,
                        RouterLink,
                        TranslatePipe,
                    ],
                },
            })
            .compileComponents();

        fixture = TestBed.createComponent(WorkspaceShellRailComponent);
        host = fixture.nativeElement;
        document.body.appendChild(host);
        styles = document.createElement('style');
        styles.textContent =
            '.rail-divider { margin-top: 5px; margin-bottom: 5px; }';
        document.head.appendChild(styles);
        fixture.componentRef.setInput('workspaceLinks', [
            link('dashboard'),
            link('explore', true),
            link('sports', true),
        ]);
        fixture.componentRef.setInput('primaryContextLinks', [link('movie')]);
        fixture.componentRef.setInput('secondaryContextLinks', [
            link('recent'),
            link('search'),
        ]);
        fixture.detectChanges();

        const rail = host.querySelector<HTMLElement>('.app-rail');
        const footer = host.querySelector<HTMLElement>('.rail-footer');
        if (!rail || !footer) throw new Error('The rail did not render.');
        Object.defineProperty(rail, 'clientHeight', { get: () => height });
        Object.defineProperty(rail, 'scrollHeight', {
            get: () => Math.max(height, contentHeight() + FOOTER),
        });
        const layout = Element.prototype.getBoundingClientRect;
        jest.spyOn(
            Element.prototype,
            'getBoundingClientRect'
        ).mockImplementation(function (this: Element) {
            const footerTop = Math.max(height - FOOTER, contentHeight());
            if (this === footer) {
                return {
                    top: footerTop,
                    bottom: footerTop + FOOTER,
                } as DOMRect;
            }
            return this.nextElementSibling === footer ||
                this.classList.contains('rail-overflow')
                ? ({ top: 0, bottom: contentHeight() } as DOMRect)
                : layout.call(this);
        });
        await settle();
    });

    afterEach(() => {
        host.remove();
        styles.remove();
        jest.restoreAllMocks();
        globalThis.ResizeObserver = originalObserver;
        if (originalHeight) {
            Object.defineProperty(
                HTMLElement.prototype,
                'offsetHeight',
                originalHeight
            );
        }
    });

    it('keeps every link in the rail while they fit', () => {
        expect(more()).toBeNull();
        expect(shownIcons()).toEqual([
            'dashboard',
            'explore',
            'sports',
            'movie',
            'recent',
            'search',
        ]);
    });

    it('moves the Labs pages first, then the source tools', async () => {
        // Six links, the tools chrome and the footer need 347px.
        await resize(330);
        expect(more()).not.toBeNull();
        expect(shownIcons()).toEqual([
            'dashboard',
            'movie',
            'recent',
            'search',
        ]);

        await resize(250);
        expect(shownIcons()).toEqual(['dashboard', 'movie']);
        // The tools group left with its divider.
        expect(host.querySelector('.rail-divider')).toBeNull();
    });

    it('takes the links back when the rail has the room', async () => {
        await resize(250);
        expect(shownIcons()).toEqual(['dashboard', 'movie']);

        await resize(300);
        expect(shownIcons()).toEqual(['dashboard', 'movie', 'recent']);

        await resize(900);
        expect(more()).toBeNull();
        expect(shownIcons()).toHaveLength(6);
    });

    it('settles at every height around the point where links stop fitting', async () => {
        // Down to the height that holds the links that never move.
        for (let next = 380; next >= 200; next--) {
            await resize(next);
            const before = shownIcons();
            await settle();
            expect(shownIcons()).toEqual(before);
            expect(contentHeight() + FOOTER).toBeLessThanOrEqual(next);
        }
    });

    it('measures again when the footer changes its size', () => {
        expect(observed).toEqual([
            host.querySelector('.app-rail'),
            host.querySelector('.rail-footer'),
        ]);
    });

    it('moves focus to the menu when the focused link leaves the rail', async () => {
        const sports = host.querySelector<HTMLElement>('[data-icon="sports"]');
        sports?.focus();
        expect(document.activeElement).toBe(sports);

        await resize(330);

        expect(document.activeElement).toBe(more());
    });
});
