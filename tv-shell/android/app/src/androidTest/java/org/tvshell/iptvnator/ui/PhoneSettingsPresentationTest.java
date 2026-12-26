package org.tvshell.iptvnator.ui;

import android.app.Instrumentation;
import android.content.Intent;
import android.view.View;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.TextView;
import androidx.test.platform.app.InstrumentationRegistry;
import com.journeyapps.barcodescanner.DecoratedBarcodeView;
import junit.framework.TestCase;
import org.tvshell.iptvnator.Prefs;
import org.tvshell.iptvnator.R;

public class PhoneSettingsPresentationTest extends TestCase {
    public void testPhoneRowsRetainReachableActionsAndDisclosure() {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        SettingsActivity settings = (SettingsActivity) instrumentation.startActivitySync(
            new Intent(instrumentation.getTargetContext(), SettingsActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        try {
            instrumentation.runOnMainSync(() -> {
                if (Prefs.isTvDevice(settings)) return;
                Button scan = settings.findViewById(R.id.scan_tv);
                assertEquals(settings.getString(R.string.scan_qr), scan.getText().toString());
                assertEquals(LibraryQrScanner.available(settings) ? View.VISIBLE : View.GONE,
                    scan.getVisibility());
                int touch = Math.round(48 * settings.getResources().getDisplayMetrics().density);
                assertTrue(scan.getMinimumHeight() >= touch);
                assertTrue(settings.findViewById(R.id.pair_host).getMinimumHeight() >= touch);
                View details = settings.findViewById(R.id.connection_details);
                View disclosure = settings.findViewById(R.id.connection_options);
                assertEquals(View.GONE, details.getVisibility());
                disclosure.performClick();
                assertEquals(View.VISIBLE, details.getVisibility());
                disclosure.performClick();
                assertEquals(View.GONE, details.getVisibility());
            });
        } finally {
            instrumentation.runOnMainSync(settings::finish);
        }
    }

    public void testScannerLayoutUsesSquarePreviewAndActualViewfinder() {
        Instrumentation instrumentation = InstrumentationRegistry.getInstrumentation();
        instrumentation.runOnMainSync(() -> {
            View root = View.inflate(instrumentation.getTargetContext(), R.layout.activity_library_qr, null);
            DecoratedBarcodeView scanner = root.findViewById(R.id.zxing_barcode_scanner);
            QrPreviewFrame preview = (QrPreviewFrame) scanner.getParent();
            assertTrue(scanner.getViewFinder() instanceof QrViewfinder);
            TextView instruction = root.findViewById(R.id.library_qr_instruction);
            assertEquals(root.getResources().getString(R.string.phone_scan_instruction), instruction.getText());
            assertNotNull(root.findViewById(R.id.library_qr_image));
            assertNotNull(root.findViewById(R.id.library_qr_close));

            assertSquare(preview, scanner, 360, 680);
            assertSquare(preview, scanner, 310, 190);
            assertSquare(preview, scanner, 800, 1000);
        });
    }

    private void assertSquare(FrameLayout preview, View scanner, int widthDp, int heightDp) {
        float density = preview.getResources().getDisplayMetrics().density;
        int width = Math.round(widthDp * density);
        int height = Math.round(heightDp * density);
        preview.measure(View.MeasureSpec.makeMeasureSpec(width, View.MeasureSpec.EXACTLY),
            View.MeasureSpec.makeMeasureSpec(height, View.MeasureSpec.EXACTLY));
        preview.layout(0, 0, width, height);
        int size = scanner.getMeasuredWidth();
        assertEquals(size, scanner.getMeasuredHeight());
        assertTrue(size > 0 && size <= Math.round(440 * density));
        assertEquals(width / 2f, (scanner.getLeft() + scanner.getRight()) / 2f, 1f);
        assertEquals(height / 2f, (scanner.getTop() + scanner.getBottom()) / 2f, 1f);
    }
}
