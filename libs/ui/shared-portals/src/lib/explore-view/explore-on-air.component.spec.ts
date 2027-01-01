import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ExploreOnAirComponent } from './explore-on-air.component';

describe('ExploreOnAirComponent', () => {
    it.each(['zhtw', 'by', 'ary'])(
        'formats air times for the app language "%s"',
        (lang) => {
            TestBed.configureTestingModule({
                imports: [TranslateModule.forRoot()],
            });
            TestBed.inject(TranslateService).use(lang);
            const component = TestBed.runInInjectionContext(
                () => new ExploreOnAirComponent()
            );
            const startMs = Date.UTC(2031, 3, 2, 20);
            const airing = {
                title: 'Glass Harbour',
                startMs,
                stopMs: startMs + 3_600_000,
                channelName: 'Harbour One',
                channelIcon: null,
                stream: null,
            };

            expect(() => component.label(airing)).not.toThrow();
        }
    );
});
