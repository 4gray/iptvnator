/*
 * Hands out the sound mpv has already downloaded but not played yet, for live
 * subtitles: a phrase can only be translated once it has been heard in full,
 * so it has to be heard before the viewer hears it.
 *
 * libmpv has no audio callback, and a second connection to the provider is not
 * an option (many allow one). What it has is `dump-cache`, which writes a time
 * range of the packets it holds into a file. Every few seconds the worker
 * takes the next range through a FIFO into memory and decodes its audio with a
 * second, picture-less libmpv handle, whose PCM comes back through another
 * FIFO. No media is written to disk, and every codec mpv plays is covered.
 *
 * Both FIFOs are drained by a thread of their own: `dump-cache` holds the
 * demuxer lock while it writes, so a slow reader would stall playback.
 */
#pragma once

#include <mpv/client.h>
#include <mpv/stream_cb.h>

#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <condition_variable>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <functional>
#include <iterator>
#include <mutex>
#include <string>
#include <thread>
#include <vector>

#if !defined(_WIN32)
#include <cerrno>
#include <fcntl.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

namespace frame_helper {

constexpr int AUDIO_AHEAD_SAMPLE_RATE = 16000;

/* Where playback is, finer than the once-a-second snapshot position. */
struct AudioAheadClock {
    double position = 0;
    double speed = 1;
    bool paused = false;
};

struct AudioAheadChunk {
    double mediaTime = 0;
    std::vector<int16_t> pcm;
};

/* What mpv logs about its own cache dumps. */
inline bool isCacheDumpLog(const char* prefix, const char* text) {
    if (!prefix) return false;
    return std::strcmp(prefix, "recorder") == 0 ||
           std::strncmp(text, "Cache dumping", 13) == 0 ||
           (std::strcmp(prefix, "ffmpeg") == 0 &&
            std::strncmp(text, "nut:", 4) == 0);
}

inline std::string base64Encode(const uint8_t* data, size_t size) {
    static const char table[] =
        "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    std::string out;
    out.reserve((size + 2) / 3 * 4);
    for (size_t i = 0; i < size; i += 3) {
        const uint32_t group = (uint32_t)data[i] << 16 |
                               (i + 1 < size ? (uint32_t)data[i + 1] << 8 : 0) |
                               (i + 2 < size ? (uint32_t)data[i + 2] : 0);
        out += table[group >> 18 & 63];
        out += table[group >> 12 & 63];
        out += i + 1 < size ? table[group >> 6 & 63] : '=';
        out += i + 2 < size ? table[group & 63] : '=';
    }
    return out;
}

#if defined(_WIN32)

/* No FIFO that libavformat could open by path here. */
class AudioAhead {
public:
    std::function<void(const AudioAheadChunk&)> onChunk;
    std::function<void(const AudioAheadClock&)> onClock;
    std::function<void()> onUnavailable;
    void start(mpv_handle*) {}
    void setEnabled(bool enabled) {
        if (enabled && onUnavailable) onUnavailable();
    }
    void stop() {}
};

#else

/* Reads a FIFO into memory as fast as the writer fills it. */
class FifoDrain {
public:
    /* A range far beyond what the worker asks for is dropped, not kept. */
    static constexpr size_t MAX_BYTES = 256u * 1024 * 1024;

    explicit FifoDrain(const std::string& path)
        : path_(path),
          fd_(open(path.c_str(), O_RDONLY | O_NONBLOCK | O_CLOEXEC)) {
        if (fd_ >= 0) thread_ = std::thread([this] { run(); });
    }
    ~FifoDrain() { finish(); }

    bool ready() const { return fd_ >= 0; }

    /* Call once the writer has closed its end. */
    std::vector<uint8_t> finish() {
        writerDone_.store(true);
        if (thread_.joinable()) {
            /* The reader may sit in a read() that waits for the end of the
             * file. That end is not always delivered when the writer closes
             * (seen on macOS: the read stayed blocked with no writer left,
             * and the helper with it). Opening and closing a writing end
             * delivers it again, until the reader is out. */
            fcntl(fd_, F_SETFL, O_NONBLOCK);
            while (!readerDone_.load()) {
                const int writer =
                    open(path_.c_str(), O_WRONLY | O_NONBLOCK | O_CLOEXEC);
                if (writer >= 0) close(writer);
                std::this_thread::sleep_for(std::chrono::milliseconds(2));
            }
            thread_.join();
        }
        if (fd_ >= 0) close(fd_);
        fd_ = -1;
        if (overflow_) data_.clear();
        return std::move(data_);
    }

private:
    void run() {
        std::vector<uint8_t> buffer(1u << 16);
        bool waiting = false;
        while (true) {
            /* Read before the check: what the writer left is still taken. */
            const bool last = writerDone_.load();
            const ssize_t count = read(fd_, buffer.data(), buffer.size());
            if (count > 0) {
                /* mpv holds up playback while it writes, so what it wrote
                 * must go at once: from here on read() itself waits. (poll()
                 * can miss data in a FIFO on macOS.) */
                if (!waiting) fcntl(fd_, F_SETFL, 0);
                waiting = true;
                if (data_.size() + (size_t)count > MAX_BYTES) overflow_ = true;
                if (!overflow_) {
                    data_.insert(data_.end(), buffer.begin(),
                                 buffer.begin() + count);
                }
                continue;
            }
            if (last) break;
            std::this_thread::sleep_for(std::chrono::milliseconds(1));
        }
        readerDone_.store(true);
    }

