package org.tvshell.iptvnator.ui;

import android.content.Intent;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.WebView;
import android.widget.FrameLayout;

import androidx.annotation.OptIn;
import androidx.media3.common.AudioAttributes;
import androidx.media3.common.C;
import androidx.media3.common.MediaItem;
import androidx.media3.common.MimeTypes;
import androidx.media3.common.PlaybackException;
import androidx.media3.common.Player;
import androidx.media3.common.Tracks;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.datasource.okhttp.OkHttpDataSource;
import androidx.media3.exoplayer.DecoderCounters;
import androidx.media3.exoplayer.DefaultRenderersFactory;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.media3.exoplayer.analytics.PlaybackStatsListener;
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory;
import androidx.media3.exoplayer.source.UnrecognizedInputFormatException;
import androidx.media3.ui.PlayerView;

import org.tvshell.iptvnator.ShellApp;

import java.util.List;
import java.util.Locale;

import okhttp3.HttpUrl;

/**
 * Experimental stand: Media3 plays inside the main window at the rectangle the page reports,
 * instead of in {@link NativePlayerActivity}. "over" puts the video above the WebView, "under"
 * puts it below a transparent WebView so the page can draw on top of the picture.
 */
@OptIn(markerClass = UnstableApi.class)
final class InlinePlayerLayer {
    static final String MODE_OVER = "over";
    static final String MODE_UNDER = "under";

    interface Host {
        /** The session ended. {@code result} carries the same extras as NativePlayerActivity's. */
        void onInlinePlaybackFinished(String id, Intent result);
    }

    private final MainActivity activity;
    private final FrameLayout root;
    private final WebView webView;
    private final Host host;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable logStats = new Runnable() {
        @Override
        public void run() {
            if (player == null) return;
            DecoderCounters counters = player.getVideoDecoderCounters();
            if (counters != null) {
                counters.ensureUpdated();
                // Numbers only: stream URLs and titles stay out of the log.
                Log.i(ShellApp.TAG, String.format(Locale.ROOT,
                    "inline stats mode=%s fullscreen=%b rendered=%d dropped=%d view=%dx%d boundsUpdates=%d",
                    mode, fullscreen, counters.renderedOutputBufferCount, counters.droppedBufferCount,
                    view == null ? 0 : view.getWidth(), view == null ? 0 : view.getHeight(), boundsUpdates));
            }
            handler.postDelayed(this, 2000);
        }
    };

    private PlayerView view;
    private ExoPlayer player;
    private PlaybackStatsListener stats;
    private String id;
    private String mode;
    private HttpUrl stream;
    private boolean live;
    private boolean hls;
    private boolean failed;
    private boolean ended;
    private boolean started;
    private boolean positionVerified;
    private boolean resumeOnForeground;
    private boolean fullscreen;
    private long initialSeek;
    private long boundsUpdates;
    private float[] bounds;

    InlinePlayerLayer(MainActivity activity, FrameLayout root, WebView webView, Host host) {
        this.activity = activity;
        this.root = root;
        this.webView = webView;
        this.host = host;
    }

    boolean active() {
        return id != null;
    }

    boolean owns(String playbackId) {
        return id != null && id.equals(playbackId);
    }

    boolean isFullscreen() {
        return fullscreen;
    }

