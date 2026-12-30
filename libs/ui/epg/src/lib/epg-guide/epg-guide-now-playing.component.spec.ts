import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { EpgGuideNowPlayingComponent } from './epg-guide-now-playing.component';

describe('EpgGuideNowPlayingComponent', () => {
    let fixture: ComponentFixture<EpgGuideNowPlayingComponent>;

    const text = () => fixture.nativeElement.textContent as string;
    const buttons = () =>
        fixture.nativeElement.querySelectorAll('button').length;

    beforeEach(() => {
        TestBed.configureTestingModule({
            imports: [EpgGuideNowPlayingComponent, TranslateModule.forRoot()],
        });
        fixture = TestBed.createComponent(EpgGuideNowPlayingComponent);
        fixture.componentRef.setInput('channelName', 'Channel a');
        fixture.componentRef.setInput('program', null);
    });

    it('asks for a channel and offers only Close while nothing plays', () => {
        fixture.componentRef.setInput('idle', true);
        fixture.detectChanges();

        expect(text()).toContain('CHANNELS.SELECT_CHANNEL_TITLE');
        expect(text()).toContain('CHANNELS.SELECT_CHANNEL_HINT');
        expect(text()).not.toContain('EPG.GUIDE.NO_PROGRAMME_INFO');
        expect(buttons()).toBe(1);
    });

    it('names the channel and offers the collapse toggle once one plays', () => {
        fixture.detectChanges();

        expect(text()).toContain('Channel a');
        expect(text()).not.toContain('CHANNELS.SELECT_CHANNEL_TITLE');
        expect(buttons()).toBe(2);
    });
});
