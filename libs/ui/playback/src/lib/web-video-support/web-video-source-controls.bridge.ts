import type { PlayerTrack } from '../player-controls/player-controls.model';
import type { WebVideoControlsAdapter } from '../player-controls/web-video-controls.adapter';
import type { WebVideoTimeline } from '../player-controls/web-video-controls.media-helpers';
import { pickExternalSubtitleFile } from './web-video-external-subtitles';
import { MatroskaSubtitles, prepareSubtitleTrack } from './matroska-subtitles';
import { WebVideoSourceStats } from './web-video-source-stats';
import { WebVideoSubtitleStyle } from './web-video-subtitle-style';
import {
    type WebVideoControlsSource,
    WebVideoSourceTracks,
} from './web-video-source-tracks';

export type { WebVideoControlsSource };

export interface WebVideoSourceControlsBridgeConfig {
    video: HTMLVideoElement;
    adapter: WebVideoControlsAdapter;
    isLive: () => boolean;
    showCaptions: () => boolean;
    discoverMatroskaSubtitles?: boolean;
    /** A catch-up archive's programme-long timeline, while one plays. */
    timeline?: () => WebVideoTimeline | null;
}

export class WebVideoSourceControlsBridge {
    private readonly config: WebVideoSourceControlsBridgeConfig;
    private readonly tracks: WebVideoSourceTracks;
    private readonly matroska = new MatroskaSubtitles();
    private readonly sourceStats = new WebVideoSourceStats();
    private readonly subtitleStyle = new WebVideoSubtitleStyle();
    private attached = false;
    private destroyed = false;

    constructor(config: WebVideoSourceControlsBridgeConfig) {
        this.config = config;
        this.tracks = new WebVideoSourceTracks({
            video: config.video,
            showCaptions: config.showCaptions,
            refresh: () => this.config.adapter.refresh(),
        });
    }

    attach(): void {
        if (this.attached || this.destroyed) {
            return;
        }

        this.subtitleStyle.attach(this.config.video);
        this.config.adapter.attach(this.config.video, {
            isLive: this.config.isLive,
            getDuration: () => this.readDuration(),
            getTimeline: this.config.timeline,
            getAudioTracks: () => this.getAudioTracks(),
            setAudioTrack: (id) => this.setAudioTrack(id),
            getSubtitleTracks: () => this.getSubtitleTracks(),
            discoverSubtitleTracks: () => this.discoverSubtitleTracks(),
            setSubtitleTrack: (id) => this.setSubtitleTrack(id),
            addExternalSubtitleFile: () => this.pickExternalSubtitle(),
            getSubtitleDelay: () => this.tracks.getExternalSubtitleDelay(),
            setSubtitleDelay: (seconds) =>
                this.tracks.setExternalSubtitleDelay(seconds),
            canAdjustSubtitleDelay: () => this.tracks.canAdjustSubtitleDelay(),
            getSubtitleStyle: () => this.subtitleStyle.current(),
            setSubtitleStyle: (style) => this.subtitleStyle.set(style),
            getQualityLevels: () => this.tracks.getQualityLevels(),
            setQualityLevel: (id) => this.tracks.setQualityLevel(id),
            isAutoQualityEnabled: () => this.tracks.isAutoQualityEnabled(),
            getEngineStats: () => this.sourceStats.read(),
        });
        this.attached = true;
    }

    setSource(source: WebVideoControlsSource): void {
        if (this.destroyed) {
            return;
        }

        this.matroska.clear();
        this.tracks.setSource(source);
        this.sourceStats.setSource(source);
        this.config.adapter.refresh();
    }

    refreshInputs(): void {
        if (this.destroyed) {
            return;
        }

        this.tracks.refreshInputs();
        this.matroska.refresh();
        this.config.adapter.refresh();
    }

    clearSource(): void {
        if (this.destroyed) {
            return;
        }

        this.matroska.clear();
        this.tracks.clearSource();
        this.sourceStats.setSource(null);
        this.config.adapter.refresh();
    }

    destroy(): void {
        if (this.destroyed) {
            return;
        }

        this.clearSource();
        this.tracks.destroy();
        this.subtitleStyle.destroy();
        if (this.attached) {
            this.config.adapter.detach();
            this.attached = false;
        }
        this.destroyed = true;
    }

    private discoverSubtitleTracks(): void {
        if (
            !this.config.discoverMatroskaSubtitles ||
            this.tracks.sourceKind !== 'native'
        )
            return;
        const { video, isLive, showCaptions, adapter } = this.config;
        this.matroska.discover({
            video,
            isLive,
            showCaptions,
            hasSubtitles: () => this.getSubtitleTracks().length > 0,
            refresh: () => adapter.refresh(),
            addTrack: ({ label, language }) => {
                const element = video.ownerDocument.createElement('track');
                element.kind = 'subtitles';
                element.label = label;
                element.srclang = language;
                video.append(element);
                return prepareSubtitleTrack(element, () => element.remove());
            },
        });
    }

    private pickExternalSubtitle(): void {
        // The picker is modal-slow: the stream can change (Up Next, zapping,
        // failover) before the user confirms. A pick made for one source must
        // never attach to its successor.
        const generation = this.tracks.getSourceGeneration();
        pickExternalSubtitleFile(this.config.video.ownerDocument, (file) => {
            if (
                this.destroyed ||
                this.tracks.getSourceGeneration() !== generation
            ) {
                return;
            }
            this.tracks.addExternalSubtitleFile(file);
            this.matroska.refresh();
            this.config.adapter.refresh();
        });
    }

    readDuration(): number {
        if (this.tracks.sourceKind !== 'mpegts' || this.config.isLive()) {
            return NaN;
        }

        const videoDuration = this.readFinitePositive(() => {
            return this.config.video.duration;
        });
        if (!Number.isNaN(videoDuration)) {
            return videoDuration;
        }

        const seekableEnd = this.readLastFinitePositiveEnd(() => {
            return this.config.video.seekable;
        });
        if (!Number.isNaN(seekableEnd)) {
            return seekableEnd;
        }

        return this.readLastFinitePositiveEnd(() => {
            return this.config.video.buffered;
        });
    }

    private getAudioTracks(): PlayerTrack[] {
        return this.tracks.getAudioTracks();
    }

    private setAudioTrack(id: number): void {
        this.tracks.setAudioTrack(id);
    }

    private getSubtitleTracks(): PlayerTrack[] {
        return this.tracks.getSubtitleTracks();
    }

    private setSubtitleTrack(id: number): void {
        this.tracks.setSubtitleTrack(id);
        this.matroska.refresh();
    }

    private readFinitePositive(read: () => number): number {
        try {
            const value = read();
            return Number.isFinite(value) && value > 0 ? value : NaN;
        } catch {
            return NaN;
        }
    }

    private readLastFinitePositiveEnd(read: () => TimeRanges): number {
        try {
            const ranges = read();
            for (let index = ranges.length - 1; index >= 0; index -= 1) {
                const end = ranges.end(index);
                if (Number.isFinite(end) && end > 0) {
                    return end;
                }
            }
        } catch {
            return NaN;
        }
        return NaN;
    }
}