    /** {@code request} is the intent NativePlaybackRequest built for the activity. */
    boolean start(String playbackId, String layerMode, Intent request, List<?> rect) {
        if (active() || webView == null) return false;
        stream = HttpUrl.parse(String.valueOf(request.getStringExtra("url")));
        if (stream == null || request.getBooleanExtra("requiresFreshStreamUrl", false)) return false;
        id = playbackId;
        mode = MODE_UNDER.equals(layerMode) ? MODE_UNDER : MODE_OVER;
        live = request.getBooleanExtra("live", false);
        hls = request.getBooleanExtra("hls", false);
        initialSeek = live ? 0 : request.getLongExtra("position", 0);
        failed = false;
        ended = false;
        started = false;
        positionVerified = false;
        fullscreen = false;
        boundsUpdates = 0;

        view = new PlayerView(activity);
        view.setBackgroundColor(Color.BLACK); // letterbox bars, else the page shows around the picture
        view.setUseController(false);
        view.setShowNextButton(false);
        view.setShowPreviousButton(false);
        view.setShowRewindButton(!live);
        view.setShowFastForwardButton(!live);
        view.setFocusable(false);
        view.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
        int index = root.indexOfChild(webView);
        root.addView(view, MODE_UNDER.equals(mode) ? index : index + 1, new FrameLayout.LayoutParams(1, 1));
        if (MODE_UNDER.equals(mode)) webView.setBackgroundColor(Color.TRANSPARENT);

        // Media3's default exception logging can include signed media URLs.
        androidx.media3.common.util.Log.setLogLevel(androidx.media3.common.util.Log.LOG_LEVEL_OFF);
        OkHttpDataSource.Factory dataSource = new OkHttpDataSource.Factory(
            NativePlaybackRequest.client(stream, request.getBundleExtra("headers"), null));
        DefaultRenderersFactory renderers = new DefaultRenderersFactory(activity)
            .setExtensionRendererMode(DefaultRenderersFactory.EXTENSION_RENDERER_MODE_ON);
        player = new ExoPlayer.Builder(activity, renderers)
            .setMediaSourceFactory(new DefaultMediaSourceFactory(dataSource))
            .setSeekBackIncrementMs(15_000)
            .setSeekForwardIncrementMs(30_000)
            .setAudioAttributes(AudioAttributes.DEFAULT, true)
            .setHandleAudioBecomingNoisy(true)
            .setUsePlatformDiagnostics(false)
            .build();
        player.setVolume(request.getFloatExtra("volume", 1f));
        stats = new PlaybackStatsListener(false, null);
        player.addAnalyticsListener(stats);
        player.addListener(new Player.Listener() {
            @Override
            public void onIsPlayingChanged(boolean isPlaying) {
                started |= isPlaying;
                if (isPlaying) activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            }

            @Override
            public void onTracksChanged(Tracks tracks) {
                if (unsupported(tracks, C.TRACK_TYPE_VIDEO) || unsupported(tracks, C.TRACK_TYPE_AUDIO)) fail();
            }

            @Override
            public void onPlaybackStateChanged(int state) {
                if (failed || player == null) return;
                if (state == Player.STATE_READY) {
                    applyInitialSeek();
                    positionVerified = true;
                }
                if (state == Player.STATE_ENDED) {
                    ended = true;
                    finish(true);
                }
            }

            @Override
            public void onPlayerError(PlaybackException error) {
                if (!hls && error.getCause() instanceof UnrecognizedInputFormatException) {
                    // A manifest may be served behind an extensionless URL or a redirect.
                    hls = true;
                    prepare();
                    return;
                }
                fail();
            }
        });
        view.setPlayer(player);
        applyBounds(rect);
        prepare();
        player.setPlayWhenReady(true);
        handler.postDelayed(logStats, 2000);
        return true;
    }

    private void prepare() {
        MediaItem.Builder media = new MediaItem.Builder().setUri(stream.toString());
        if (hls) media.setMimeType(MimeTypes.APPLICATION_M3U8);
        player.setMediaItem(media.build());
        player.prepare();
    }

    private void applyInitialSeek() {
        long seek = initialSeek;
        initialSeek = 0;
        if (seek <= 0) return;
        long length = player.getDuration();
        if (length != C.TIME_UNSET && seek >= length) return;
        if (player.isCurrentMediaItemSeekable()) player.seekTo(seek);
    }

    private static boolean unsupported(Tracks tracks, int type) {
        return tracks.containsType(type) && !tracks.isTypeSupported(type, true);
    }

    private void fail() {
        if (failed) return;
        failed = true;
        finish(true);
    }

    /**
     * The page's rectangle in CSS pixels: [x, y, width, height, viewportWidth, pageColor].
     * A zero width parks the video off-screen, for dialogs that must cover it in "over" mode.
     */
    void setBounds(String playbackId, List<?> rect) {
        if (owns(playbackId)) applyBounds(rect);
    }

    private void applyBounds(List<?> rect) {
        if (view == null || rect == null || rect.size() < 5) return;
        float[] next = new float[5];
        for (int i = 0; i < 5; i++) {
            if (!(rect.get(i) instanceof Number)) return;
            next[i] = ((Number) rect.get(i)).floatValue();
            if (Float.isNaN(next[i]) || Float.isInfinite(next[i])) return;
        }
        if (next[4] <= 0) return;
        bounds = next;
        boundsUpdates++;
        if (MODE_UNDER.equals(mode) && rect.size() > 5 && rect.get(5) instanceof String) {
            try {
                root.setBackgroundColor(Color.parseColor((String) rect.get(5)) | 0xFF000000);
            } catch (IllegalArgumentException ignored) {
                // Keep the previous color.
            }
        }
        layout();
    }

