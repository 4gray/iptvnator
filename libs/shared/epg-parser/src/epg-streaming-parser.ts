import { SaxesParser, type SaxesTagPlain } from 'saxes';
import type { ParsedChannel, ParsedIcon, ParsedProgram } from './epg-model';
import { readSimpleProgrammes } from './epg-simple-programme';
import { parseXmltvDate } from './time';

// Missing stops are valid (''). An invalid stop disqualifies a SAX row.
type PendingProgram = Omit<ParsedProgram, 'stop'> & {
    stop: string | undefined;
};

const PROGRAMME_END = '</programme>';

function readSystemValue({ attributes }: SaxesTagPlain) {
    return { system: attributes['system'] || '', value: '' };
}

function readIcon({ attributes }: SaxesTagPlain): ParsedIcon {
    return {
        src: attributes['src'] || '',
        width: attributes['width'] ? parseInt(attributes['width']) : undefined,
        height: attributes['height']
            ? parseInt(attributes['height'])
            : undefined,
    };
}

/**
 * Streaming EPG parser using SAX
 */
export class StreamingEpgParser {
    private parser: SaxesParser;
    private channels: ParsedChannel[] = [];
    private programs: ParsedProgram[] = [];
    private totalChannels = 0;
    private totalPrograms = 0;
    // Only count code units actually sent to SAX, including partial chunks.
    private saxLength = 0;
    private programmeEnd = -1;

    // Current element being parsed
    private currentChannel: ParsedChannel | null = null;
    private currentProgram: PendingProgram | null = null;
    private currentTextContent = '';
    private currentLang = '';

    // For nested elements
    private elementStack: string[] = [];

    constructor(
        private readonly onChannelsBatch: (channels: ParsedChannel[]) => void,
        private readonly onProgramsBatch: (programs: ParsedProgram[]) => void,
        private readonly onProgress: (
            channels: number,
            programs: number
        ) => void,
        private readonly channelBatchSize = 100,
        private readonly programBatchSize = 1000,
        private readonly maxBufferedPrograms = programBatchSize
    ) {
        this.parser = new SaxesParser();
        this.listenForOpeningTags();
        this.listenForContent();
    }

    // Bound both the number and size of provider-controlled timestamp keys.
    private readonly timestamps = new Map<string, string>();
    private readonly fastImport =
        process.env['IPTVNATOR_DISABLE_EPG_FAST_IMPORT'] !== '1';

    private timestamp(raw: string): string {
        if (!this.fastImport || raw.length > 64) return parseXmltvDate(raw);
        const cached = this.timestamps.get(raw);
        if (cached !== undefined) return cached;
        const value = parseXmltvDate(raw, this.fastImport);
        if (this.timestamps.size >= 4096) this.timestamps.clear();
        // A SAX attribute can be a slice that retains its whole XML chunk.
        // Copy only on a cache miss, preserving the original UTF-16 code units.
        const key = Buffer.from(raw, 'utf16le').toString('utf16le');
        this.timestamps.set(key, value);
        return value;
    }

    private listenForOpeningTags(): void {
        this.parser.on('opentag', (tag: SaxesTagPlain) => {
            this.elementStack.push(tag.name);
            this.currentTextContent = '';

            switch (tag.name) {
                case 'channel':
                    this.currentChannel = {
                        id: (tag.attributes['id'] as string) || '',
                        displayName: [],
                        icon: [],
                        url: [],
                    };
                    break;

                case 'programme': {
                    // XMLTV feeds typically emit all <channel> entries before
                    // the first <programme>. Flush any pending channel batch
                    // so downstream program consumers can resolve late-channel
                    // IDs immediately instead of dropping the first rows.
                    this.flushChannels();
                    const rawStop = tag.attributes['stop'];
                    const stop =
                        typeof rawStop === 'string' ? rawStop.trim() : '';
                    this.currentProgram = {
                        start: this.timestamp(
                            (tag.attributes['start'] as string) || ''
                        ),
                        stop: stop ? this.timestamp(stop) || undefined : '',
                        channel: (tag.attributes['channel'] as string) || '',
                        title: [],
                        desc: [],
                        category: [],
                        date: '',
                        episodeNum: [],
                        icon: [],
                        rating: [],
                    };
                    break;
                }

                case 'icon':
                    this.appendIcon(tag);
                    break;

                case 'display-name':
                case 'title':
                case 'desc':
                case 'category':
                    this.currentLang = (tag.attributes['lang'] as string) || '';
                    break;

                case 'rating':
                    this.currentProgram?.rating.push(readSystemValue(tag));
                    break;

                case 'episode-num':
                    this.currentProgram?.episodeNum.push(readSystemValue(tag));
                    break;
            }
        });
    }

    private appendIcon(tag: SaxesTagPlain): void {
        const target = this.currentChannel ?? this.currentProgram;
        if (target) target.icon.push(readIcon(tag));
    }

