package org.tvshell.iptvnator.ui;

import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;

/** The resume metadata a native launch keeps for its checkpoint. Pure Java, so it is checked without Android. */
final class NativeCheckpointMetadata {
    /** The checkpoint keys the web player sends with a native launch; anything else is dropped. */
    static final List<String> KEYS = Arrays.asList("profile", "personalScope", "playlistId",
        "contentXtreamId", "contentType", "seriesXtreamId", "seasonNumber", "seasonGroup", "episodeNumber",
        "activitySessionId", "activityIdentity");
    /** The web app's parsePersonalScope rule: the Default's "shared", or "profile:" and a lowercase UUID. */
    private static final Pattern SCOPE =
        Pattern.compile("shared|profile:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}");

    private NativeCheckpointMetadata() {}

    /** True for a profile's scope, which namespaces its checkpoint row so another profile cannot replace it. */
    static boolean ownsKey(String scope) {
        return scope != null && !"shared".equals(scope) && SCOPE.matcher(scope).matches();
    }

    /** Null for a malformed scope: progress is never kept under a profile it cannot name. */
    static Map<String, Object> copy(Map<?, ?> raw) {
        Object scope = raw.get("personalScope");
        if (raw.containsKey("personalScope")
            && !(scope instanceof String && SCOPE.matcher((String) scope).matches())) return null;
        Map<String, Object> metadata = new LinkedHashMap<>();
        for (String key : KEYS) {
            if (raw.containsKey(key)) metadata.put(key, raw.get(key));
        }
        return metadata;
    }
}
