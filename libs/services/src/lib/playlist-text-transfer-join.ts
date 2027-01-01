/**
 * The two-part playlist read (`readAppPlaylist`) and the playlist save as
 * text (`writeAppPlaylist`), in a file of their own so that they load with
 * the first playlist read or save instead of with the app.
 */
export {
    readAppPlaylist,
    writeAppPlaylist,
} from '@iptvnator/shared/interfaces';
