package org.tvshell.iptvnator.ui;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.util.AttributeSet;
import com.journeyapps.barcodescanner.ViewfinderView;

/** Draws the scan corners at ZXing's real decode rectangle, not a second simulated frame. */
public final class QrViewfinder extends ViewfinderView {
    private final Paint cornerPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final float cornerLength;

    public QrViewfinder(Context context, AttributeSet attrs) {
        super(context, attrs);
        float density = getResources().getDisplayMetrics().density;
        cornerLength = 24 * density;
        cornerPaint.setColor(0xfff5f5f7);
        cornerPaint.setStrokeWidth(3 * density);
        cornerPaint.setStrokeCap(Paint.Cap.ROUND);
    }

    @Override
    public void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        Rect frame = framingRect;
        if (frame == null || resultBitmap != null) return;
        float length = Math.min(cornerLength, Math.min(frame.width(), frame.height()) / 4f);
        corner(canvas, frame.left, frame.top, length, length);
        corner(canvas, frame.right, frame.top, -length, length);
        corner(canvas, frame.left, frame.bottom, length, -length);
        corner(canvas, frame.right, frame.bottom, -length, -length);
    }

    private void corner(Canvas canvas, float x, float y, float dx, float dy) {
        canvas.drawLine(x, y, x + dx, y, cornerPaint);
        canvas.drawLine(x, y, x, y + dy, cornerPaint);
    }
}