    const std::string path_;
    int fd_ = -1;
    std::atomic<bool> writerDone_{false};
    std::atomic<bool> readerDone_{false};
    bool overflow_ = false;
    std::vector<uint8_t> data_;
    std::thread thread_;
};

/* A media file in memory, opened by libmpv as `aheadmem://`. */
struct MemoryMedia {
    const std::vector<uint8_t>* data;
    int64_t position = 0;

    static int openStream(void* userData, char*, mpv_stream_cb_info* info) {
        info->cookie = new MemoryMedia{
            static_cast<const std::vector<uint8_t>*>(userData), 0};
        info->read_fn = [](void* cookie, char* out, uint64_t size) -> int64_t {
            auto* self = static_cast<MemoryMedia*>(cookie);
            const int64_t left = (int64_t)self->data->size() - self->position;
            const int64_t count =
                std::max<int64_t>(0, std::min<int64_t>(left, (int64_t)size));
            std::memcpy(out, self->data->data() + self->position,
                        (size_t)count);
            self->position += count;
            return count;
        };
        info->seek_fn = [](void* cookie, int64_t offset) -> int64_t {
            auto* self = static_cast<MemoryMedia*>(cookie);
            if (offset < 0 || offset > (int64_t)self->data->size())
                return MPV_ERROR_GENERIC;
            return self->position = offset;
        };
        info->size_fn = [](void* cookie) -> int64_t {
            return (int64_t)static_cast<MemoryMedia*>(cookie)->data->size();
        };
        info->close_fn = [](void* cookie) {
            delete static_cast<MemoryMedia*>(cookie);
        };
        return 0;
    }
};

class AudioAhead {
public:
    std::function<void(const AudioAheadChunk&)> onChunk;
    std::function<void(const AudioAheadClock&)> onClock;
    /* The sound of this stream cannot be taken; fired once per enable and
     * per load of the stream. */
    std::function<void()> onUnavailable;
    /* The stream was loaded again while enabled: its timeline may have
     * started over, so what was handed out before is of no use. */
    std::function<void()> onReloaded;

    ~AudioAhead() { stop(); }

    void start(mpv_handle* mpv) { mpv_ = mpv; }

    /* Enabling again starts over from the playhead. */
    void setEnabled(bool enabled) {
        std::lock_guard<std::mutex> lock(mutex_);
        enabled_ = enabled;
        epoch_++;
        if (enabled && !thread_.joinable() && !stopping_ && mpv_) {
            thread_ = std::thread([this] { run(); });
        }
        wake_.notify_all();
    }

    /* mpv starts a file: the first one, or the same stream once more after a
     * reconnect. Reading starts over, and so does giving up. */
    void reload() {
        std::lock_guard<std::mutex> lock(mutex_);
        epoch_++;
        reloaded_ = enabled_;
        wake_.notify_all();
    }

    /* Must run before the mpv handle is destroyed. */
    void stop() {
        {
            std::lock_guard<std::mutex> lock(mutex_);
            stopping_ = true;
            wake_.notify_all();
        }
        if (thread_.joinable()) thread_.join();
    }

private:
    static constexpr double LONGEST_CHUNK = 8;
    static constexpr double SHORTEST_CHUNK = 1.5;
    /* The engine needs a lead, not the whole film. */
    static constexpr double LOOK_AHEAD = 25;
    /* Further behind the playhead than this, what was missed is skipped. */
    static constexpr double FALLEN_BEHIND = 4;
    static constexpr double LEAD_IN_SECONDS[] = {0, 5, 12, 25};
    static constexpr int TICK_MS = 200;
    /* A range that failed is asked for again after this many ticks. */
    static constexpr int RETRY_TICKS = 5;
    /* Ranges that fail for this long mean the sound cannot be taken. A live
     * stream fails at first: its cache holds no keyframe to start from until
     * the next one arrives, which can take ten seconds. */
    static constexpr int GIVE_UP_SECONDS = 15;
    static constexpr int BLIND_TICKS = 25;

