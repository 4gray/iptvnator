/**
 * Everything the couch mode runs once it is switched on. Imported on demand, so
 * the application's initial download does not carry it.
 */
import {
    CouchController,
    CouchTvShell,
    OPEN_OVERLAY,
} from './couch-controller';
import { CouchDetailFocus } from './couch-detail';
import { requestSeek } from './couch-seek';
import { CouchSelection } from './couch-selection';

/** Starts the remote's keys on this document; returns how to stop them. */
export function startCouchRuntime(doc: Document): () => void {
    const view = doc.defaultView as
        (Window & { __tvShell?: CouchTvShell }) | null;
    const controller = new CouchController(
        doc,
        new CouchSelection(doc),
        (seconds) => requestSeek(doc, seconds),
        () => view?.__tvShell
    );
    const detail = new CouchDetailFocus(
        doc,
        () => !doc.querySelector(OPEN_OVERLAY)
    );
    controller.attach();
    detail.attach();
    return () => {
        controller.detach();
        detail.detach();
    };
}
