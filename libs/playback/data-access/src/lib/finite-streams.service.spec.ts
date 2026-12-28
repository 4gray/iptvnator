import { TestBed } from '@angular/core/testing';
import { FiniteStreamsService } from './finite-streams.service';

describe('FiniteStreamsService', () => {
    const url = 'https://films.example/film/.m3u8';
    let service: FiniteStreamsService;

    beforeEach(() => {
        service = TestBed.inject(FiniteStreamsService);
    });

    it('remembers a stream with its length', () => {
        service.report(url, 734);

        expect(service.durationOf(url)).toBe(734);
        expect(service.durationOf('https://films.example/other')).toBeNull();
        expect(service.durationOf(undefined)).toBeNull();
    });

    it.each([Infinity, NaN, 0, 30])(
        'ignores a length of %s seconds',
        (duration) => {
            service.report(url, duration);

            expect(service.durationOf(url)).toBeNull();
        }
    );

    it('forgets the oldest streams first', () => {
        for (let index = 0; index <= 500; index++) {
            service.report(`${url}?n=${index}`, 734);
        }

        expect(service.durationOf(`${url}?n=0`)).toBeNull();
        expect(service.durationOf(`${url}?n=500`)).toBe(734);
    });
});
