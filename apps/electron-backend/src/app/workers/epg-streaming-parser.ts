import { parseISO } from 'date-fns';
import { SaxesParser, SaxesTagPlain } from 'saxes';

export interface ParsedTextValue {
    lang: string;
    value: string;
}

export interface ParsedIcon {
    src: string;
    width?: number;
    height?: number;
}

export interface ParsedRating {
    system: string;
    value: string;
}

export interface ParsedEpisodeNum {
    system: string;
    value: string;
}

export interface ParsedChannel {
    id: string;
    displayName: ParsedTextValue[];
    icon: ParsedIcon[];
    url: string[];
}

export interface ParsedProgram {
    start: string;
    stop: string;
    channel: string;
    title: ParsedTextValue[];
    desc: ParsedTextValue[];
    category: ParsedTextValue[];
    date: string;
    episodeNum: ParsedEpisodeNum[];
    icon: ParsedIcon[];
    rating: ParsedRating[];
}

export function epgProgrammeTitle(programme: ParsedProgram): string {
    return programme.title?.[0]?.value || 'Unknown';
}

const XMLTV_DATE =
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-](?:[01]\d|2[0-3])[0-5]\d))?$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATE_TIME =
    /^(\d{4}-\d{2}-\d{2})[T ]+(\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)(?:\s*([Zz]|[+-](?:[01]\d|2[0-3]):?[0-5]\d))?$/;

/** Parse basic XMLTV timestamps and ISO variants. Missing offsets mean UTC. */
export function parseXmltvDate(input: string): string {
    const value = input.trim();
    const xmltv = XMLTV_DATE.exec(value);
    if (xmltv) {
        const [, year, month, day, hour, minute, second, offset] = xmltv;
        return normalizeIsoDateTime(
            `${year}-${month}-${day}T${hour}:${minute}:${second}`,
            offset
        );
    }

    if (ISO_DATE.test(value)) return normalizeIsoDateTime(`${value}T00:00:00`);
    const iso = ISO_DATE_TIME.exec(value);
    return iso
        ? normalizeIsoDateTime(`${iso[1]}T${iso[2]}`, iso[3]?.toUpperCase())
        : '';
}

function normalizeIsoDateTime(dateTime: string, offset = 'Z'): string {
    // parseISO accepts compact offsets. SQLite needs an ISO timestamp it can read.
    const normalized = dateTime + offset;
    const date = parseISO(normalized);
    if (!Number.isFinite(date.getTime())) return '';
    if (offset === 'Z') return normalized;
    const fractionAt = dateTime.indexOf('.');
    if (fractionAt < 0) return date.toISOString();

    // Keep the fraction when changing offsets so SQLite rounds both forms alike.
    const utcSecond = parseISO(dateTime.slice(0, fractionAt) + offset);
    return utcSecond
        .toISOString()
        .replace('.000Z', dateTime.slice(fractionAt) + 'Z');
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

    // Current element being parsed
    private currentChannel: Partial<ParsedChannel> | null = null;
    private currentProgram: Partial<ParsedProgram> | null = null;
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
        private readonly programBatchSize = 1000
    ) {
        this.parser = new SaxesParser();
        this.setupParser();
    }

    private setupParser(): void {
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
                    const stop = tag.attributes['stop'];
                    this.currentProgram = {
                        start: parseXmltvDate(
                            (tag.attributes['start'] as string) || ''
                        ),
                        stop:
                            typeof stop === 'string'
                                ? parseXmltvDate(stop) || undefined
                                : '',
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
                    if (this.currentChannel) {
                        this.currentChannel.icon!.push({
                            src: (tag.attributes['src'] as string) || '',
                            width: tag.attributes['width']
                                ? parseInt(tag.attributes['width'] as string)
                                : undefined,
                            height: tag.attributes['height']
                                ? parseInt(tag.attributes['height'] as string)
                                : undefined,
                        });
                    } else if (this.currentProgram) {
                        this.currentProgram.icon!.push({
                            src: (tag.attributes['src'] as string) || '',
                            width: tag.attributes['width']
                                ? parseInt(tag.attributes['width'] as string)
                                : undefined,
                            height: tag.attributes['height']
                                ? parseInt(tag.attributes['height'] as string)
                                : undefined,
                        });
                    }
                    break;

                case 'display-name':
                case 'title':
                case 'desc':
                case 'category':
                    this.currentLang = (tag.attributes['lang'] as string) || '';
                    break;

                case 'rating':
                    if (this.currentProgram) {
                        const system =
                            (tag.attributes['system'] as string) || '';
                        this.currentProgram.rating!.push({ system, value: '' });
                    }
                    break;

                case 'episode-num':
                    if (this.currentProgram) {
                        const system =
                            (tag.attributes['system'] as string) || '';
                        this.currentProgram.episodeNum!.push({
                            system,
                            value: '',
                        });
                    }
                    break;
            }
        });

        this.parser.on('text', (text: string) => {
            this.currentTextContent += text;
        });

        this.parser.on('closetag', (tag: SaxesTagPlain) => {
            const text = this.currentTextContent.trim();

            if (this.currentChannel) {
                switch (tag.name) {
                    case 'display-name':
                        this.currentChannel.displayName!.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'url':
                        if (text) this.currentChannel.url!.push(text);
                        break;
                    case 'channel':
                        this.channels.push(
                            this.currentChannel as ParsedChannel
                        );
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
                        this.currentProgram.title!.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'desc':
                        this.currentProgram.desc!.push({
                            lang: this.currentLang,
                            value: text,
                        });
                        break;
                    case 'category':
                        this.currentProgram.category!.push({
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
                            this.currentProgram.rating!.length > 0
                        ) {
                            this.currentProgram.rating![
                                this.currentProgram.rating!.length - 1
                            ].value = text;
                        }
                        break;
                    case 'episode-num':
                        if (this.currentProgram.episodeNum!.length > 0) {
                            this.currentProgram.episodeNum![
                                this.currentProgram.episodeNum!.length - 1
                            ].value = text;
                        }
                        break;
                    case 'programme':
                        if (
                            this.currentProgram.start &&
                            this.currentProgram.stop !== undefined
                        ) {
                            this.programs.push(
                                this.currentProgram as ParsedProgram
                            );
                        }
                        this.totalPrograms++;

                        if (this.totalPrograms % this.programBatchSize === 0) {
                            this.flushChannels();
                            if (this.programs.length > 0) {
                                this.flushPrograms();
                            } else {
                                this.onProgress(
                                    this.totalChannels,
                                    this.totalPrograms
                                );
                            }
                        }
                        this.currentProgram = null;
                        break;
                }
            }

            this.elementStack.pop();
            this.currentTextContent = '';
        });
    }

    private flushChannels(): void {
        if (this.channels.length > 0) {
            this.onChannelsBatch([...this.channels]);
            this.channels = [];
            this.onProgress(this.totalChannels, this.totalPrograms);
        }
    }

    private flushPrograms(): void {
        if (this.programs.length > 0) {
            this.onProgramsBatch([...this.programs]);
            this.programs = [];
            this.onProgress(this.totalChannels, this.totalPrograms);
        }
    }

    write(chunk: string): void {
        this.parser.write(chunk);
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
