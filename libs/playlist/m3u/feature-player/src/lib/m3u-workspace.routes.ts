import { Route } from '@angular/router';
import { prepareM3uFavoriteEdits } from '@iptvnator/m3u-state';
import { M3uCollectionRouteComponent } from './m3u-collection-route/m3u-collection-route.component';
import { provideM3uWorkspaceRouteSession } from './m3u-workspace-route-session.service';
import { VideoPlayerComponent } from './video-player/video-player.component';

export function createM3uWorkspaceRoutes(): Route[] {
    return [
        {
            path: '',
            pathMatch: 'full',
            redirectTo: 'all',
        },
        {
            path: '',
            providers: provideM3uWorkspaceRouteSession(),
            children: [
                {
                    path: 'favorites',
                    component: M3uCollectionRouteComponent,
                    data: {
                        mode: 'favorites',
                        portalType: 'm3u',
                        defaultScope: 'playlist',
                    },
                },
                {
                    path: 'recent',
                    component: M3uCollectionRouteComponent,
                    data: {
                        mode: 'recent',
                        portalType: 'm3u',
                        defaultScope: 'playlist',
                    },
                },
                {
                    path: ':view',
                    resolve: { favoriteEditsReady: prepareM3uFavoriteEdits },
                    component: VideoPlayerComponent,
                },
            ],
        },
    ];
}
