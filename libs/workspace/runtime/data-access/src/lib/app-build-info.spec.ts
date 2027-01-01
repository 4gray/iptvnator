import { TestBed } from '@angular/core/testing';
import { APP_BUILD_INFO, type AppBuildInfo } from './app-build-info';

describe('APP_BUILD_INFO', () => {
    it('hands libraries the values the app provides', () => {
        const buildInfo: AppBuildInfo = {
            commit: 'abc1234',
            serviceWorkerEnabled: () => true,
        };
        TestBed.configureTestingModule({
            providers: [{ provide: APP_BUILD_INFO, useValue: buildInfo }],
        });

        expect(TestBed.inject(APP_BUILD_INFO)).toBe(buildInfo);
        expect(String(APP_BUILD_INFO)).toContain('APP_BUILD_INFO');
    });
});
