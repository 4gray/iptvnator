#pragma once

#include <mpv/client.h>

#include <string>
#include <string_view>

namespace iptvnator {

// Only accept the network backends' own diagnostics. Neither the request URL
// nor the server-controlled reason phrase belongs in a snapshot or a log.
inline std::string mpvHttpError(const mpv_event_log_message* message)
{
    if (!message || !message->prefix || !message->text) return {};
    const std::string_view prefix(message->prefix);
    std::string_view text(message->text);
    if (prefix == "ffmpeg") {
        if (text.substr(0, 6) == "http: ") text.remove_prefix(6);
        else if (text.substr(0, 7) == "https: ") text.remove_prefix(7);
    } else if (prefix != "curl") {
        return {};
    }

    constexpr std::string_view marker = "HTTP error ";
    if (text.substr(0, marker.size()) != marker) return {};
    text.remove_prefix(marker.size());
    if (text.size() < 3 || (text[0] != '4' && text[0] != '5') ||
        text[1] < '0' || text[1] > '9' || text[2] < '0' || text[2] > '9' ||
        (text.size() > 3 && text.find_first_of(" \t\r\n", 3) != 3)) {
        return {};
    }
    return "HTTP " + std::string(text.substr(0, 3));
}

// libmpv queues logs separately. The status may precede END_FILE or follow
// it when the event thread is busy. Only refine a failed initial open, never
// a codec failure, a log from a playing stream or a subsequent load.
class MpvHttpOpenError {
public:
    // Called after applying the regular event to the session snapshot.
    bool update(const mpv_event& event, std::string& error)
    {
        switch (event.event_id) {
            case MPV_EVENT_START_FILE:
                phase = Phase::Opening;
                status.clear();
                return false;
            case MPV_EVENT_FILE_LOADED:
                phase = Phase::Idle;
                return false;
            case MPV_EVENT_END_FILE: {
                const auto* end = static_cast<mpv_event_end_file*>(event.data);
                if (phase != Phase::Opening || !end ||
                    end->reason != MPV_END_FILE_REASON_ERROR ||
                    end->error != MPV_ERROR_LOADING_FAILED) {
                    phase = Phase::Idle;
                    return false;
                }
                phase = Phase::Failed;
                break;
            }
            case MPV_EVENT_LOG_MESSAGE: {
                if (phase == Phase::Idle) return false;
                auto parsed = mpvHttpError(
                    static_cast<mpv_event_log_message*>(event.data)
                );
                if (parsed.empty()) return false;
                status = parsed;
                break;
            }
            default:
                return false;
        }
        if (phase != Phase::Failed || status.empty() || error != "loading failed")
            return false;
        error = status;
        phase = Phase::Idle;
        return true;
    }

private:
    enum class Phase { Idle, Opening, Failed };
    Phase phase = Phase::Idle;
    std::string status;
};

} // namespace iptvnator
