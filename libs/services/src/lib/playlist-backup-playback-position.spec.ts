import {
    localBackupPosition,
    normalizeBackupPosition,
} from './playlist-backup-playback-position';
import type { PlaybackPositionData } from '@iptvnator/shared/interfaces';

it.each([localBackupPosition, normalizeBackupPosition])(
    'keeps resume progress but strips native launch ownership at the backup boundary (%#)',
    (convert) => {
        const position: PlaybackPositionData = {
            playlistId: 'synthetic-source',
            contentXtreamId: 7,
            contentType: 'vod',
            positionSeconds: 30,
            personalScope: 'profile:11111111-1111-4111-8111-111111111111',
        };
        const snapshot = convert(position, 'synthetic-source');
        expect(snapshot.positionSeconds).toBe(30);
        expect(snapshot).not.toHaveProperty('personalScope');
        expect(position.personalScope).toBeDefined();
    }
);
