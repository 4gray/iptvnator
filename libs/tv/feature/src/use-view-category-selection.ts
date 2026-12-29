import { useEffect } from 'preact/hooks';
import {
    DEFAULT_PERSONAL_SCOPE,
    type PersonalScope,
} from '@iptvnator/shared/interfaces/profiles';
import type { UserData } from '@iptvnator/tv/util';
import { useCategorySelection } from './use-category-selection';
import type { useNotice } from './use-notice';
import type { firstRoute } from './navigation';
export function useViewCategorySelection(
    data: UserData,
    scope: PersonalScope | undefined,
    connectionKey: string,
    owns: () => boolean,
    playing: boolean,
    route: ReturnType<typeof firstRoute>,
    setRoute: (
        update: (
            previous: ReturnType<typeof firstRoute>
        ) => ReturnType<typeof firstRoute>
    ) => void,
    {
        setError,
        clearError,
    }: Pick<ReturnType<typeof useNotice>, 'setError' | 'clearError'>
) {
    const categorySelection = useCategorySelection(
        data.sources.find((s) => s.id === data.activeId),
        data.library,
        scope ?? DEFAULT_PERSONAL_SCOPE,
        connectionKey,
        owns,
        playing,
        route.view
    );
    useEffect(() => {
        if (categorySelection.status === 'blocked')
            setError(
                'Category selections are unavailable. Reconnect or retry.',
                categorySelection.reload,
                'Retry category selections'
            );
        else if (categorySelection.status === 'stale')
            setError(
                'Using last verified category selections. Reconnect or retry to edit.',
                categorySelection.reload,
                'Retry category selections'
            );
        else clearError('Retry category selections');
    }, [categorySelection.status]);
    useEffect(() => {
        const current = categorySelection.projections[route.kind];
        if (route.category && current && !current.allows(route.category))
            setRoute((previous) => ({ ...previous, category: '', page: 0 }));
    }, [categorySelection.key, route.kind, route.category]);
    return categorySelection;
}