    void run() {
        char base[] = "/tmp/iptvnator-ahead-XXXXXX";
        const char* temp = std::getenv("TMPDIR");
        std::string pattern =
            temp && *temp ? std::string(temp) + "/iptvnator-ahead-XXXXXX"
                          : std::string(base);
        if (!mkdtemp(pattern.data())) {
            onUnavailable();
            return;
        }
        directory_ = pattern;
        /* NUT stores packets as they are; Matroska refuses AAC from MPEG-TS,
         * whose headers it would have to rewrite first. */
        media_ = directory_ + "/range.nut";
        sound_ = directory_ + "/sound.pcm";
        if (mkfifo(media_.c_str(), 0600) == 0 &&
            mkfifo(sound_.c_str(), 0600) == 0) {
            loop();
        } else {
            onUnavailable();
        }
        unlink(media_.c_str());
        unlink(sound_.c_str());
        rmdir(directory_.c_str());
    }

    void loop() {
        uint64_t epoch = 0;
        double coveredFrom = -1;
        double coveredTo = -1;
        bool gaveUp = false;
        bool failing = false;
        std::chrono::steady_clock::time_point failingSince;
        int retryIn = 0;
        int blindTicks = 0;
        bool widened = false;
        while (true) {
            bool enabled;
            bool reloaded = false;
            {
                std::unique_lock<std::mutex> lock(mutex_);
                wake_.wait_for(lock, std::chrono::milliseconds(TICK_MS),
                               [this] { return stopping_; });
                if (stopping_) return;
                enabled = enabled_;
                if (epoch != epoch_) {
                    epoch = epoch_;
                    coveredTo = -1;
                    gaveUp = failing = false;
                    retryIn = 0;
                    blindTicks = 0;
                    leadIn_ = 0;
                    reloaded = reloaded_ && enabled;
                    reloaded_ = false;
                }
            }
            if (reloaded && onReloaded) onReloaded();
            /* Every tick while enabled: a reload of the stream (a reconnect)
             * applies the short live cache again. */
            if (enabled) {
                widenCache();
            } else if (widened) {
                restoreCache();
            }
            widened = enabled;
            double position = 0;
            if (!enabled || !readClock(position)) continue;
            double cached = 0;
            bool complete = false;
            if (gaveUp) continue;
            if (!readCache(cached, complete)) {
                /* Playing, yet no sound in the cache: a stream without an
                 * audio track, or a cache that is switched off. */
                if (++blindTicks == BLIND_TICKS) {
                    gaveUp = true;
                    onUnavailable();
                }
                continue;
            }
            blindTicks = 0;
            /* Seeks, and streams that jumped past what was read. A stream
             * without a lead (live, not held back) is read right behind its
             * playhead instead, so being a little past the end is no jump. */
            if (coveredTo < 0 || position < coveredFrom - 0.5 ||
                position > coveredTo + FALLEN_BEHIND) {
                coveredFrom = coveredTo = position;
            }
            const double available = cached - coveredTo;
            if (available < (complete ? 0.3 : SHORTEST_CHUNK) ||
                coveredTo - position > LOOK_AHEAD) {
                continue;
            }
            if (retryIn > 0) {
                retryIn--;
                continue;
            }
            const double end = coveredTo + std::min(available, LONGEST_CHUNK);
            AudioAheadChunk chunk;
            if (!take(coveredTo, end, chunk)) {
                const auto now = std::chrono::steady_clock::now();
                if (!failing) {
                    failing = true;
                    failingSince = now;
                } else if (now - failingSince >
                           std::chrono::seconds(GIVE_UP_SECONDS)) {
                    gaveUp = true;
                    onUnavailable();
                }
                retryIn = RETRY_TICKS;
                continue;
            }
            failing = false;
            coveredTo = end;
            {
                std::lock_guard<std::mutex> lock(mutex_);
                if (epoch != epoch_ || !enabled_) continue;
            }
            onChunk(chunk);
        }
    }

