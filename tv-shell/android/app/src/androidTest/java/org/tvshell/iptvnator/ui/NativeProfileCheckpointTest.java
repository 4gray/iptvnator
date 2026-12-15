package org.tvshell.iptvnator.ui;

import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.os.SystemClock;
import androidx.annotation.OptIn;
import androidx.media3.common.Player;
import androidx.media3.common.util.UnstableApi;
import androidx.media3.exoplayer.ExoPlayer;
import androidx.test.platform.app.InstrumentationRegistry;
import fi.iki.elonen.NanoHTTPD;
import java.io.ByteArrayInputStream;
import java.lang.reflect.Field;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicBoolean;
import junit.framework.TestCase;
import org.json.JSONObject;

/** A real Media3 seek and profile retirement in the same main-loop turn. */
@OptIn(markerClass = UnstableApi.class)
public class NativeProfileCheckpointTest extends TestCase {
    public void testProfileFinishPersistsTheSeekBeforeTheNextPeriodicSample() throws Exception {
        finishAfterSeek(true);
    }
    public void testProfileFinishCanPersistWithoutAnEarlierPeriodicSample() throws Exception {
        finishAfterSeek(false);
    }
    private void finishAfterSeek(boolean previousSample) throws Exception {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        Context context = instrumentation.getTargetContext();
        byte[] clip = silentWav();
        NanoHTTPD server = new NanoHTTPD("127.0.0.1", 0) {
            @Override public Response serve(IHTTPSession request) {
                String range = request.getHeaders().get("range");
                int start = range == null ? 0 : Integer.parseInt(range.substring(6).split("-", 2)[0]);
                Response response = newFixedLengthResponse(range == null ? Response.Status.OK : Response.Status.PARTIAL_CONTENT,
                    "audio/wav", new ByteArrayInputStream(clip, start, clip.length - start), clip.length - start);
                response.addHeader("Accept-Ranges", "bytes");
                if (range != null) response.addHeader("Content-Range", "bytes " + start + "-" + (clip.length - 1) + "/" + clip.length);
                return response;
            }
        };
        server.start(10_000, true);
        String id = "synthetic-profile-" + UUID.randomUUID();
        String origin = "http://127.0.0.1:" + server.getListeningPort();
        Bundle checkpoint = new Bundle();
        checkpoint.putString("origin", origin);
        checkpoint.putString("content", new JSONObject().put("profile", "iptvnator")
            .put("personalScope", "profile:11111111-1111-4111-8111-111111111111")
            .put("playlistId", "synthetic-profile-source").put("contentType", "episode")
            .put("contentXtreamId", 17).put("seriesXtreamId", 3).toString());
        MainActivity main = (MainActivity) instrumentation.startActivitySync(
            new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        Instrumentation.ActivityMonitor monitor = instrumentation.addMonitor(NativePlayerActivity.class.getName(), null, false);
        NativePlayerActivity nativePlayer = null;
        try {
            instrumentation.runOnMainSync(() -> {
                set(main, "nativePlaybackId", id);
                set(main, "nativePlaybackContent", checkpoint);
                set(main, "nativePlaybackDocumentCurrent", false);
                main.startActivityForResult(new Intent(context, NativePlayerActivity.class)
                    .putExtra("url", origin + "/synthetic.wav").putExtra("requestId", id)
                    .putExtra("checkpointContent", checkpoint), 7103);
            });
            nativePlayer = (NativePlayerActivity) instrumentation.waitForMonitorWithTimeout(monitor, 15_000);
            assertNotNull("Native player must open", nativePlayer);
            NativePlayerActivity child = nativePlayer;
            AtomicBoolean ready = new AtomicBoolean();
            long deadline = SystemClock.uptimeMillis() + 20_000;
            while (!ready.get() && SystemClock.uptimeMillis() < deadline) {
                instrumentation.runOnMainSync(() -> {
                    ExoPlayer player = (ExoPlayer) get(child, "player");
                    ready.set(player != null && player.getPlaybackState() == Player.STATE_READY
                        && Boolean.TRUE.equals(get(child, "canSnapshotCurrentPlayer")));
                });
                SystemClock.sleep(25);
            }
            assertTrue("Synthetic WAV must be seekable and ready", ready.get());
            // Establish an earlier fallback sample, then seek and finish without another timer turn.
            if (previousSample) SystemClock.sleep(1100);
            instrumentation.runOnMainSync(() -> {
                main.finishNative("synthetic-other-request");
                assertFalse("A foreign request must not close this player", child.isFinishing());
                ExoPlayer player = (ExoPlayer) get(child, "player");
                player.pause();
                player.seekTo(42_000);
                assertEquals(42_000L, player.getCurrentPosition());
                main.finishNative(id);
            });
            NativePlaybackCheckpoints saved = new NativePlaybackCheckpoints(context);
            JSONObject row = null;
            deadline = SystemClock.uptimeMillis() + 5_000;
            while (row == null && SystemClock.uptimeMillis() < deadline) {
                for (JSONObject candidate : saved.forOrigin(origin))
                    if (id.equals(candidate.optString("id"))) row = candidate;
                if (row == null) SystemClock.sleep(25);
            }
            assertNotNull("Profile retirement must persist its checkpoint", row);
            assertTrue("The final checkpoint must include the seek, not the previous timer sample", row.getLong("positionMs") >= 42_000);
            assertEquals("profile:11111111-1111-4111-8111-111111111111",
                new JSONObject(row.getString("content")).getString("personalScope"));
        } finally {
            NativePlayerActivity child = nativePlayer;
            instrumentation.runOnMainSync(() -> {
                if (child != null && !child.isFinishing()) child.finish();
                main.finish();
            });
            instrumentation.removeMonitor(monitor);
            new NativePlaybackCheckpoints(context).acknowledge(origin, id);
            server.stop();
        }
    }

    private static Object get(Object target, String name) {
        try { Field field = target.getClass().getDeclaredField(name); field.setAccessible(true); return field.get(target); }
        catch (ReflectiveOperationException error) { throw new AssertionError(error); }
    }
    private static void set(Object target, String name, Object value) {
        try { Field field = target.getClass().getDeclaredField(name); field.setAccessible(true); field.set(target, value); }
        catch (ReflectiveOperationException error) { throw new AssertionError(error); }
    }
    private static byte[] silentWav() {
        int bytes = 60 * 8000 * 2;
        ByteBuffer wav = ByteBuffer.allocate(44 + bytes).order(ByteOrder.LITTLE_ENDIAN);
        wav.put("RIFF".getBytes(StandardCharsets.US_ASCII)).putInt(36 + bytes)
            .put("WAVEfmt ".getBytes(StandardCharsets.US_ASCII)).putInt(16).putShort((short) 1)
            .putShort((short) 1).putInt(8000).putInt(16000).putShort((short) 2).putShort((short) 16)
            .put("data".getBytes(StandardCharsets.US_ASCII)).putInt(bytes);
        return wav.array();
    }
}
