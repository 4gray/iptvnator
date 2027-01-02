package org.tvshell.iptvnator.ui;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.DisplayMetrics;
import android.util.Log;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.webkit.ConsoleMessage;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.ValueCallback;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import android.widget.Toast;
import androidx.activity.ComponentActivity;

import androidx.webkit.WebMessageCompat;
import androidx.webkit.ScriptHandler;
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;

import org.json.JSONObject;
import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;
import org.tvshell.iptvnator.ShellApp;
import org.tvshell.iptvnator.backend.DiagnosticRedactor;
import org.tvshell.iptvnator.backend.ShellSite;
import org.tvshell.iptvnator.server.TvShellServer;

import java.util.Collections;
import java.util.List;
import java.util.Map;

/**
 * Full-screen WebView showing the bundled IPTVnator PWA from the embedded
 * server. Remote-control keys that the page cannot see as plain key events
 * (Back, Menu, media keys) are forwarded to the TV layer (tv.js).
 */
public class MainActivity extends ComponentActivity {

    private static final int NATIVE_PLAYBACK_REQUEST = 7103;
    private static final int EXTERNAL_PLAYBACK_REQUEST = 7104;
    private static final long LONG_PRESS_MS = 650;
    /**
     * How long the web app may take to report readiness before the error panel explains the
     * situation; doubled once while the page is still being fetched (a cold start on a slow stick
     * right after an update parses the whole bundle again).
     */
    private static final long READY_TIMEOUT_MS = 30_000;
    private static final long HOSTED_READY_TIMEOUT_MS = 8_000;
    /** A main-frame load error from the loopback server is retried once, after the server is restarted. */
    private static final long LOAD_RETRY_DELAY_MS = 1_200;
    /** Renderer deaths are counted across Activity recreations; a burst means the page itself is the problem. */
    private static final long RENDERER_DEATH_WINDOW_MS = 60_000;
    private static final int RENDERER_DEATH_LIMIT = 3;
    private static final String STATE_URL = "url";
    private static final String STATE_PLAYBACK_ID = "nativePlaybackId";
    private static final String STATE_PLAYBACK_CONTENT = "nativePlaybackContent";
    private static final String STATE_PLAYBACK_CHECKPOINT = "nativePlaybackCheckpoint";
    private static final String STATE_EXTERNAL_ID = "externalPlaybackId";
    private static final String STATE_EXTERNAL_CONTENT = "externalPlaybackContent";
    private static final String STATE_EXTERNAL_PACKAGE = "externalPlaybackPackage";
    private static int rendererDeaths;
    private static long lastRendererDeathAt;

    private WebView webView;
    private String bridgeOrigin;
    private String loadedConnection;
    private String offlineOrigin;
    private HostedAccessFlow accessFlow;
    private static String pendingPairingAction;
    private static PairingLink.CloudflareInvite pendingPairingInvite;
    private volatile HostedAccessSession accessSession;
    private NasLibrarySession nasLibrary;
    private volatile String bundledUiOrigin;
    private volatile TvShellServer bundledAccessSite;
    private HostedAccessBridge accessBridge;
    private HostedServerInspection serverInspection;

    private String effectiveLibraryOrigin() {
        String preferred = prefs.hostedOrigin();
        return preferred.equals(offlineOrigin) ? "" : preferred;
    }
    private String activeOrigin;
    private ScriptHandler shellScript;

