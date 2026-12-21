import {
    ChangeDetectionStrategy,
    Component,
    input,
    signal,
} from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { By } from '@angular/platform-browser';
import { PlaylistContextFacade } from '@iptvnator/playlist/shared/util';
import { ChannelListContainerComponent } from '@iptvnator/ui/components';
import { SidebarComponent } from './sidebar.component';

@Component({
    selector: 'app-channel-list-container',
    template: '',
    changeDetection: ChangeDetectionStrategy.OnPush,
})
class StubChannelListContainerComponent {
    readonly channelList = input<unknown[]>([]);
    readonly channelsLoading = input(false);
    readonly activeView = input('all');
    readonly pageHeading = input(true);
    readonly recentItems = input<unknown[]>([]);
    readonly sidebarWidth = input<number | null>(null);
}

describe('SidebarComponent', () => {
    function render(pageHeading?: boolean) {
        TestBed.configureTestingModule({
            imports: [SidebarComponent],
            providers: [
                {
                    provide: PlaylistContextFacade,
                    useValue: { activePlaylist: signal(null) },
                },
            ],
        }).overrideComponent(SidebarComponent, {
            remove: { imports: [ChannelListContainerComponent] },
            add: { imports: [StubChannelListContainerComponent] },
        });
        const fixture = TestBed.createComponent(SidebarComponent);
        if (pageHeading !== undefined) {
            fixture.componentRef.setInput('pageHeading', pageHeading);
        }
        fixture.detectChanges();
        return fixture.debugElement.query(
            By.directive(StubChannelListContainerComponent)
        ).componentInstance as StubChannelListContainerComponent;
    }

    it('lets the channel list name the page by default', () => {
        expect(render().pageHeading()).toBe(true);
    });

    it('passes a page heading opt-out to the channel list', () => {
        expect(render(false).pageHeading()).toBe(false);
    });
});
