import { EnvironmentInjector } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ProfileSwitchService } from './profile-switch.service';
import { loadProfileSwitch } from './profiles-runtime.providers';

describe('loadProfileSwitch', () => {
    afterEach(() => TestBed.resetTestingModule());

    it('loads the switch on demand and returns the injector instance', async () => {
        const profileSwitch = { apply: jest.fn() };
        TestBed.configureTestingModule({
            providers: [
                { provide: ProfileSwitchService, useValue: profileSwitch },
            ],
        });
        await expect(
            loadProfileSwitch(TestBed.inject(EnvironmentInjector))
        ).resolves.toBe(profileSwitch);
    });
});
