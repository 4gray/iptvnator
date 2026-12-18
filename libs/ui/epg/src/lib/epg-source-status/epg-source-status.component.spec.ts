import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import {
    EpgProgressService,
    EpgRuntimeBridgeService,
} from '@iptvnator/epg/data-access';
import { EpgSourceStatusComponent } from './epg-source-status.component';

/** Writable double for the bridge's read-only capability getters. */
type EpgBridgeStub = {
    -readonly [K in keyof EpgRuntimeBridgeService]?: EpgRuntimeBridgeService[K];
};

describe('EpgSourceStatusComponent', () => {
    let fixture: ComponentFixture<EpgSourceStatusComponent>;
    let component: EpgSourceStatusComponent;
    let epgBridge: EpgBridgeStub;
    const imports = signal<Array<{ url: string; status: string }>>([]);

    beforeEach(async () => {
        epgBridge = {
            checkFreshness: jest.fn().mockResolvedValue({
                freshUrls: ['https://example.com/epg.xml'],
                staleUrls: [],
                oldestProgrammeStartByUrl: {
                    'https://example.com/epg.xml': '2026-11-25T10:00:00.000Z',
                },
            }),
            supportsSourceFreshness: false,
        };
        imports.set([]);

        await TestBed.configureTestingModule({
            imports: [EpgSourceStatusComponent, TranslateModule.forRoot()],
            providers: [
                {
                    provide: EpgProgressService,
                    useValue: { imports },
                },
                {
                    provide: EpgRuntimeBridgeService,
                    useValue: epgBridge,
                },
            ],
        }).compileComponents();
    });

    afterEach(() => {
        fixture?.destroy();
    });

    function createComponent(url = 'https://example.com/epg.xml'): void {
        fixture = TestBed.createComponent(EpgSourceStatusComponent);
        component = fixture.componentInstance;
        fixture.componentRef.setInput('url', url);
    }

    it('does not check source freshness when the EPG bridge cannot check freshness', async () => {
        createComponent();

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).not.toHaveBeenCalled();
        expect(component.status()).toBe('unknown');
    });

    it('loads source freshness through the EPG runtime bridge', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12, true);
        expect(component.status()).toBe('fresh');
    });

    it('shows the oldest retained programme day reported for the source', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBe(
            '2026-11-25T10:00:00.000Z'
        );
        expect(
            fixture.nativeElement.querySelector('.status--archive')
        ).not.toBeNull();
    });

    it('hides the archive badge when no programme is retained', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        (epgBridge.checkFreshness as jest.Mock).mockResolvedValue({
            freshUrls: [url],
            staleUrls: [],
            oldestProgrammeStartByUrl: {},
        });
        createComponent(url);

        fixture.detectChanges();
        await fixture.whenStable();
        fixture.detectChanges();

        expect(component.oldestProgrammeStart()).toBeNull();
        expect(
            fixture.nativeElement.querySelector('.status--archive')
        ).toBeNull();
    });

    it('reloads the oldest retained programme when an import completes', async () => {
        const url = 'https://example.com/epg.xml';
        epgBridge.supportsSourceFreshness = true;
        createComponent(url);
        fixture.detectChanges();
        await fixture.whenStable();
        (epgBridge.checkFreshness as jest.Mock).mockClear();
        imports.set([{ url, status: 'complete' }]);

        fixture.detectChanges();
        await fixture.whenStable();

        expect(epgBridge.checkFreshness).toHaveBeenCalledWith([url], 12, true);
    });
});
