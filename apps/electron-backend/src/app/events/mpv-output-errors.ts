import type { ChildProcess } from 'child_process';
import { playerHttpStatus } from './external-player-http-status';
import {
    externalPlayerSessions,
    sendPlayerErrorNotification,
    traceExternalPlayer,
} from './external-player-runtime';
import { createLogger, redactSensitiveData } from '@iptvnator/shared/logging';

const logger = createLogger('MPV');

export function markMpvExitFailure(sessionId: string, code: number): void {
    const message = `MPV player closed unexpectedly (exit code: ${code})`;
    logger.error(message);
    sendPlayerErrorNotification('MPV', message, 'closed-unexpectedly');
    externalPlayerSessions.markError(sessionId, message, {
        code: 'closed-unexpectedly',
    });
}

function shouldIgnoreMpvStdoutLine(line: string): boolean {
    return /^(\(Paused\)\s*)?AV:\s/.test(line);
}

// Each pipe can split a URL anywhere, including inside a credential or UTF-8 character.
const MAX_LINE_CHARS = 16 * 1024;

function readMpvLines(
    stream: ChildProcess['stdout'],
    report: (line: string) => void
): void {
    if (!stream) return;
    let pending = '';
    let discard = false;
    function finishLine() {
        const line = pending.trim();
        pending = '';
        discard = false;
        if (line) report(String(redactSensitiveData(line)));
    }

    stream.setEncoding('utf8');
    stream.on('data', (chunk: string) => {
        const parts = chunk.split(/[\r\n]/);
        for (const [index, part] of parts.entries()) {
            if (index > 0) finishLine();
            if (discard) continue;
            if (pending.length + part.length > MAX_LINE_CHARS) {
                // A tail without its URL prefix cannot be safely redacted.
                pending = '';
                discard = true;
            } else {
                pending += part;
            }
        }
    });
    stream.once('end', finishLine);
}

function isMpvError(output: string): boolean {
    if (output.startsWith('Playing:')) return false;
    return (
        output.includes('Failed to open') ||
        output.includes('Error opening') ||
        output.includes('Protocol not found') ||
        output.includes('Connection refused') ||
        output.includes('error') ||
        playerHttpStatus(output) !== undefined
    );
}

export function attachMpvOutputHandlers(proc: ChildProcess): void {
    readMpvLines(proc.stdout, (output) => {
        if (shouldIgnoreMpvStdoutLine(output)) return;
        traceExternalPlayer('mpv stdout', { output });
        if (isMpvError(output)) {
            logger.error('ERROR from stdout:', output);
            sendPlayerErrorNotification('MPV', output);
        }
    });

    readMpvLines(proc.stderr, (output) => {
        logger.error('stderr:', output);
        if (
            isMpvError(output) ||
            output.includes('Exiting... (Errors when loading file)')
        ) {
            logger.error('ERROR:', output);
            sendPlayerErrorNotification('MPV', output);
        }
    });
}
