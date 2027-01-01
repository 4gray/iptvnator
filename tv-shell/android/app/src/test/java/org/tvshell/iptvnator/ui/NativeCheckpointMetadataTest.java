package org.tvshell.iptvnator.ui;

import java.util.LinkedHashMap;
import java.util.Map;

/** A checkpoint keeps the profile scope it was launched under, and only a valid one. */
public final class NativeCheckpointMetadataTest {
    private static Map<String, Object> launch(Object scope) {
        Map<String, Object> raw = new LinkedHashMap<>();
        raw.put("profile", "iptvnator");
        if (scope != null) raw.put("personalScope", scope);
        raw.put("playlistId", "synthetic-source");
        raw.put("contentXtreamId", 42);
        raw.put("contentType", "vod");
        raw.put("url", "https://fixture.invalid/stream");
        return raw;
    }

    public static void main(String[] args) {
        String kids = "profile:11111111-1111-4111-8111-111111111111";
        Map<String, Object> kept = NativeCheckpointMetadata.copy(launch(kids));
        if (kept == null || !kids.equals(kept.get("personalScope"))) throw new AssertionError(kept);
        if (kept.containsKey("url")) throw new AssertionError("The stream URL stays out of saved state");
        Map<String, Object> household = NativeCheckpointMetadata.copy(launch(null));
        if (household == null || household.containsKey("personalScope")) throw new AssertionError(household);
        if (NativeCheckpointMetadata.copy(launch("shared")) == null) throw new AssertionError("shared");
        for (Object bad : new Object[] { "profile:11111111-1111-4111-8111-11111111111X",
            "profile:11111111-1111-4111-8111-111111111111\n", "PROFILE:11111111-1111-4111-8111-111111111111", "", 7 }) {
            if (NativeCheckpointMetadata.copy(launch(bad)) != null) throw new AssertionError(bad);
        }
        if (!NativeCheckpointMetadata.ownsKey(kids)) throw new AssertionError("A profile checkpoint gets its own row");
        if (NativeCheckpointMetadata.ownsKey("shared") || NativeCheckpointMetadata.ownsKey(null))
            throw new AssertionError("The Default keeps its historic row");
        if (NativeCheckpointMetadata.ownsKey("profile:bad")) throw new AssertionError("profile:bad");
        System.out.println("Native checkpoint metadata checks passed");
    }
}