    /* Live MPEG-TS plays with half a second of cache and keeps nothing it has
     * played, which leaves nothing to take: no lead, and no keyframe to start
     * a range from. Both limits apply again once the subtitles are off. */
    void widenCache() {
        double seconds = 0;
        if (mpv_get_property(mpv_, "cache-secs", MPV_FORMAT_DOUBLE,
                             &seconds) >= 0 &&
            seconds < 30) {
            if (savedCacheSeconds_.empty())
                savedCacheSeconds_ = readString("cache-secs");
            mpv_set_property_string(mpv_, "cache-secs", "30");
        }
        int64_t bytes = 0;
        if (mpv_get_property(mpv_, "demuxer-max-back-bytes", MPV_FORMAT_INT64,
                             &bytes) >= 0 &&
            bytes < 32 * 1024 * 1024) {
            if (savedBackBytes_.empty())
                savedBackBytes_ = readString("demuxer-max-back-bytes");
            mpv_set_property_string(mpv_, "demuxer-max-back-bytes", "32MiB");
        }
    }

    /* Only what was changed goes back. */
    void restoreCache() {
        if (!savedCacheSeconds_.empty())
            mpv_set_property_string(mpv_, "cache-secs",
                                    savedCacheSeconds_.c_str());
        if (!savedBackBytes_.empty())
            mpv_set_property_string(mpv_, "demuxer-max-back-bytes",
                                    savedBackBytes_.c_str());
        savedCacheSeconds_.clear();
        savedBackBytes_.clear();
    }

    std::string readString(const char* name) {
        char* value = mpv_get_property_string(mpv_, name);
        const std::string text = value ? value : "";
        mpv_free(value);
        return text;
    }

    bool readClock(double& position) {
        int seeking = 0;
        if (mpv_get_property(mpv_, "seeking", MPV_FORMAT_FLAG, &seeking) < 0 ||
            seeking ||
            mpv_get_property(mpv_, "time-pos", MPV_FORMAT_DOUBLE, &position) <
                0) {
            return false;
        }
        AudioAheadClock clock;
        clock.position = position;
        int paused = 0;
        mpv_get_property(mpv_, "pause", MPV_FORMAT_FLAG, &paused);
        clock.paused = paused != 0;
        mpv_get_property(mpv_, "speed", MPV_FORMAT_DOUBLE, &clock.speed);
        onClock(clock);
        return true;
    }

    /* How far the audio track is cached, on the playback timeline. */
    bool readCache(double& cached, bool& complete) {
        mpv_node state;
        if (mpv_get_property(mpv_, "demuxer-cache-state", MPV_FORMAT_NODE,
                             &state) < 0) {
            return false;
        }
        bool found = false;
        if (const mpv_node* eof = field(state, "eof")) {
            complete = eof->format == MPV_FORMAT_FLAG && eof->u.flag;
        }
        /* mpv reports the end of the whole cache on the playback timeline,
         * but (up to 0.42) the end per stream as the file has it. Whether
         * the difference applies shows in the stream the total came from. */
        double startTime = 0;
        mpv_get_property(mpv_, "demuxer-start-time", MPV_FORMAT_DOUBLE,
                         &startTime);
        const double total = number(field(state, "cache-end"));
        bool raw = false;
        const mpv_node* streams = field(state, "ts-per-stream");
        if (streams && streams->format == MPV_FORMAT_NODE_ARRAY) {
            for (int i = 0; i < streams->u.list->num; i++) {
                const mpv_node& stream = streams->u.list->values[i];
                const double end = number(field(stream, "cache-end"));
                if (std::fabs(end - startTime - total) < 0.001) raw = true;
                const mpv_node* type = field(stream, "type");
                if (type && type->format == MPV_FORMAT_STRING &&
                    std::strcmp(type->u.string, "audio") == 0 &&
                    std::isfinite(end)) {
                    cached = end;
                    found = true;
                }
            }
        }
        if (raw) cached -= startTime;
        /* mpv before 0.39 reports no end per stream. The end of the whole
         * cache is close to where the sound ends; the range that can be
         * seeked in is not, it stops at the last keyframe of the picture. */
        if (!found && std::isfinite(total)) {
            cached = total;
            found = true;
        }
        mpv_free_node_contents(&state);
        return found;
    }

    static double number(const mpv_node* node) {
        if (node && node->format == MPV_FORMAT_DOUBLE) return node->u.double_;
        if (node && node->format == MPV_FORMAT_INT64)
            return (double)node->u.int64;
        return NAN;
    }

    static const mpv_node* field(const mpv_node& map, const char* name) {
        if (map.format != MPV_FORMAT_NODE_MAP) return nullptr;
        for (int i = 0; i < map.u.list->num; i++) {
            if (std::strcmp(map.u.list->keys[i], name) == 0)
                return &map.u.list->values[i];
        }
        return nullptr;
    }

