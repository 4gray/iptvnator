/**
 * Everything the couch mode runs once it is switched on. Imported on demand, so
 * the application's initial download does not carry it.
 */
import { CouchChannels } from './couch-channels';
import {
    CouchController,
    CouchTvShell,
    OPEN_OVERLAY,
} from './couch-controller';
import { CouchDetailFocus } from './couch-detail';
import { CouchResume } from './couch-resume';
import { requestSeek } from './couch-seek';
import { CouchSelection } from './couch-selection';
import { CouchStartFocus } from './couch-start';
import { CouchVoiceSearch } from './couch-voice';

export interface CouchOptions {
    /** Typed channel number = position in the live list + offset. */
    channelOffset: () => number;
    resumeLastChannel: boolean;
}

/** Starts the remote's keys on this document; returns how to stop them. */
export function startCouchRuntime(
    doc: Document,
    { channelOffset, resumeLastChannel }: CouchOptions
): () => void {
    const view = doc.defaultView as
        (Window & { __tvShell?: CouchTvShell }) | null;
    const selection = new CouchSelection(doc);
    const controller = new CouchController(
        doc,
        selection,
        (seconds) => requestSeek(doc, seconds),
        () => view?.__tvShell,
        new CouchChannels(
            doc,
            (request) => void view?.electron?.tuneCouchChannel?.(request),
            channelOffset
        )
    );
    const detail = new CouchDetailFocus(
        doc,
        () => !doc.querySelector(OPEN_OVERLAY)
    );
    // First: the controller stops the keys it takes from going any further.
    detail.attach();
    controller.attach();
    const resume = new CouchResume(doc);
    const startFocus = new CouchStartFocus(doc);
    let stopped = false;
    // The side menu takes the selection as soon as it shows, so it does not
    // stay on the window's own buttons, and again if resuming opens another
    // section.
    const resumed = resumeLastChannel ? resume.start() : null;
    startFocus.start();
    void resumed?.then((free) => {
        if (free && !stopped) startFocus.start();
    });
    // On Windows the application reads the keys the page cannot take: Home,
    // which it reserves, and the voice button.
    const electron = view?.electron;
    const stopHome = electron?.onCouchHomePressed?.(() => {
        resume.cancel();
        startFocus.cancel();
        detail.release();
        controller.pressHome();
    });
    const voice = new CouchVoiceSearch(
        doc,
        () => void electron?.startCouchDictation?.()
    );
    const stopVoice = electron?.onCouchVoicePressed?.(() => {
        resume.cancel();
        startFocus.cancel();
        void voice.run();
    });
    void electron?.setCouchModeActive?.(true);
    return () => {
        stopHome?.();
        stopVoice?.();
        resume.stop();
        stopped = true;
        startFocus.cancel();
        void electron?.setCouchModeActive?.(false);
        controller.detach();
        detail.detach();
    };
}
