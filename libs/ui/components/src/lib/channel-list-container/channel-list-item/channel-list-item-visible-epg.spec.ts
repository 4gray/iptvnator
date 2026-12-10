import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { EpgProgrammeDialogService } from '@iptvnator/ui/epg';
import { VisibleEpgKeys } from '../visible-epg-keys';
import { ChannelListItemComponent } from './channel-list-item.component';

describe('ChannelListItemComponent rendered EPG key', () => {
    let fixture: ComponentFixture<ChannelListItemComponent>;
    let keys: VisibleEpgKeys;

    beforeEach(async () => {
        keys = new VisibleEpgKeys();
        await TestBed.configureTestingModule({
            imports: [
                ChannelListItemComponent,
                NoopAnimationsModule,
                TranslateModule.forRoot(),
            ],
            providers: [
                { provide: EpgProgrammeDialogService, useValue: {} },
                { provide: VisibleEpgKeys, useValue: keys },
            ],
        }).compileComponents();
        fixture = TestBed.createComponent(ChannelListItemComponent);
    });

    it('registers its key while it exists and follows a recycled row', () => {
        fixture.componentRef.setInput('epgLookupKey', 'guide-news');
        fixture.detectChanges();
        expect(keys.keys()).toEqual(['guide-news']);

        // A virtual viewport reuses the row for another channel.
        fixture.componentRef.setInput('epgLookupKey', 'guide-sport');
        fixture.detectChanges();
        expect(keys.keys()).toEqual(['guide-sport']);

        fixture.destroy();
        expect(keys.keys()).toEqual([]);
    });

    it('registers nothing without a key', () => {
        fixture.detectChanges();
        expect(keys.keys()).toEqual([]);
    });
});
