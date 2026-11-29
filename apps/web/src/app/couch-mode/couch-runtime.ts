/**
 * Everything the couch mode runs once it is switched on. Imported on demand, so
 * the application's initial download does not carry it.
 */
import { CouchController, CouchTvShell } from './couch-controller';
import { CouchSeek } from './couch-seek';
import { CouchSelection } from './couch-selection';

/** Starts the remote's keys on this document; returns how to stop them. */
export function startCouchRuntime(doc: Document): () => void {
    const view = doc.defaultView as
        (Window & { __tvShell?: CouchTvShell }) | null;
    const controller = new CouchController(
        doc,
        new CouchSelection(doc),
        new CouchSeek(doc, view?.electron),
        () => view?.__tvShell
    );
    controller.attach();
    return () => controller.detach();
}