    private listenForContent(): void {
        const appendText = (text: string) => (this.currentTextContent += text);
        this.parser.on('text', appendText);
        // SAX reports CDATA sections separately from other text.
        this.parser.on('cdata', appendText);

        this.parser.on('closetag', (tag: SaxesTagPlain) => {
            const text = this.currentTextContent.trim();

            if (this.currentChannel) {
                switch (tag.name) {
                    case 'display-name':
                        this.currentChannel.displayName.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'url':
                        if (text) this.currentChannel.url.push(text);
                        break;
                    case 'channel':
                        this.channels.push(this.currentChannel);
                        this.totalChannels++;
                        this.currentChannel = null;

                        if (this.channels.length >= this.channelBatchSize) {
                            this.flushChannels();
                        }
                        break;
                }
            }

            if (this.currentProgram) {
                switch (tag.name) {
                    case 'title':
                        this.currentProgram.title.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'desc':
                        this.currentProgram.desc.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'category':
                        this.currentProgram.category.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'date':
                        this.currentProgram.date = text;
                        break;
                    case 'value':
                        if (
                            this.elementStack.includes('rating') &&
                            this.currentProgram.rating.length > 0
                        ) {
                            this.currentProgram.rating[
                                this.currentProgram.rating.length - 1
                            ].value = text;
                        }
                        break;
                    case 'episode-num':
                        if (this.currentProgram.episodeNum.length > 0) {
                            this.currentProgram.episodeNum[
                                this.currentProgram.episodeNum.length - 1
                            ].value = text;
                        }
                        break;
                    case 'programme':
                        this.acceptProgramme(this.currentProgram);
                        if (
                            this.elementStack.length === 2 &&
                            this.elementStack[0] === 'tv'
                        )
                            this.programmeEnd = this.parser.position;
                        this.currentProgram = null;
                        break;
                }
            }

            this.elementStack.pop();
            this.currentTextContent = '';
        });
    }

    private acceptProgramme(program: PendingProgram): void {
        if (program.start && program.stop !== undefined) {
            // Keep a full last batch until the next valid row so finish()
            // still reports progress at EOF, including exact multiples.
            if (this.programs.length === this.maxBufferedPrograms) {
                this.flushPrograms(false);
            }
            this.programs.push(program as ParsedProgram);
        }
        this.totalPrograms++;

        if (this.totalPrograms % this.programBatchSize === 0) {
            this.flushChannels();
            if (this.programs.length > 0) {
                this.flushPrograms();
            } else {
                this.onProgress(this.totalChannels, this.totalPrograms);
            }
        }
    }

    private flushChannels(): void {
        if (this.channels.length > 0) {
            this.onChannelsBatch([...this.channels]);
            this.channels = [];
            this.onProgress(this.totalChannels, this.totalPrograms);
        }
    }

    private flushPrograms(reportProgress = true): void {
        if (this.programs.length > 0) {
            const rows = this.programs;
            this.programs = [];
            this.onProgramsBatch(rows);
            if (reportProgress)
                this.onProgress(this.totalChannels, this.totalPrograms);
        }
    }

    // SAX reports errors relative to its own input. Skipped records contain
    // no surrogate pairs, so each UTF-16 unit advances the column by one.
    private advanceLocation(skipped: string): void {
        let lastBreak = 0;
        if (skipped.includes('\r')) {
            const breaks = /\r\n?|\n/g;
            while (breaks.test(skipped)) {
                this.parser.line++;
                lastBreak = breaks.lastIndex;
            }
        } else {
            let lf: number;
            while ((lf = skipped.indexOf('\n', lastBreak)) !== -1) {
                this.parser.line++;
                lastBreak = lf + 1;
            }
        }
        if (lastBreak) this.parser.column = 0;
        this.parser.column += skipped.length - lastBreak;
    }

    write(chunk: string): void {
        if (!this.fastImport) {
            this.parser.write(chunk);
            return;
        }
        let from = 0;
        let end: number;
        while ((end = chunk.indexOf(PROGRAMME_END, from)) !== -1) {
            end += PROGRAMME_END.length;
            this.parser.write(chunk.slice(from, end));
            this.saxLength += end - from;
            from = end;
            // The closing text may itself be inside a comment, CDATA or PI.
            if (
                this.programmeEnd !== this.saxLength ||
                (this.parser.xmlDecl.version ?? '1.0') !== '1.0'
            )
                continue;
            from = readSimpleProgrammes(
                chunk,
                from,
                (raw) => this.timestamp(raw),
                (program) => this.acceptProgramme(program)
            );
            if (from > end) this.advanceLocation(chunk.slice(end, from));
        }
        if (from < chunk.length) {
            this.parser.write(chunk.slice(from));
            this.saxLength += chunk.length - from;
        }
    }

    finish(): { totalChannels: number; totalPrograms: number } {
        this.parser.close();
        this.flushChannels();
        this.flushPrograms();

        return {
            totalChannels: this.totalChannels,
            totalPrograms: this.totalPrograms,
        };
    }
}