    private String nativePlaybackId;
    private String lastNativePlaybackRequestId;
    private Bundle nativePlaybackContent;
    private NativePlaybackCheckpoints nativePlaybackCheckpoints;
    private InlinePlayerLayer inlinePlayer;
    private boolean nativePlaybackDocumentCurrent;
    private Runnable pendingNativePlaybackResult;
    private String externalPlaybackId;
    private Bundle externalPlaybackContent;
    private String externalPlaybackPackage;
    private final WebFileChooser fileChooser = new WebFileChooser(this);
    private HostedPairingFlow pairing;
    private LibraryQrScanner libraryQrScanner;
    private final PairingAttempts connectionAttempts = new PairingAttempts();
    private AlertDialog connectionDialog;
    private FrameLayout root;
    private TouchWindowInsets touchWindowInsets;
    private boolean tvDevice;
    private View splash;
    private View errorPanel;
    private TextView errorText;
    private View customView;
    private WebChromeClient.CustomViewCallback customViewCallback;
    private Prefs prefs;
    private TvShellServer server;
    private long menuDownAt;
    private boolean menuLongPressFired;
    private String lastOfferedUrl;
    private long lastOfferedAt;
    private AlertDialog externalDialog;
    private boolean resumed;
    private boolean pageReady;
    private boolean pageFinished;
    private boolean watchdogExtended;
    private boolean loadRetried;
    private boolean webViewUnavailable;
    private int loadedLayoutWidth;
    private int loadedScreenWidth;
    private String restoreUrl;
    /** The route at the last pause, for the relaunch after the system reclaimed the hidden renderer. */
    private String lastRoute;
    private long backDownAt;
    private boolean backLongPressFired;
    private String lastConsoleError;
    private final Handler handler = new Handler(Looper.getMainLooper());
    /** Fires when the page never reported itself ready: a too-old WebView fails to parse the bundle silently. */
    private final Runnable readyWatchdog = new Runnable() {
        @Override
        public void run() {
            if (pageReady || errorPanel.getVisibility() == View.VISIBLE) return;
            if (loadsRemotePage() && fallbackToLocalLibrary()) return;
            if (!pageFinished && !watchdogExtended) {
                // Still fetching and parsing: slow, not broken. One more period before giving up.
                watchdogExtended = true;
                Log.i(ShellApp.TAG, "page still loading after " + READY_TIMEOUT_MS + " ms, waiting once more");
                handler.postDelayed(this, READY_TIMEOUT_MS);
                return;
            }
            showLoadTimeout();
        }
    };
    /** The one retry of a main-frame load the loopback server did not answer. */
    private final Runnable loadRetry = new Runnable() {
        @Override
        public void run() {
            if (!isFinishing() && !isDestroyed() && !pageReady) load();
        }
    };

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = new Prefs(this);
        pairing = new HostedPairingFlow(this);
        libraryQrScanner = new LibraryQrScanner(this, prefs, pairing);
        nativePlaybackCheckpoints = new NativePlaybackCheckpoints(this);
        if (savedInstanceState != null) {
            restoreUrl = savedInstanceState.getString(STATE_URL);
            nativePlaybackId = savedInstanceState.getString(STATE_PLAYBACK_ID);
            nativePlaybackContent = savedInstanceState.getBundle(STATE_PLAYBACK_CONTENT);
            Bundle checkpoints = savedInstanceState.getBundle(STATE_PLAYBACK_CHECKPOINT);
            if (checkpoints != null) {
                for (String id : checkpoints.keySet()) {
                    Bundle checkpoint = checkpoints.getBundle(id);
                    if (checkpoint != null) nativePlaybackCheckpoints.save(checkpoint);
                }
            }
            // A for-result external launch in flight when the system recreated us: without this
            // the result arrives with no content and the resume position is dropped silently.
            externalPlaybackId = savedInstanceState.getString(STATE_EXTERNAL_ID);
            externalPlaybackContent = savedInstanceState.getBundle(STATE_EXTERNAL_CONTENT);
            externalPlaybackPackage = savedInstanceState.getString(STATE_EXTERNAL_PACKAGE);
        }
        setContentView(R.layout.activity_main);
        accessFlow = new HostedAccessFlow(this);
        if (Intent.ACTION_VIEW.equals(getIntent().getAction())) acceptAccessCallback(getIntent());
        root = findViewById(R.id.root);
        tvDevice = Prefs.isTvDevice(this);
        touchWindowInsets = new TouchWindowInsets(this, root);
        splash = findViewById(R.id.splash);
        errorPanel = findViewById(R.id.error_panel);
        errorText = findViewById(R.id.error_text);
        Button retry = findViewById(R.id.error_retry);
        Button settings = findViewById(R.id.error_settings);
        retry.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                load();
            }
        });
        settings.setOnClickListener(new View.OnClickListener() {
            @Override
            public void onClick(View v) {
                openSettings();
            }
        });

        // The WebView is created in code, not inflated: when the system WebView is missing, disabled
        // or being updated (Amazon WebView updates in the background), its constructor throws an
        // AndroidRuntimeException, which from the inflater would kill the app before any message.
        try {
            webView = new WebView(this);
            WebView.setWebContentsDebuggingEnabled(prefs.webDebug() || isDebugBuild());
        } catch (RuntimeException e) {
            Log.e(ShellApp.TAG, "WebView unavailable", e);
            webView = null;
            webViewUnavailable = true;
            server = ShellApp.currentServer();
            loadedLayoutWidth = selectedLayoutWidth();
            showError(getString(R.string.webview_unavailable) + "\n" + e);
            return;
        }
        webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        inlinePlayer = new InlinePlayerLayer(this, root, webView, this::completeInlinePlayback);
        acceptInlinePlaybackMode(getIntent());
        root.addView(webView, 0, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
        WebSettings s = webView.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        s.setDisplayZoomControls(false);
        s.setTextZoom(100);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setJavaScriptCanOpenWindowsAutomatically(false);
        s.setUserAgentString(s.getUserAgentString() + " IPTVnator/" + versionName());
        webView.setBackgroundColor(Color.BLACK);
        webView.setFocusable(true);
        webView.setFocusableInTouchMode(true);
        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri url = request.getUrl();
                if (!HostedOrigin.isAccessUiHost(url.getHost())) return null;
                String uiOrigin = bundledUiOrigin;
                TvShellServer site = bundledAccessSite;
                String path = url.getEncodedPath();
                if (uiOrigin == null || site == null || !HostedOrigin.sameOrigin(uiOrigin, url.toString())
                    || "/api".equals(path) || (path != null && path.startsWith("/api/"))) {
                    return new WebResourceResponse("text/plain", "UTF-8", 404, "Unavailable",
                        Collections.emptyMap(), null);
                }
                return site.bundledResource(path);
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                if (!request.isForMainFrame()) return false;
                Uri uri = request.getUrl();
                if (activeOrigin != null && HostedOrigin.sameOrigin(activeOrigin, uri.toString())) return false;
                // Redirects never grant a new origin access to the shell or open a browser implicitly.
                if (request.isRedirect() || !request.hasGesture()) return true;
                // Outside links (YouTube trailers, provider sites): hand http(s) to the system, the
                // same allowlist as the Electron shell. Any other scheme stays inside the shell.
                String scheme = uri.getScheme();
                if (!"http".equalsIgnoreCase(scheme) && !"https".equalsIgnoreCase(scheme)) {
                    Log.w(ShellApp.TAG, "blocked navigation to scheme " + scheme);
                    return true;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (RuntimeException e) {
                    toast(getString(R.string.cannot_open_link));
                }
                return true;
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (!request.isForMainFrame()) return;
                int code = error.getErrorCode();
                boolean serverUnreachable = code == ERROR_CONNECT || code == ERROR_HOST_LOOKUP || code == ERROR_TIMEOUT
                    || code == ERROR_IO || code == ERROR_FAILED_SSL_HANDSHAKE;
                if (!HostedOrigin.sameOrigin(activeOrigin, request.getUrl().toString())) return;
                if (serverUnreachable && fallbackToLocalLibrary()) return;
                if (serverUnreachable && !loadRetried) {
                    // The embedded server was not answering (its thread died while the app sat in the
                    // background, or the process was restored before it listened): load() restarts it.
                    loadRetried = true;
                    Log.w(ShellApp.TAG, "main frame load failed (" + code + "), restarting the server and retrying once");
                    handler.removeCallbacks(loadRetry);
                    handler.postDelayed(loadRetry, LOAD_RETRY_DELAY_MS);
                    return;
                }
                showError(getString(R.string.load_error, String.valueOf(error.getDescription()), String.valueOf(code)));
            }

            /** The server answered the page itself with an error (the bundle missing from the APK, out of memory). */
            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                if (!request.isForMainFrame()) return;
                if (!HostedOrigin.sameOrigin(activeOrigin, request.getUrl().toString())) return;
                if (errorResponse.getStatusCode() >= 500 && fallbackToLocalLibrary()) return;
                showError(getString(R.string.load_error, String.valueOf(errorResponse.getReasonPhrase()), String.valueOf(errorResponse.getStatusCode())));
            }

            @Override
            public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (serverInspection != null) serverInspection.cancel();
                pendingNativePlaybackResult = null;
                if (nativePlaybackId != null || !nativePlaybackCheckpoints.isEmpty()) {
                    nativePlaybackDocumentCurrent = false;
                    pageReady = false;
                }
                // A reload never runs the page's own teardown: keep the position, drop the layer.
                if (inlinePlayer != null) inlinePlayer.finish(true);
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                boolean first = !pageFinished;
                pageFinished = true;
                if (!resumed) js("window.__tvShell && typeof window.__tvShell.setForeground === 'function' && window.__tvShell.setForeground(false)");
                if (first && !pageReady && errorPanel.getVisibility() != View.VISIBLE
                        && !loadsRemotePage()) {
                    // The bundle has run: Angular's bootstrap (IndexedDB, playlists) gets a period of its own.
                    armWatchdog();
                }
                // Never take the focus away from the error panel (an error page commits after onReceivedError).
                if (loadedLayoutWidth != ShellSite.DEVICE_VIEWPORT && errorPanel.getVisibility() != View.VISIBLE) {
                    view.requestFocus(View.FOCUS_DOWN);
                }
            }

            /** The sandboxed renderer died (OOM abort or system kill). Unhandled, Chromium crashes or kills the app. */
            @Override
            public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                if (serverInspection != null) serverInspection.cancel();
                if (accessBridge != null) { accessBridge.close(); accessBridge = null; }
                fileChooser.cancel();
                if (inlinePlayer != null) inlinePlayer.finish(false);
                boolean crashed = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && detail.didCrash();
                long now = SystemClock.uptimeMillis();
                if (crashed || resumed) {
                    // The system reclaiming the hidden renderer while another app (VLC, the launcher) is in
                    // front is routine on a 1 GB device, not a sign that the page is broken: not counted.
                    rendererDeaths = now - lastRendererDeathAt < RENDERER_DEATH_WINDOW_MS ? rendererDeaths + 1 : 1;
                    lastRendererDeathAt = now;
                }
                Log.w(ShellApp.TAG, "web renderer gone (crashed=" + crashed + ", resumed=" + resumed + ", count=" + rendererDeaths + ")");
                if (resumed) lastRoute = null; // a death in front reloads the start view
                handler.removeCallbacks(readyWatchdog);
                handler.removeCallbacks(loadRetry);
                root.removeView(view);
                view.destroy();
                webView = null; // every remaining use is null-guarded
                nativePlaybackDocumentCurrent = false;
                if (resumed) {
                    toast(getString(R.string.renderer_restarted));
                    recreate(); // new Activity + WebView; ShellApp keeps the server
                }
                return true;
            }
        });
        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (activeOrigin == null || !HostedOrigin.sameOrigin(activeOrigin, view.getUrl())) {
                    callback.onReceiveValue(null);
                    return true;
                }
                return fileChooser.show(callback, params);
            }

            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                if (message.messageLevel() == ConsoleMessage.MessageLevel.ERROR) {
                    lastConsoleError = DiagnosticRedactor.redact(message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                    Log.w(ShellApp.TAG, "[console] " + lastConsoleError);
                    // A bundle this engine cannot parse: show the diagnostics now rather than after the timeout.
                    if (!pageReady && message.message().startsWith("Uncaught SyntaxError")) {
                        handler.removeCallbacks(readyWatchdog);
                        showLoadTimeout();
                    }
                }
                // Handled here: do not delegate the original, unsanitized message to WebView.
                return true;
            }

            @Override
            public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) {
                    callback.onCustomViewHidden();
                    return;
                }
                customView = view;
                customViewCallback = callback;
                updatePresentation();
                root.addView(view, new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT));
                webView.setVisibility(View.GONE);
                view.setFocusable(true);
                // The fullscreen view is a wrapper around Chromium's content view. A focusable
                // ViewGroup takes focus itself (FOCUS_BEFORE_DESCENDANTS), and then the remote's
                // keys stop at the wrapper and never reach the page: give the inner view focus.
                if (view instanceof ViewGroup) {
                    ((ViewGroup) view).setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
                }
                view.requestFocus();
            }

            @Override
            public void onHideCustomView() {
                hideCustomView();
            }
        });

        if (rendererDeaths >= RENDERER_DEATH_LIMIT && SystemClock.uptimeMillis() - lastRendererDeathAt < RENDERER_DEATH_WINDOW_MS) {
            rendererDeaths = 0;
            server = ShellApp.currentServer(); // so the diagnostics show the port
            loadedLayoutWidth = selectedLayoutWidth(); // and the layout; also keeps onResume() from reloading over the panel
            showError(getString(R.string.renderer_gone_loop));
        } else {
            load();
        }
    }

    /**
     * Stand switch: {@code adb shell am start -n <app>/.ui.MainActivity --es inlinePlayback under}
     * ("over", "under" or "off"). Only a debuggable build or one with WebView debugging turned on listens.
     */
    private void acceptInlinePlaybackMode(Intent intent) {
        String mode = intent == null ? null : intent.getStringExtra("inlinePlayback");
        if (mode == null || !(prefs.webDebug() || isDebugBuild())) return;
        intent.removeExtra("inlinePlayback");
        prefs.setInlinePlayback(mode);
        updateNativePlaybackAvailability();
    }

    private boolean isDebugBuild() {
        return (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (RuntimeException | android.content.pm.PackageManager.NameNotFoundException e) {
            return "0";
        }
    }

    private void load() {
        if (webView == null) {
            recreate();
            return;
        }
        if (inlinePlayer != null) inlinePlayer.finish(false); // its page is going away
        errorPanel.setVisibility(View.GONE);
        splash.setVisibility(View.VISIBLE);
        pageReady = false;
        nativePlaybackDocumentCurrent = false;
        pageFinished = false;
        watchdogExtended = false;
        lastConsoleError = null;
        handler.removeCallbacks(readyWatchdog);
        handler.removeCallbacks(loadRetry);
        setKeepScreenOn(true); // through the splash; the page then reports its playback state
        loadedLayoutWidth = selectedLayoutWidth();
        loadedScreenWidth = screenCssWidth(this);
        boolean tvLayout = loadedLayoutWidth != ShellSite.DEVICE_VIEWPORT;
        webView.getSettings().setUseWideViewPort(tvLayout);
        webView.getSettings().setLoadWithOverviewMode(tvLayout);
        webView.setInitialScale(0);
        updatePresentation();
        loadedConnection = effectiveLibraryOrigin();
        boolean nasSelected = !loadedConnection.isEmpty() && prefs.usesNasLibrary();
        nasLibrary = nasSelected ? NasLibrarySession.load(new PairedCredentialStore(this), loadedConnection) : null;
        accessSession = nasSelected ? null : HostedAccessSession.load(this, loadedConnection);
        bundledUiOrigin = nasLibrary != null ? nasLibrary.uiOrigin : accessSession != null ? accessSession.uiOrigin : null;
        if (nasSelected && nasLibrary == null) {
            fallbackToLocalLibrary();
            return;
        }
        server = loadedConnection.isEmpty() || bundledUiOrigin != null ? ((ShellApp) getApplication()).ensureServer() : null;
        bundledAccessSite = bundledUiOrigin != null ? server : null;
        if (server == null && (loadedConnection.isEmpty() || bundledUiOrigin != null)) {
            showError(getString(R.string.server_error));
            return;
        }
        if (!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)
            || (!loadedConnection.isEmpty() && !WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT))) {
            showError(getString(loadedConnection.isEmpty() ? R.string.webview_bridge_unavailable : R.string.hosted_webview_upgrade));
            return;
        }
        activeOrigin = bundledUiOrigin != null ? bundledUiOrigin
            : loadedConnection.isEmpty() ? "http://127.0.0.1:" + server.port() : loadedConnection;
        try {
            bindBridge(activeOrigin, !loadedConnection.isEmpty());
        } catch (IOException | RuntimeException e) {
            showError(getString(R.string.hosted_webview_upgrade));
            return;
        }
        if (server != null) {
            if (loadedConnection.isEmpty() && ShellApp.onFallbackPort()) toast(getString(R.string.port_fallback, prefs.serverPort(), server.port()));
            server.setLayoutWidth(loadedLayoutWidth);
            server.setScreenWidth(loadedScreenWidth);
        }
        String defaultPath = !tvDevice && loadedConnection.isEmpty() && offlineOrigin != null
            ? "/workspace/settings/server" : "/";
        String url = restoreUrl != null && HostedOrigin.sameOrigin(activeOrigin, restoreUrl)
            ? restoreUrl : activeOrigin + defaultPath;
        restoreUrl = null;
        webView.setVisibility(View.VISIBLE);
        webView.loadUrl(url);
        if (loadedLayoutWidth != ShellSite.DEVICE_VIEWPORT) webView.requestFocus(View.FOCUS_DOWN);
        armWatchdog();
    }

    private void bindBridge(String origin, boolean hosted) throws IOException {
        if (serverInspection != null) {
            serverInspection.cancel();
            serverInspection = null;
            WebViewCompat.removeWebMessageListener(webView, "HostedServerInspection");
        }
        if (accessBridge != null) {
            accessBridge.close();
            accessBridge = null;
            WebViewCompat.removeWebMessageListener(webView, "HostedAccessApi");
        }
        if (bridgeOrigin != null) {
            WebViewCompat.removeWebMessageListener(webView, "TvShell");
            WebViewCompat.removeWebMessageListener(webView, "HostedPairing");
        }
        if (shellScript != null) { shellScript.remove(); shellScript = null; }
        bridgeOrigin = origin;
        if (!tvDevice && WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            HostedServerInspection inspector = new HostedServerInspection(this, hosted ? origin : null);
            serverInspection = inspector;
            WebViewCompat.addWebMessageListener(webView, "HostedServerInspection", Collections.singleton(origin),
                (view, message, source, mainFrame, reply) -> {
                    if (view == webView && mainFrame && serverInspection == inspector && canManageLibrary()
                        && HostedOrigin.sameOrigin(origin, view.getUrl()) && HostedOrigin.sameOrigin(origin, source.toString())
                        && message.getType() == WebMessageCompat.TYPE_STRING) inspector.receive(message.getData(), reply);
                });
        }
        TvShellBridge bridge = new TvShellBridge(this);
        WebViewCompat.addWebMessageListener(webView, "TvShell", Collections.singleton(origin),
            (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                if (view == webView && isMainFrame && origin.equals(bridgeOrigin)
                    && HostedOrigin.sameOrigin(origin, sourceOrigin.toString())
                    && message.getType() == WebMessageCompat.TYPE_STRING) {
                    bridge.receive(message.getData());
                }
            });
        if (bundledUiOrigin != null) {
            accessBridge = new HostedAccessBridge(this, webView, origin, accessSession, nasLibrary);
            String bootstrap;
            try (InputStream input = getAssets().open("tvshell/hosted-access-api.js");
                 ByteArrayOutputStream bytes = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[4096];
                int count;
                while ((count = input.read(buffer)) != -1) bytes.write(buffer, 0, count);
                bootstrap = bytes.toString("UTF-8");
            }
            shellScript = WebViewCompat.addDocumentStartJavaScript(webView,
                "if (window === window.top) {\n" + libraryConnectionScript(true)
                    + "window.__iptvnatorHostedAccessInstance=" + JSONObject.quote(nasLibrary != null ? nasLibrary.instance : accessSession.instance)
                    + ";\n" + bootstrap + "\n}", Collections.singleton(origin));
        } else if (hosted) {
            PairedCredentialStore credentials = new PairedCredentialStore(this);
            if (credentials.contains(origin)) {
                WebViewCompat.addWebMessageListener(webView, "HostedPairing", Collections.singleton(origin),
                    (view, message, sourceOrigin, isMainFrame, replyProxy) -> {
                        if (view != webView || !isMainFrame || !origin.equals(bridgeOrigin)
                            || !origin.equals(prefs.hostedOrigin())
                            || !HostedOrigin.sameOrigin(origin, sourceOrigin.toString())
                            || message.getType() != WebMessageCompat.TYPE_STRING) return;
                        try {
                            String data = message.getData();
                            if (data == null || data.length() > 1024) return;
                            org.json.JSONObject request = new org.json.JSONObject(data);
                            String instance = request.optString("instanceId", "");
                            if (instance.isEmpty() || instance.length() > 200) return;
                            if ("forget".equals(request.optString("action"))) {
                                boolean forgotten = credentials.forget(origin, instance);
                                replyProxy.postMessage(new org.json.JSONObject().put("forgotten", forgotten).toString());
                            } else if ("credential".equals(request.optString("action"))) {
                                String token = credentials.read(origin, instance);
                                replyProxy.postMessage(new org.json.JSONObject()
                                    .put("token", token == null ? org.json.JSONObject.NULL : token).toString());
                            }
                        } catch (org.json.JSONException | RuntimeException ignored) {
                            // Never log native messages or credential values.
                        }
                    });
            }
            ByteArrayOutputStream bytes = new ByteArrayOutputStream();
            try (InputStream in = getAssets().open("tvshell/tv.js")) {
                byte[] buffer = new byte[8192];
                int count;
                while ((count = in.read(buffer)) != -1) bytes.write(buffer, 0, count);
            }
            String tvScript = bytes.toString("UTF-8");
            bytes.reset();
            try (InputStream in = getAssets().open("tvshell/hosted-layout.js")) {
                byte[] buffer = new byte[4096];
                int count;
                while ((count = in.read(buffer)) != -1) bytes.write(buffer, 0, count);
            }
            String bootstrap = libraryConnectionScript(true)
                + "window.__tvShellTouchLayout=" + (loadedLayoutWidth == ShellSite.DEVICE_VIEWPORT)
                + ";window.__tvShellViewport=\"" + ShellSite.viewport(loadedLayoutWidth, loadedScreenWidth) + "\";\n";
            shellScript = WebViewCompat.addDocumentStartJavaScript(webView,
                "if (window === window.top) {\n" + bootstrap + bytes.toString("UTF-8") + "\n" + tvScript + "\n}", Collections.singleton(origin));
        } else if (WebViewFeature.isFeatureSupported(WebViewFeature.DOCUMENT_START_SCRIPT)) {
            shellScript = WebViewCompat.addDocumentStartJavaScript(webView,
                "if (window === window.top) {\n" + libraryConnectionScript(false) + "}", Collections.singleton(origin));
        }
    }

    private String libraryConnectionScript(boolean hosted) {
        if (tvDevice) return "";
        // During a temporary fallback, the embedded app still offers the selected server.
        String savedOrigin = hosted ? loadedConnection : prefs.hostedOrigin();
        PairedCredentialStore credentials = new PairedCredentialStore(this);
        boolean paired = !savedOrigin.isEmpty() && (prefs.usesNasLibrary()
            ? credentials.contains(NasLibrarySession.storageKey(savedOrigin))
            : credentials.contains(savedOrigin) || credentials.contains(HostedAccessSession.storageKey(savedOrigin)));
        return "window.__tvShellLibraryConnection={origin:" + JSONObject.quote(loadedConnection)
            + ",savedOrigin:" + JSONObject.quote(savedOrigin)
            + ",nas:" + (nasLibrary != null)
            + ",offline:" + (!hosted && prefs.hostedOrigin().equals(offlineOrigin))
            + ",paired:" + paired
            + ",approvalOrigin:" + JSONObject.quote(hosted ? "" : prefs.approvalOrigin())
            + ",canScanQr:" + LibraryQrScanner.available(this) + "};\n";
    }

    boolean connectScannedLibrary(String scanned) {
        if (scanned == null || scanned.length() > 2048 || isFinishing() || isDestroyed()) return false;
        PairingLink.CloudflareInvite invite = PairingLink.scannedCloudflareInvite(scanned);
        if (invite != null) {
            offerScannedCloudflareLibrary(invite);
            return true;
        }
        try {
            Uri uri = Uri.parse(scanned);
            String path = uri.getEncodedPath();
            if (uri.getEncodedQuery() != null || (path != null && !path.isEmpty() && !"/".equals(path))) return false;
            String origin = HostedOrigin.normalize(uri.buildUpon().path(null).fragment(null).build().toString());
            String fragment = uri.getFragment();
            if (fragment != null || !"http".equals(uri.getScheme()) || uri.getPort() != 4334) return false;
            if (!PairingLink.privateIpv4(uri.getHost())) return false;
            handler.postDelayed(() -> connectLibrary(origin), 100);
            return true;
        } catch (IllegalArgumentException e) { return false; }
    }

    static boolean openScannedCloudflareLibrary(Activity settings, String scanned) {
        PairingLink.CloudflareInvite invite = PairingLink.scannedCloudflareInvite(scanned);
        if (invite == null || settings.isFinishing() || settings.isDestroyed()) return false;
        // MainActivity is exported for OAuth callbacks. Keep the invitation in
        // process and use a one-time action to match the Settings handoff.
        pendingPairingInvite = invite;
        pendingPairingAction = java.util.UUID.randomUUID().toString();
        settings.startActivity(new Intent(settings, MainActivity.class).setAction(pendingPairingAction));
        settings.finish();
        return true;
    }

    private void acceptSettingsPairing(Intent intent) {
        if (pendingPairingAction == null || !pendingPairingAction.equals(intent.getAction())) return;
        PairingLink.CloudflareInvite invite = pendingPairingInvite;
        pendingPairingAction = null;
        pendingPairingInvite = null;
        offerScannedCloudflareLibrary(invite);
    }

    private void offerScannedCloudflareLibrary(PairingLink.CloudflareInvite invite) {
        accessFlow.cancel();
        accessFlow.offer(invite.origin, invite.instance, invite.inviteId);
    }

    void offerAccessSignIn(String origin, String instance) {
        if (origin.equals(prefs.hostedOrigin())) accessFlow.offer(origin, instance);
    }

    void reportAccessDeviceStatus(HostedAccessSession session, String status) {
        if (session != accessSession || !session.origin.equals(prefs.hostedOrigin())
            || isFinishing() || isDestroyed()) return;
        if ("revoked".equals(status)) {
            if (!session.forget()) return;
            prefs.setHostedOrigin("");
            offlineOrigin = null;
            reloadLibraryFromSettings();
            toast(getString(R.string.access_device_revoked));
        } else {
            accessFlow.deviceRegistrationRequired();
        }
    }

    void useAccessLibrary(String origin) {
        prefs.setHostedOrigin(origin);
        reloadPairedLibrary();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        acceptInlinePlaybackMode(intent);
        if (Intent.ACTION_VIEW.equals(intent.getAction())) acceptAccessCallback(intent);
        else acceptSettingsPairing(intent);
    }

    private void acceptAccessCallback(Intent intent) {
        Uri uri = intent.getData();
        boolean claimedByTv = TvOAuthCompletion.handle(this, intent);
        intent.setData(null);
        routeAccessCallback(uri, claimedByTv, link -> {
            String request = TvApprovalLink.request(link);
            if (request == null || !libraryQrScanner.openTvPairingLink(request))
                toast(getString(R.string.scan_tv_invalid));
        }, accessFlow::callback);
    }

    /** Both OAuth flows share a callback URI; only a claimed TV state stops routing. */
    static void routeAccessCallback(Uri uri, boolean claimedByTv,
                                    java.util.function.Consumer<Uri> approval,
                                    java.util.function.Consumer<Uri> phone) {
        if (claimedByTv) return;
        if (uri != null && "iptvnator".equals(uri.getScheme()) && "approve-tv".equals(uri.getHost())) {
            approval.accept(uri);
            return;
        }
        phone.accept(uri);
    }

    private boolean loadsRemotePage() {
        return loadedConnection != null && !loadedConnection.isEmpty() && bundledUiOrigin == null;
    }

    /** (Re)starts the ready watchdog for a full period; while paused onResume() does it. */
    private void armWatchdog() {
        handler.removeCallbacks(readyWatchdog);
        if (!resumed) return; // startup time in the background does not count
        handler.postDelayed(readyWatchdog, loadsRemotePage() ? HOSTED_READY_TIMEOUT_MS : READY_TIMEOUT_MS);
    }

    private boolean fallbackToLocalLibrary() {
        if (loadedConnection == null || loadedConnection.isEmpty()
            || !loadedConnection.equals(prefs.hostedOrigin()) || isFinishing() || isDestroyed()) return false;
        offlineOrigin = loadedConnection;
        restoreUrl = null;
        webView.stopLoading();
        load();
        toast(getString(R.string.connection_offline_local));
        return true;
    }

    /** The screen stays on only while the page plays something (and during the start-up splash). */
    void setKeepScreenOn(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /** The page never reported itself ready (or cannot be parsed): the error panel with the diagnostics. */
    private void showLoadTimeout() {
        if (pageReady || errorPanel.getVisibility() == View.VISIBLE) return;
        String message = getString(R.string.load_timeout);
        if (lastConsoleError != null) message += "\n" + lastConsoleError;
        showError(message);
    }

    private void showError(String message) {
        setKeepScreenOn(false);
        splash.setVisibility(View.GONE);
        errorText.setText(message + "\n\n" + diagnostics());
        errorPanel.setVisibility(View.VISIBLE);
        updatePresentation();
        errorPanel.findViewById(R.id.error_retry).requestFocus();
    }

    /** Screen width in CSS px at scale 1 (Android dp): 960 on a 1080p Fire TV. */
    static int screenCssWidth(android.content.Context context) {
        DisplayMetrics dm = context.getResources().getDisplayMetrics();
        return dm.density > 0 ? Math.round(dm.widthPixels / dm.density) : 0;
    }

    /** "1920×1080 px, density 2.0 → 960 px CSS" for the diagnostics. */
    static String screenInfo(android.content.Context context) {
        DisplayMetrics dm = context.getResources().getDisplayMetrics();
        return dm.widthPixels + "\u00d7" + dm.heightPixels + " px, density " + dm.density + " \u2192 " + screenCssWidth(context) + " px CSS";
    }

    String diagnostics() {
        String chrome = "?";
        String webViewPackage = "";
        try {
            String ua = WebSettings.getDefaultUserAgent(this);
            int at = ua.indexOf("Chrome/");
            if (at >= 0) {
                int end = ua.indexOf(' ', at);
                chrome = ua.substring(at + 7, end > 0 ? end : ua.length());
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                android.content.pm.PackageInfo info = WebView.getCurrentWebViewPackage();
                if (info != null) webViewPackage = info.packageName + " " + info.versionName;
            }
        } catch (RuntimeException e) {
            // The system WebView is missing, disabled or being updated: the rest still helps.
            webViewPackage = "unavailable (" + e.getClass().getSimpleName() + ")";
        }
        String port = server == null ? "-" : String.valueOf(server.port());
        if (server != null && ShellApp.onFallbackPort()) port += " (temporary, saved data on " + prefs.serverPort() + ")";
        String layout = loadedLayoutWidth == ShellSite.DEVICE_VIEWPORT ? "device-width" : String.valueOf(loadedLayoutWidth);
        return getString(R.string.diagnostics, chrome, webViewPackage, Build.MODEL, Build.VERSION.RELEASE,
            port, screenInfo(this) + ", layout " + layout);
    }

    // ------------------------------------------------------------- keys
    // ComponentActivity inherits this Activity callback from androidx.core, where
    // it is library-restricted. Preserve its dispatch to focused native controls.
    @SuppressLint("RestrictedApi")
    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int code = event.getKeyCode();
        int action = event.getAction();
        if (inlinePlayer != null && inlinePlayer.dispatchKeyEvent(event)) return true;
        if (customView == null && errorPanel.getVisibility() == View.VISIBLE) {
            // The WebView underneath stays focusable: keys must land on the panel's buttons.
            View focus = getCurrentFocus();
            if (focus == null || focus == webView) errorPanel.findViewById(R.id.error_retry).requestFocus();
            return super.dispatchKeyEvent(event);
        }
        switch (code) {
            case KeyEvent.KEYCODE_BACK:
                // A held Back opens the shell settings: remotes without a Menu key (Google TV, HDMI-CEC).
                if (action == KeyEvent.ACTION_DOWN) {
                    if (event.getRepeatCount() == 0) {
                        backDownAt = SystemClock.uptimeMillis();
                        backLongPressFired = false;
                    } else if (!backLongPressFired && SystemClock.uptimeMillis() - backDownAt >= LONG_PRESS_MS) {
                        backLongPressFired = true;
                        openSettings();
                    }
                } else if (action == KeyEvent.ACTION_UP) {
                    if (!backLongPressFired && !event.isCanceled()) handleBack();
                    backLongPressFired = false;
                }
                return true;
            case KeyEvent.KEYCODE_MENU:
            case KeyEvent.KEYCODE_TV_MEDIA_CONTEXT_MENU: // HDMI-CEC remotes
            case KeyEvent.KEYCODE_BUTTON_Y: // game controllers
                if (action == KeyEvent.ACTION_DOWN) {
                    if (event.getRepeatCount() == 0) {
                        menuDownAt = SystemClock.uptimeMillis();
                        menuLongPressFired = false;
                    } else if (!menuLongPressFired && SystemClock.uptimeMillis() - menuDownAt >= LONG_PRESS_MS) {
                        menuLongPressFired = true;
                        openSettings();
                    }
                } else if (action == KeyEvent.ACTION_UP) {
                    if (!menuLongPressFired) js("window.__tvShell && window.__tvShell.menu()");
                    menuLongPressFired = false;
                }
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE:
            case KeyEvent.KEYCODE_HEADSETHOOK:
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) media("playpause");
                return true;
            case KeyEvent.KEYCODE_MEDIA_PLAY:
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) media("play");
                return true;
            case KeyEvent.KEYCODE_MEDIA_PAUSE:
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) media("pause");
                return true;
            case KeyEvent.KEYCODE_MEDIA_STOP:
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) media("stop");
                return true;
            case KeyEvent.KEYCODE_MEDIA_REWIND:
                if (action == KeyEvent.ACTION_DOWN) media("rewind");
                return true;
            case KeyEvent.KEYCODE_MEDIA_FAST_FORWARD:
                if (action == KeyEvent.ACTION_DOWN) media("fastforward");
                return true;
            case KeyEvent.KEYCODE_DPAD_CENTER:
            case KeyEvent.KEYCODE_ENTER:
            case KeyEvent.KEYCODE_NUMPAD_ENTER:
                if (loadedLayoutWidth == ShellSite.DEVICE_VIEWPORT && customView == null) {
                    return super.dispatchKeyEvent(event);
                }
                // A held OK is one activation. The WebView turns every Android key repeat into a fresh
                // Enter keydown + keypress with KeyboardEvent.repeat === false, so the page cannot filter
                // repeats itself; drop them here like the media keys above. D-pad repeats stay (hold to scroll).
                if (action == KeyEvent.ACTION_DOWN && event.getRepeatCount() > 0) return true;
                if (customView != null) return forwardToPage(event, "Enter");
                return super.dispatchKeyEvent(event);
            case KeyEvent.KEYCODE_DPAD_UP:
                if (customView != null) return forwardToPage(event, "ArrowUp");
                return super.dispatchKeyEvent(event);
            case KeyEvent.KEYCODE_DPAD_DOWN:
                if (customView != null) return forwardToPage(event, "ArrowDown");
                return super.dispatchKeyEvent(event);
            case KeyEvent.KEYCODE_DPAD_LEFT:
                if (customView != null) return forwardToPage(event, "ArrowLeft");
                return super.dispatchKeyEvent(event);
            case KeyEvent.KEYCODE_DPAD_RIGHT:
                if (customView != null) return forwardToPage(event, "ArrowRight");
                return super.dispatchKeyEvent(event);
            default:
                return super.dispatchKeyEvent(event);
        }
    }

    private void handleBack() {
        if (customView != null) {
            // Leaving fullscreen video is handled by the page (document.exitFullscreen).
            js("window.__tvShell ? window.__tvShell.back() : (document.fullscreenElement && document.exitFullscreen(), true)");
            return;
        }
        if (!pageReady || webView == null || webView.getVisibility() != View.VISIBLE) {
            finishAffinity();
            return;
        }
        js("window.__tvShell ? window.__tvShell.back() : (history.length > 1 ? (history.back(), true) : false)");
    }

    /**
     * In fullscreen the WebView is hidden and Chromium's fullscreen view holds focus, so D-pad and
     * OK may not reach the page. Let the page route those keys to its controls and keep native
     * delivery for keys it declines, such as input inside a trailer frame or text caret movement.
     * The key names are constants from the switch above. Ctrl, Alt and Meta combinations stay on
     * the native path: the replay carries no modifier flags, so the page guards that skip modified
     * arrows would see a plain arrow and seek or move focus instead of moving the caret.
     */
    @SuppressLint("RestrictedApi") // Same inherited Activity key dispatch as dispatchKeyEvent above.
    private boolean forwardToPage(KeyEvent event, String key) {
        if (event.isCtrlPressed() || event.isAltPressed() || event.isMetaPressed()) {
            return super.dispatchKeyEvent(event);
        }
        int action = event.getAction();
        if (webView == null || (action != KeyEvent.ACTION_DOWN && action != KeyEvent.ACTION_UP)) {
            return super.dispatchKeyEvent(event);
        }
        View fullscreenView = customView;
        KeyEvent nativeKey = new KeyEvent(event);
        String type = action == KeyEvent.ACTION_DOWN ? "keydown" : "keyup";
        webView.evaluateJavascript(
            "window.__tvShell && window.__tvShell.key && window.__tvShell.key('" + type + "','" + key + "')",
            handled -> {
                if (!"true".equals(handled) && customView == fullscreenView) {
                    fullscreenView.dispatchKeyEvent(nativeKey);
                }
            });
        return true;
    }

    private void media(String action) {
        js("window.__tvShell && window.__tvShell.media('" + action + "')");
    }

    private void js(String script) {
        if (webView == null) return;
        webView.evaluateJavascript(script, null);
    }

    // --------------------------------------------------------- callbacks
    void onWebAppReady() {
        pageReady = true;
        updateNativePlaybackAvailability();
        deliverNativePlaybackCheckpoint();
        loadRetried = false;
        setKeepScreenOn(false); // from here the page says when something plays
        handler.removeCallbacks(readyWatchdog);
        handler.removeCallbacks(loadRetry);
        splash.setVisibility(View.GONE);
        errorPanel.setVisibility(View.GONE);
        updatePresentation();
        if (webView != null && loadedLayoutWidth != ShellSite.DEVICE_VIEWPORT) webView.requestFocus(View.FOCUS_DOWN);
    }

    private void hideCustomView() {
        if (customView == null) return;
        root.removeView(customView);
        customView = null;
        updatePresentation();
        webView.setVisibility(View.VISIBLE);
        webView.requestFocus(View.FOCUS_DOWN);
        if (customViewCallback != null) customViewCallback.onCustomViewHidden();
        customViewCallback = null;
    }

    private void updateNativePlaybackAvailability() {
        if (!pageReady) return;
        js("window.iptvnatorAndroidPlaybackEnabled=" + prefs.nativePlayback()
            + ";window.iptvnatorAndroidInlinePlayback=" + JSONObject.quote(prefs.inlinePlayback())
            + ";window.iptvnatorAndroidScopedCheckpoints=true;window.dispatchEvent(new Event('iptvnator:android-playback-availability'))");
    }

    void playNative(String id, Object payload) {
        lastNativePlaybackRequestId = id;
        Intent intent = prefs.nativePlayback() && resumed && pageReady && nativePlaybackId == null
            ? NativePlaybackRequest.toIntent(this, payload) : null;
        if (intent == null) {
            replyToNativePlayback(id, null);
            deliverNativePlaybackCheckpoint();
            return;
        }
        nativePlaybackId = id;
        nativePlaybackContent = NativePlaybackRequest.checkpointContent(payload, bridgeOrigin);
        nativePlaybackDocumentCurrent = true;
        if (externalDialog != null) externalDialog.dismiss();
        hideCustomView();
        Object inlineRect = payload instanceof Map<?, ?> ? ((Map<?, ?>) payload).get("inline") : null;
        if (inlinePlayer != null && !prefs.inlinePlayback().isEmpty() && inlineRect instanceof List<?>
            && inlinePlayer.start(id, prefs.inlinePlayback(), intent, (List<?>) inlineRect)) return;
        startActivityForResult(intent.putExtra("requestId", id)
            .putExtra("checkpointContent", nativePlaybackContent), NATIVE_PLAYBACK_REQUEST);
    }

    private void replyToNativePlayback(String id, Intent result) {
        String data = result == null ? "null" : "{positionMs:" + result.getLongExtra("position", 0)
            + ",durationMs:" + result.getLongExtra("duration", 0)
            + ",playedMs:" + result.getLongExtra("played", 0)
            + ",savedAt:" + result.getLongExtra("savedAt", 0)
            + ",started:" + result.getBooleanExtra("started", false)
            + ",ended:" + result.getBooleanExtra("ended", false)
            + ",failed:" + result.getBooleanExtra("failed", false) + "}";
        js("window.dispatchEvent(new CustomEvent('iptvnator:android-playback-result',{detail:{id:"
            + JSONObject.quote(id) + ",result:" + data + "}}))");
    }

    private void deliverNativePlaybackResult() {
        if (!resumed || pendingNativePlaybackResult == null) return;
        Runnable result = pendingNativePlaybackResult;
        pendingNativePlaybackResult = null;
        result.run();
    }

    void setNativeBounds(String id, List<?> rect) {
        if (inlinePlayer != null) inlinePlayer.setBounds(id, rect);
    }

    void setNativeFullscreen(String id, boolean fullscreen) {
        if (inlinePlayer != null && resumed) inlinePlayer.setFullscreen(id, fullscreen);
    }

    /** The inline layer ended: the page gets the same result as from the player screen. */
    private void completeInlinePlayback(String id, Intent result) {
        if (!id.equals(nativePlaybackId)) return;
        Bundle content = nativePlaybackContent;
        nativePlaybackId = null;
        nativePlaybackContent = null;
        nativePlaybackCheckpoints.saveResult(content, id, result);
        if (nativePlaybackDocumentCurrent) {
            pendingNativePlaybackResult = () -> replyToNativePlayback(id, result);
        }
        if (resumed) {
            deliverNativePlaybackResult();
            deliverNativePlaybackCheckpoint();
        }
    }

    /** Retire a profile's screen while retaining its launch metadata and checkpoint. */
    void finishNative(String id) {
        if (inlinePlayer != null && inlinePlayer.owns(id)) {
            inlinePlayer.finish(true);
            return;
        }
        if (id.equals(nativePlaybackId) && !NativePlayerActivity.finishRequest(id))
            finishActivity(NATIVE_PLAYBACK_REQUEST);
    }

    void stopNative(String id) {
        if (!id.equals(nativePlaybackId)) return;
        nativePlaybackContent = null;
        if (inlinePlayer != null && inlinePlayer.owns(id)) {
            inlinePlayer.finish(false);
            return;
        }
        NativePlayerActivity.revokeCheckpoint(id);
        finishActivity(NATIVE_PLAYBACK_REQUEST);
    }

    void deliverNativePlaybackCheckpoint() {
        if (!pageReady || webView == null || SettingsActivity.dataCleared) return;
        // A fallback port uses a different WebView data store.
        List<JSONObject> checkpoints = nativePlaybackCheckpoints.forOrigin(bridgeOrigin);
        for (JSONObject checkpoint : checkpoints) {
            js("window.dispatchEvent(new CustomEvent('iptvnator:android-playback-checkpoint',{detail:"
                + "JSON.parse(" + JSONObject.quote(checkpoint.toString()) + ")}))");
        }
        if (checkpoints.isEmpty()) publishNativePlaybackCheckpointIdle();
    }

    void acknowledgeNativePlaybackCheckpoint(String id) {
        nativePlaybackCheckpoints.acknowledge(bridgeOrigin, id);
        if (nativePlaybackCheckpoints.forOrigin(bridgeOrigin).isEmpty()) publishNativePlaybackCheckpointIdle();
    }

    private void publishNativePlaybackCheckpointIdle() {
        if (nativePlaybackId != null || !pageReady || webView == null || SettingsActivity.dataCleared) return;
        String lastRequest = lastNativePlaybackRequestId == null ? "null" : JSONObject.quote(lastNativePlaybackRequestId);
        js("window.dispatchEvent(new CustomEvent('iptvnator:android-playback-checkpoints-idle',{detail:"
            + lastRequest + "}))");
    }

    void checkExternalPlayback(String id, String url) {
        if (!pageReady) return;
        boolean available = canShareStream(url) && ExternalPlayer.canChoose(this, url);
        js("window.dispatchEvent(new CustomEvent('iptvnator:android-external-playback',{detail:{id:"
            + JSONObject.quote(id) + ",available:" + available + "}}))");
    }

    void chooseExternalPlayback(String url, String title) {
        if (pageReady && resumed && canShareStream(url)) ExternalPlayer.choose(this, url, title);
    }

    /**
     * The player menu's external action. A tracked player set as the preferred app resumes and
     * reports its final position back through {@link #openExternal}; any other configuration keeps
     * the chooser so the user can still pick a player for this one launch.
     */
    void chooseExternalPlayback(String url, String title, String id, Object payload, long resumeMs) {
        if (!(pageReady && resumed && canShareStream(url))) return;
        if (id != null && id.matches("[a-f0-9-]{36}")
            && ExternalPlayer.tracksResult(prefs.externalPlayerPackage())) {
            openExternal(url, title, id, payload, resumeMs);
        } else {
            ExternalPlayer.choose(this, url, title);
        }
    }

    void openExternal(String url, String title) {
        openExternal(url, title, null, null, 0);
    }

    /**
     * A VLC / MX Player / Just Player launch for a result resumes from {@code resumeMs} and feeds the
     * returned position back into the same checkpoint store the native player uses, so the web app
     * resumes and marks the item watched. Any other player keeps the plain fire-and-forget launch.
     */
    void openExternal(String url, String title, String id, Object payload, long resumeMs) {
        if (url == null || !canShareStream(url.trim())) {
            toast(getString(R.string.no_stream_to_open));
            return;
        }
        String trimmed = url.trim();
        String pkg = prefs.externalPlayerPackage();
        if (id != null && id.matches("[a-f0-9-]{36}") && externalPlaybackId == null
            && ExternalPlayer.tracksResult(pkg)) {
            Bundle content = NativePlaybackRequest.checkpointContent(payload, bridgeOrigin);
            if (content != null) {
                externalPlaybackId = id;
                externalPlaybackContent = content;
                externalPlaybackPackage = pkg;
                if (ExternalPlayer.openForResult(this, trimmed, title, pkg, resumeMs, EXTERNAL_PLAYBACK_REQUEST)) return;
                // The for-result launch did not start: fall back to the plain launch below.
                externalPlaybackId = null;
                externalPlaybackContent = null;
                externalPlaybackPackage = null;
            }
        }
        ExternalPlayer.open(this, trimmed, title, pkg);
    }

    private boolean canShareStream(String candidate) {
        if (candidate.isEmpty()) return false;
        String libraryOrigin = effectiveLibraryOrigin();
        if (libraryOrigin.isEmpty()) return true;
        Uri media = Uri.parse(candidate);
        String scheme = media.getScheme();
        return ("http".equalsIgnoreCase(scheme) || "https".equalsIgnoreCase(scheme))
            && media.getHost() != null
            && !HostedOrigin.sameOrigin(nasLibrary != null ? nasLibrary.serverOrigin : libraryOrigin, candidate);
    }

    /**
     * Ask before leaving the app for a stream, unless the user said not to. One dialog at a time; the
     * same URL is not offered again within a few seconds (a copy followed by the error of the same
     * stream, or the player's error burst), but a later attempt on the channel asks again.
     */
    void offerExternal(final String url, final String title, boolean becauseOfError) {
        if (url == null || url.isEmpty() || webView == null || isFinishing()) return;
        if (becauseOfError && !prefs.promptExternalOnError()) return;
        if (externalDialog != null && externalDialog.isShowing()) return;
        long now = SystemClock.uptimeMillis();
        if (becauseOfError && url.equals(lastOfferedUrl) && now - lastOfferedAt < 5_000) return;
        lastOfferedUrl = url;
        lastOfferedAt = now;
        externalDialog = new AlertDialog.Builder(this)
            .setTitle(becauseOfError ? R.string.external_prompt_title_error : R.string.external_prompt_title)
            .setMessage(getString(R.string.external_prompt_message, title == null || title.isEmpty() ? url : title))
            .setPositiveButton(R.string.external_prompt_open, new DialogInterface.OnClickListener() {
                @Override
                public void onClick(DialogInterface dialog, int which) {
                    openExternal(url, title);
                }
            })
            .setNegativeButton(R.string.external_prompt_cancel, null)
            .setOnDismissListener(new DialogInterface.OnDismissListener() {
                @Override
                public void onDismiss(DialogInterface dialog) {
                    externalDialog = null;
                    if (webView != null) webView.requestFocus(View.FOCUS_DOWN);
                }
            })
            .show();
    }

    void showExitHint() {
        toast(getString(R.string.press_back_again));
    }

    void toast(String message) {
        if (message == null || message.isEmpty()) return; // Toast.show() throws on an empty text (API 30+)
        // The application context: a toast may outlive this Activity (renderer restart, exit).
        Toast.makeText(getApplicationContext(), message, Toast.LENGTH_SHORT).show();
    }

    void showKeyboard() {
        if (webView == null || isFinishing()) return;
        // requestFocus(FOCUS_DOWN) on a WebView that already has focus moves the page focus to its
        // first element, away from the field that asked for the keyboard.
        View inputView = customView != null ? customView : webView;
        if (!inputView.hasFocus()) inputView.requestFocus();
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm == null) return;
        // The field may have become editable after the WebView last described it to the keyboard
        // (tv.js holds a D-pad-focused field read-only): describe it again before showing.
        imm.restartInput(inputView);
        imm.showSoftInput(inputView, InputMethodManager.SHOW_IMPLICIT);
    }

    void openSettings() {
        startActivity(new Intent(this, SettingsActivity.class));
    }

    void openSettingsSection(String section) {
        if (SettingsActivity.PhoneSection.fromKey(section) == null) return;
        startActivity(new Intent(this, SettingsActivity.class)
            .putExtra(SettingsActivity.EXTRA_PHONE_SECTION, section));
    }

    private boolean hasCurrentLibrary() {
        return resumed && !isFinishing() && !isDestroyed() && currentLibrarySelection();
    }

    private boolean currentLibrarySelection() {
        return loadedConnection != null && loadedConnection.equals(effectiveLibraryOrigin())
            && (loadedConnection.isEmpty() || prefs.usesNasLibrary() == (nasLibrary != null));
    }

    private boolean canManageLibrary() {
        return !tvDevice && hasCurrentLibrary();
    }

    void scanLibraryQr() {
        if (!canManageLibrary()) return;
        cancelConnection();
        libraryQrScanner.open();
    }

    void inviteAccessDevice() {
        HostedAccessSession session = accessSession;
        if (!canManageLibrary() || session == null) return;
        accessFlow.inviteDevice(session, () -> session == accessSession && canManageLibrary());
    }

    void disconnectLibrary() {
        if (!hasCurrentLibrary() || prefs.hostedOrigin().isEmpty()) return;
        cancelConnection();
        accessFlow.cancel();
        libraryQrScanner.cancel();
        pairing.cancel();
        prefs.setHostedOrigin("");
        offlineOrigin = null;
        reloadLibraryFromSettings();
    }

    void removeLibraryPairing() {
        if (!canManageLibrary()) return;
        String origin = prefs.hostedOrigin();
        PairedCredentialStore credentials = new PairedCredentialStore(this);
        String[] keys = prefs.usesNasLibrary() ? new String[]{NasLibrarySession.storageKey(origin)}
            : new String[]{origin, HostedAccessSession.storageKey(origin)};
        if (!java.util.Arrays.stream(keys).anyMatch(credentials::contains)) return;
        cancelConnection();
        accessFlow.cancel();
        libraryQrScanner.cancel();
        pairing.cancel();
        connectionDialog = new AlertDialog.Builder(this)
            .setTitle(R.string.remove_pairing)
            .setMessage(R.string.remove_pairing_confirm)
            .setNegativeButton(android.R.string.cancel, null)
            .setPositiveButton(R.string.remove_pairing, (dialog, button) -> {
                if (!canManageLibrary() || !origin.equals(prefs.hostedOrigin())) return;
                accessFlow.cancel();
                if (!credentials.remove(keys)) {
                    toast(getString(R.string.remove_pairing_failed));
                    return;
                }
                prefs.setHostedOrigin("");
                offlineOrigin = null;
                reloadLibraryFromSettings();
            }).show();
    }

    void pairLibrary(String address, String approvalAddress) {
        if (!canManageLibrary() || address == null || approvalAddress == null) return;
        final String trusted;
        try {
            trusted = approvalAddress.trim().isEmpty() && !loadedConnection.isEmpty()
                ? prefs.approvalOrigin() : HostedConnection.approvalOrigin(approvalAddress);
        } catch (IllegalArgumentException e) {
            toast(getString(R.string.approval_address_invalid));
            return;
        }
        cancelConnection();
        libraryQrScanner.cancel();
        boolean switching = !loadedConnection.isEmpty() && !HostedOrigin.sameOrigin(loadedConnection, address);
        pairing.start(address, trusted, () -> prefs.setApprovalOrigin(trusted), switching);
    }

    void connectNasLibrary(String apiUrl, boolean needsToken) {
        if (!canManageLibrary() || HostedServerDiscovery.instanceRequest(apiUrl) == null) return;
        String appBase = apiUrl.substring(0, apiUrl.length() - "/api".length());
        confirmLibrary(appBase, needsToken, (attempt, token) -> {
            PairedCredentialStore store = new PairedCredentialStore(this);
            try {
                NasLibrarySession selected = NasLibrarySession.connect(store, apiUrl, token, () -> connectionAttempts.active(attempt));
                runOnUiThread(() -> {
                    if (!connectionAttempts.active(attempt) || !canManageLibrary()) return;
                    try {
                        selected.save(store);
                        prefs.setNasLibrary(selected.appBase);
                        cancelConnection();
                        reloadPairedLibrary();
                    } catch (Exception failure) { completeLibraryConnection(attempt, appBase, R.string.connection_failed); }
                });
            } catch (NasLibrarySession.AuthenticationRequired locked) {
                runOnUiThread(() -> completeLibraryConnection(attempt, appBase, R.string.connection_auth));
            } catch (Exception failure) {
                runOnUiThread(() -> completeLibraryConnection(attempt, appBase, R.string.connection_failed));
            }
        });
    }

    void connectLibrary(String address) {
        if (!canManageLibrary() || address == null) return;
        final String origin;
        try { origin = HostedOrigin.normalize(address); }
        catch (IllegalArgumentException e) {
            toast(getString(R.string.connection_invalid));
            return;
        }
        confirmLibrary(origin, false, (attempt, unused) -> {
            int result = HostedConnection.probeSavedLibrary(this, origin, () -> connectionAttempts.active(attempt));
            runOnUiThread(() -> completeLibraryConnection(attempt, origin, result));
        });
    }

    private interface ConnectionProbe { void check(long attempt, String token); }

    private void confirmLibrary(String address, boolean needsToken, ConnectionProbe probe) {
        cancelConnection();
        accessFlow.cancel();
        libraryQrScanner.cancel();
        pairing.cancel();
        long attempt = connectionAttempts.begin();
        android.widget.EditText token = needsToken ? new android.widget.EditText(this) : null;
        AlertDialog.Builder dialog = new AlertDialog.Builder(this).setTitle(R.string.connection_title)
            .setMessage(getString(R.string.connection_confirm_address, address)
                + (address.startsWith("http:") ? getString(R.string.pairing_http) : ""))
            .setPositiveButton(R.string.pairing_continue, null)
            .setNegativeButton(R.string.external_prompt_cancel, (d, w) -> cancelConnection())
            .setOnCancelListener(d -> cancelConnection());
        if (token != null) {
            token.setSingleLine(true);
            token.setInputType(android.text.InputType.TYPE_CLASS_TEXT | android.text.InputType.TYPE_TEXT_VARIATION_PASSWORD);
            token.setHint(R.string.connection_nas_token);
            if (Build.VERSION.SDK_INT >= 26) token.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
            dialog.setView(token);
        }
        connectionDialog = dialog.show();
        connectionDialog.getButton(AlertDialog.BUTTON_POSITIVE).setOnClickListener(v -> {
            if (!connectionAttempts.active(attempt)) return;
            v.setVisibility(View.GONE);
            String entered = token == null ? "" : token.getText().toString();
            if (token != null) {
                token.setText("");
                token.setVisibility(View.GONE);
            }
            connectionDialog.setMessage(getString(R.string.connection_checking));
            new Thread(() -> probe.check(attempt, entered), "hosted-library-probe").start();
        });
    }

    private void completeLibraryConnection(long attempt, String origin, int result) {
        if (!connectionAttempts.active(attempt) || !canManageLibrary()) return;
        cancelConnection();
        if (result == 0) {
            prefs.setHostedOrigin(origin);
            offlineOrigin = null;
            reloadLibraryFromSettings();
        } else if (result == HostedConnection.PAIR_AGAIN) {
            pairing.start(origin, prefs.approvalOrigin());
        } else if (result == R.string.connection_access) {
            connectionDialog = HostedConnection.offerAccessQr(this, this::scanLibraryQr);
        } else {
            connectionDialog = new AlertDialog.Builder(this).setTitle(R.string.connection_title)
                .setMessage(result).setPositiveButton(android.R.string.ok, null).show();
        }
    }

    private void cancelConnection() {
        connectionAttempts.cancel();
        if (connectionDialog != null) {
            connectionDialog.dismiss();
            connectionDialog = null;
        }
    }

    void reloadPairedLibrary() {
        offlineOrigin = null;
        reloadLibraryFromSettings();
    }

    private void reloadLibraryFromSettings() {
        String url = webView != null ? webView.getUrl() : null;
        Uri current = url == null ? null : Uri.parse(url);
        String section = "/workspace/settings/server";
        String origin = prefs.hostedOrigin();
        if (current != null && section.equals(current.getPath())) {
            if (origin.isEmpty()) {
                TvShellServer local = ((ShellApp) getApplication()).ensureServer();
                if (local != null) origin = "http://127.0.0.1:" + local.port();
            }
            if (prefs.usesNasLibrary()) {
                NasLibrarySession selected = NasLibrarySession.load(new PairedCredentialStore(this), origin);
                if (selected != null) origin = selected.uiOrigin;
            }
            restoreUrl = origin.isEmpty() ? null : origin + section;
        } else {
            restoreUrl = null;
        }
        load();
    }

    // ---------------------------------------------------------- lifecycle
    @Override
    protected void onResume() {
        super.onResume();
        acceptSettingsPairing(getIntent());
        resumed = true;
        updatePresentation();
        if (webView == null) {
            if (!webViewUnavailable) recreate(); // the renderer died while we were in the background
            return;
        }
        webView.onResume();
        inlinePlayer.onResume();
        js("window.__tvShell && typeof window.__tvShell.setForeground === 'function' && window.__tvShell.setForeground(true)");
        updateNativePlaybackAvailability();
        deliverNativePlaybackResult();
        deliverNativePlaybackCheckpoint();
        if (loadedLayoutWidth != ShellSite.DEVICE_VIEWPORT && errorPanel.getVisibility() != View.VISIBLE && !webView.hasFocus()) {
            webView.requestFocus(View.FOCUS_DOWN);
        }
        // Give a foreground startup a fresh ready budget.
        if (!pageReady && errorPanel.getVisibility() != View.VISIBLE) armWatchdog();
        if (SettingsActivity.connectionPaired) {
            SettingsActivity.connectionPaired = false;
            offlineOrigin = null;
            restoreUrl = null;
            load();
        } else if (SettingsActivity.dataCleared) {
            SettingsActivity.dataCleared = false;
            if (webView != null) webView.clearCache(true);
            load();
        } else if (loadedConnection != null && !currentLibrarySelection()) {
            restoreUrl = null;
            load();
        } else if (selectedLayoutWidth() != loadedLayoutWidth) {
            restoreUrl = webView.getUrl();
            load();
        } else if (server != null && prefs.hostedOrigin().isEmpty() && ShellApp.onFallbackPort() && ((ShellApp) getApplication()).ensureServer() != server) {
            load(); // the saved port is free again: back to the origin that holds the user's data
        }
    }

    @Override
    protected void onPause() {
        resumed = false;
        if (inlinePlayer != null) inlinePlayer.onPause();
        if (serverInspection != null) serverInspection.cancel();
        handler.removeCallbacks(readyWatchdog); // startup time in the background does not count
        if (webView != null) {
            lastRoute = pageReady ? webView.getUrl() : null;
            // Keep media events runnable: pauseTimers would also freeze the late-play guard.
            js("(function(){if(window.__tvShell && typeof window.__tvShell.setForeground === 'function'){window.__tvShell.setForeground(false);}else{document.querySelectorAll('video,audio').forEach(function(media){media.pause();});}})()");
            webView.onPause();
        }
        super.onPause();
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        // The route the user was on, for a restart after the system killed the process in the background,
        // or for the relaunch after it reclaimed the hidden renderer (webView is null by then).
        String url = webView != null ? (pageReady ? webView.getUrl() : null) : lastRoute;
        if (url != null) outState.putString(STATE_URL, url);
        outState.putString(STATE_PLAYBACK_ID, nativePlaybackId);
        outState.putBundle(STATE_PLAYBACK_CONTENT, nativePlaybackContent);
        if (externalPlaybackId != null) {
            outState.putString(STATE_EXTERNAL_ID, externalPlaybackId);
            outState.putBundle(STATE_EXTERNAL_CONTENT, externalPlaybackContent);
            outState.putString(STATE_EXTERNAL_PACKAGE, externalPlaybackPackage);
        }
    }

    /** Display changes the manifest keeps the Activity through: the pinned page scale must follow. */
    @Override
    public void onConfigurationChanged(android.content.res.Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        tvDevice = Prefs.isTvDevice(this);
        updatePresentation();
        int width = screenCssWidth(this);
        if (webView == null || errorPanel.getVisibility() == View.VISIBLE) return;
        if (selectedLayoutWidth() != loadedLayoutWidth
                || (!pageReady && loadedLayoutWidth != ShellSite.DEVICE_VIEWPORT && width != loadedScreenWidth)) {
            restoreUrl = webView.getUrl();
            load();
            return;
        }
        // Keep the playback owner and pending result in the same document.
        loadedScreenWidth = width;
        if (server != null) server.setScreenWidth(width);
        js("(function(){var viewport=document.querySelector('meta[name=viewport]');if(viewport)viewport.content="
            + JSONObject.quote(ShellSite.viewport(loadedLayoutWidth, width)) + ";})()");
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == NATIVE_PLAYBACK_REQUEST) {
            String id = nativePlaybackId;
            Bundle content = nativePlaybackContent;
            nativePlaybackId = null;
            nativePlaybackContent = null;
            Intent fallback = id == null ? null : NativePlayerActivity.takeCheckpoint(id);
            Intent result = resultCode == RESULT_OK && data != null ? data : fallback;
            if (result == fallback) nativePlaybackCheckpoints.saveResult(content, id, result);
            if (id != null && nativePlaybackDocumentCurrent) {
                // Autoplay can start from the result handler as soon as it runs.
                pendingNativePlaybackResult = () -> replyToNativePlayback(id, result);
            }
            if (resumed) {
                deliverNativePlaybackResult();
                deliverNativePlaybackCheckpoint();
            }
            return;
        }
        if (requestCode == EXTERNAL_PLAYBACK_REQUEST) {
            String id = externalPlaybackId;
            Bundle content = externalPlaybackContent;
            String pkg = externalPlaybackPackage;
            externalPlaybackId = null;
            externalPlaybackContent = null;
            externalPlaybackPackage = null;
            if (resultCode == RESULT_OK && data != null && id != null && content != null) {
                nativePlaybackCheckpoints.saveResult(content, id, ExternalPlayer.normalizeResult(pkg, data));
            }
            if (resumed) deliverNativePlaybackCheckpoint();
            return;
        }
        if (!fileChooser.onActivityResult(requestCode, resultCode, data)
            && !libraryQrScanner.onActivityResult(requestCode, resultCode, data)) {
            super.onActivityResult(requestCode, resultCode, data);
        }
    }

    @Override
    protected void onStop() {
        // Like the player screen, a hidden app ends the session and keeps its position.
        if (inlinePlayer != null && !isChangingConfigurations()) inlinePlayer.finish(true);
        cancelConnection();
        libraryQrScanner.cancel();
        pairing.cancel();
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        fileChooser.cancel();
        if (serverInspection != null) serverInspection.cancel();
        if (isFinishing()) accessFlow.cancel();
        else accessFlow.detach();
        if (accessBridge != null) accessBridge.close();
        handler.removeCallbacks(readyWatchdog);
        handler.removeCallbacks(loadRetry);
        if (inlinePlayer != null) inlinePlayer.finish(false);
        if (webView != null) {
            webView.loadUrl("about:blank");
            root.removeView(webView); // destroy() must not run on an attached WebView
            webView.destroy();
            webView = null;
        }
        super.onDestroy();
    }

    private int selectedLayoutWidth() {
        return prefs.useTvLayout(this) ? prefs.layoutWidth() : ShellSite.DEVICE_VIEWPORT;
    }

    private void updatePresentation() {
        boolean touch = loadedLayoutWidth == ShellSite.DEVICE_VIEWPORT;
        boolean handheldControls = touch || !tvDevice;
        boolean immersive = !handheldControls || customView != null;
        if (webView != null) {
            webView.getSettings().setLoadWithOverviewMode(!touch);
        }
        View decor = getWindow().getDecorView();
        touchWindowInsets.setActive(handheldControls);
        if (!immersive) {
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE);
            decor.setSystemUiVisibility(0);
            return;
        }
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN);
        decor.setSystemUiVisibility(View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_FULLSCREEN
            | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
}
