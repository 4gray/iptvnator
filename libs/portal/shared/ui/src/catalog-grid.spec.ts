import * as catalogGrid from './catalog-grid';
import { GridListComponent } from './lib/components/grid-list/grid-list.component';
import { InfiniteScrollDirective } from './lib/directives/infinite-scroll.directive';

it('exposes only the catalog grid and its scroll directive', () => {
    expect(Object.keys(catalogGrid).sort()).toEqual([
        'GridListComponent',
        'InfiniteScrollDirective',
    ]);
    expect(catalogGrid.GridListComponent).toBe(GridListComponent);
    expect(catalogGrid.InfiniteScrollDirective).toBe(InfiniteScrollDirective);
});
