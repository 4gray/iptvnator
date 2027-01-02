// Standalone C++17 test. Only the libmpv headers are required.
#include "../src/embedded_mpv_http_error.h"

#include <cassert>

int main()
{
    iptvnator::MpvHttpOpenError http;
    std::string error;
    auto event = [&](mpv_event_id id, void* data = nullptr) {
        mpv_event e{};
        e.event_id = id;
        e.data = data;
        return http.update(e, error);
    };
    auto start = [&] {
        error.clear();
        event(MPV_EVENT_START_FILE);
    };
    auto log = [&](const char* prefix, const char* text) {
        mpv_event_log_message message{};
        message.prefix = prefix;
        message.text = text;
        return event(MPV_EVENT_LOG_MESSAGE, &message);
    };
    auto fail = [&](int reason = MPV_ERROR_LOADING_FAILED) {
        mpv_event_end_file end{};
        end.reason = MPV_END_FILE_REASON_ERROR;
        end.error = reason;
        error = reason == MPV_ERROR_LOADING_FAILED ? "loading failed" : "other";
        return event(MPV_EVENT_END_FILE, &end);
    };

    start();
    log("ffmpeg", "http: HTTP error 404 Not Found https://media.example/test\n");
    log("stream", "Failed to open https://media.example/test.\n");
    assert(error.empty());
    assert(fail() && error == "HTTP 404");

    start();
    assert(!fail() && error == "loading failed");
    assert(log("curl", "HTTP error 503\n") && error == "HTTP 503");
    log("stream", "Failed to open https://media.example/test.\n");
    assert(error == "HTTP 503");

    start();
    log("curl", "HTTP error 511 Network Authentication Required\n");
    assert(fail() && error == "HTTP 511");

    start();
    log("ffmpeg", "https: HTTP error 403 Forbidden\n");
    event(MPV_EVENT_FILE_LOADED);
    log("curl", "HTTP error 401\n");
    assert(!fail() && error == "loading failed");

    start();
    log("curl", "HTTP error 400\n");
    assert(!fail(MPV_ERROR_UNKNOWN_FORMAT) && error == "other");
    start();
    log("curl", "HTTP error 599\n");
    start();
    log("ffmpeg/demuxer", "http: HTTP error 404\n");
    log("curl", "https://media.example/HTTP error 404");
    log("curl", "HTTP error 302");
    log("curl", "HTTP error 600");
    log("curl", "HTTP error 40");
    log("curl", "HTTP error 4xx");
    log("curl", "HTTP error 4040");
    log("curl", "HTTP error 500/secret");
    assert(!fail() && error == "loading failed");
}