    private void layout() {
        if (view == null) return;
        FrameLayout.LayoutParams params = (FrameLayout.LayoutParams) view.getLayoutParams();
        if (fullscreen) {
            if (params.width != ViewGroup.LayoutParams.MATCH_PARENT) {
                params.width = ViewGroup.LayoutParams.MATCH_PARENT;
                params.height = ViewGroup.LayoutParams.MATCH_PARENT;
                view.setLayoutParams(params);
            }
            view.setTranslationX(0);
            view.setTranslationY(0);
            return;
        }
        if (bounds == null) return;
        // The TV layout renders a fixed CSS width, so one CSS pixel is not one device pixel.
        float scale = webView.getWidth() / bounds[4];
        int width = Math.round(bounds[2] * scale);
        int height = Math.round(bounds[3] * scale);
        if (width <= 0 || height <= 0) {
            view.setTranslationX(-2f * Math.max(1, root.getWidth()));
            return;
        }
        if (params.width != width || params.height != height) {
            params.width = width;
            params.height = height;
            view.setLayoutParams(params);
        }
        // Position changes skip the layout pass, so a scrolling page costs one property write.
        // Both views share the root's padded origin. setX/setY would depend on a layout that has not run yet.
        view.setTranslationX(bounds[0] * scale);
        view.setTranslationY(bounds[1] * scale);
    }

    void setFullscreen(String playbackId, boolean enabled) {
        if (!owns(playbackId) || view == null || fullscreen == enabled) return;
        fullscreen = enabled;
        view.setUseController(enabled);
        if (enabled) {
            view.setFocusable(true);
            view.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
            if (MODE_UNDER.equals(mode)) webView.setVisibility(View.INVISIBLE);
            layout();
            view.requestFocus();
            view.showController();
        } else {
            view.hideController();
            view.setFocusable(false);
            view.setDescendantFocusability(ViewGroup.FOCUS_BLOCK_DESCENDANTS);
            webView.setVisibility(View.VISIBLE);
            layout();
            webView.requestFocus(View.FOCUS_DOWN);
        }
        Log.i(ShellApp.TAG, "inline fullscreen=" + enabled);
    }

    /** In fullscreen the layer owns the remote: Back returns to the page rectangle. */
    boolean dispatchKeyEvent(KeyEvent event) {
        if (!fullscreen || view == null) return false;
        if (event.getKeyCode() == KeyEvent.KEYCODE_BACK) {
            if (event.getAction() == KeyEvent.ACTION_UP && !event.isCanceled()) setFullscreen(id, false);
            return true;
        }
        if (!view.dispatchKeyEvent(event) && event.getAction() == KeyEvent.ACTION_DOWN) view.showController();
        return true;
    }

    void onPause() {
        if (player == null) return;
        resumeOnForeground = player.getPlayWhenReady();
        player.pause();
    }

    void onResume() {
        if (player != null && resumeOnForeground) player.play();
    }

    /** End the session. With {@code report} the page receives the playback result. */
    void finish(boolean report) {
        if (!active()) return;
        String finished = id;
        Intent result = report ? result() : null;
        handler.removeCallbacks(logStats);
        id = null;
        if (player != null) {
            view.setPlayer(null);
            player.release();
            player = null;
        }
        activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        root.removeView(view);
        view = null;
        bounds = null;
        if (fullscreen || MODE_UNDER.equals(mode)) {
            webView.setVisibility(View.VISIBLE);
            webView.setBackgroundColor(Color.BLACK);
            root.setBackgroundColor(Color.BLACK);
        }
        if (fullscreen) webView.requestFocus(View.FOCUS_DOWN);
        fullscreen = false;
        Log.i(ShellApp.TAG, "inline finished failed=" + failed + " ended=" + ended);
        host.onInlinePlaybackFinished(finished, result);
    }

    private Intent result() {
        long duration = 0;
        long position = 0;
        if (player != null && !live && positionVerified) {
            duration = Math.max(0, player.getDuration());
            position = Math.max(0, player.getCurrentPosition());
            if (duration > 0) position = Math.min(duration, position);
        }
        boolean completed = ended && started && !live;
        if (completed && player != null) {
            duration = Math.max(1000, Math.max(player.getDuration(), player.getCurrentPosition()));
            position = duration;
        }
        long played = stats == null ? 0 : stats.getCombinedPlaybackStats().getTotalPlayTimeMs();
        return new Intent().putExtra("savedAt", System.currentTimeMillis())
            .putExtra("position", position).putExtra("duration", duration)
            .putExtra("played", played).putExtra("started", started)
            .putExtra("ended", completed || (live && ended)).putExtra("failed", failed);
    }
}
