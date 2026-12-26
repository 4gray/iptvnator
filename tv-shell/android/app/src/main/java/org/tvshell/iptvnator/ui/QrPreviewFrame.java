package org.tvshell.iptvnator.ui;

import android.content.Context;
import android.util.AttributeSet;
import android.widget.FrameLayout;

/** Centers a square preview using the space available after system insets and controls. */
public final class QrPreviewFrame extends FrameLayout {
    public QrPreviewFrame(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onMeasure(int widthMeasureSpec, int heightMeasureSpec) {
        super.onMeasure(widthMeasureSpec, heightMeasureSpec);
        int max = Math.round(440 * getResources().getDisplayMetrics().density);
        int side = Math.min(max, Math.min(
            getMeasuredWidth() - getPaddingLeft() - getPaddingRight(),
            getMeasuredHeight() - getPaddingTop() - getPaddingBottom()));
        int spec = MeasureSpec.makeMeasureSpec(Math.max(0, side), MeasureSpec.EXACTLY);
        if (getChildCount() > 0) getChildAt(0).measure(spec, spec);
    }
}