    /* A range is cut at keyframes, and mpv may pick one after `start` or
     * refuse a range that begins in the unfinished last group of pictures.
     * Asking for an earlier start gets past both; what is not needed is cut
     * off again. The lead-in that worked is kept for the next ranges. */
    bool take(double start, double end, AudioAheadChunk& chunk) {
        AudioAheadChunk best;
        for (size_t step = leadIn_; step < std::size(LEAD_IN_SECONDS);
             step++) {
            AudioAheadChunk candidate;
            if (!takeFrom(std::max(0.0, start - LEAD_IN_SECONDS[step]), start,
                          end, candidate)) {
                continue;
            }
            const bool whole = candidate.mediaTime <= start + 0.1;
            if (candidate.pcm.size() > best.pcm.size())
                best = std::move(candidate);
            if (whole) {
                leadIn_ = step;
                break;
            }
        }
        chunk = std::move(best);
        return !chunk.pcm.empty();
    }

    bool takeFrom(double from, double start, double end,
                  AudioAheadChunk& chunk) {
        std::vector<uint8_t> media;
        {
            FifoDrain drain(media_);
            if (!drain.ready()) return false;
            const std::string first = std::to_string(from);
            const std::string last = std::to_string(end);
            const char* command[] = {"no-osd",     "dump-cache",
                                     first.c_str(), last.c_str(),
                                     media_.c_str(), nullptr};
            const int result = mpv_command(mpv_, command);
            media = drain.finish();
            if (result < 0 || media.empty()) return false;
        }
        chunk.pcm = decode(media);
        /* Timestamps are rebased to zero and only the end of the range is
         * known: that is what places the samples on the media timeline. */
        const double first =
            end - (double)chunk.pcm.size() / AUDIO_AHEAD_SAMPLE_RATE;
        chunk.mediaTime = std::max(first, start);
        if (first < start) {
            const size_t skip = std::min(
                chunk.pcm.size(),
                (size_t)std::llround((start - first) * AUDIO_AHEAD_SAMPLE_RATE));
            chunk.pcm.erase(chunk.pcm.begin(), chunk.pcm.begin() + skip);
        }
        return !chunk.pcm.empty();
    }

    std::vector<int16_t> decode(const std::vector<uint8_t>& media) {
        FifoDrain drain(sound_);
        mpv_handle* decoder = drain.ready() ? mpv_create() : nullptr;
        if (!decoder) return {};
        const std::string rate = std::to_string(AUDIO_AHEAD_SAMPLE_RATE);
        const std::pair<const char*, const char*> options[] = {
            {"config", "no"},          {"load-scripts", "no"},
            {"ytdl", "no"},            {"terminal", "no"},
            {"vid", "no"},             {"sid", "no"},
            {"audio-display", "no"},   {"ao", "pcm"},
            {"ao-pcm-file", sound_.c_str()},
            {"ao-pcm-waveheader", "no"},
            {"audio-format", "s16"},   {"audio-channels", "mono"},
            {"audio-samplerate", rate.c_str()},
        };
        for (const auto& [name, value] : options)
            mpv_set_option_string(decoder, name, value);
        const char* load[] = {"loadfile", "aheadmem://range", nullptr};
        if (mpv_initialize(decoder) >= 0 &&
            mpv_stream_cb_add_ro(decoder, "aheadmem",
                                 const_cast<std::vector<uint8_t>*>(&media),
                                 MemoryMedia::openStream) >= 0 &&
            mpv_command(decoder, load) >= 0) {
            const auto deadline =
                std::chrono::steady_clock::now() + std::chrono::seconds(10);
            while (std::chrono::steady_clock::now() < deadline) {
                const mpv_event* event = mpv_wait_event(decoder, 0.5);
                if (event->event_id == MPV_EVENT_END_FILE ||
                    event->event_id == MPV_EVENT_SHUTDOWN) {
                    break;
                }
            }
        }
        /* Closes the PCM output, which is what flushes its last samples. */
        mpv_terminate_destroy(decoder);
        const std::vector<uint8_t> bytes = drain.finish();
        std::vector<int16_t> pcm(bytes.size() / sizeof(int16_t));
        std::memcpy(pcm.data(), bytes.data(), pcm.size() * sizeof(int16_t));
        return pcm;
    }

    mpv_handle* mpv_ = nullptr;
    std::mutex mutex_;
    std::condition_variable wake_;
    bool enabled_ = false;
    bool stopping_ = false;
    bool reloaded_ = false;
    uint64_t epoch_ = 1;
    /* Index into LEAD_IN_SECONDS; the worker's own. */
    size_t leadIn_ = 0;
    std::thread thread_;
    std::string directory_;
    std::string media_;
    std::string sound_;
    std::string savedCacheSeconds_;
    std::string savedBackBytes_;
};

#endif

} // namespace frame_helper
