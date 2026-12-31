package live.blockscope.alerts;

import android.content.Context;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextPaint;
import android.text.method.LinkMovementMethod;
import android.text.style.ClickableSpan;
import android.view.Gravity;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.core.content.ContextCompat;
import androidx.core.view.ViewCompat;
import com.google.android.material.button.MaterialButton;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

final class AlertDetailLayout extends LinearLayout {
    private int dp(int value) { return Math.round(value * getResources().getDisplayMetrics().density); }
    private int color(int id) { return ContextCompat.getColor(getContext(), id); }
    private TextView text(String value, int size, int tint, boolean bold) {
        TextView text = new TextView(getContext()); text.setText(value); text.setTextSize(size); text.setTextColor(color(tint));
        text.setLetterSpacing(0); text.setLineSpacing(dp(3), 1); text.setPadding(0, dp(4), 0, dp(8));
        if (bold) text.setTypeface(Typeface.DEFAULT, Typeface.BOLD);
        return text;
    }
    private MaterialButton icon(String description, int resource, Runnable click) {
        MaterialButton button = new MaterialButton(getContext(), null, com.google.android.material.R.attr.materialButtonOutlinedStyle);
        button.setText(""); button.setIconResource(resource); button.setIconPadding(0); button.setMinWidth(0); button.setMinimumWidth(0);
        button.setPadding(dp(12), 0, dp(12), 0); button.setIconSize(dp(22)); button.setIconGravity(MaterialButton.ICON_GRAVITY_TEXT_START);
        button.setContentDescription(description); ViewCompat.setTooltipText(button, description); button.setCornerRadius(dp(6));
        button.setOnClickListener(view -> click.run()); return button;
    }
    AlertDetailLayout(Context context, AlertStore.Row row, boolean overlay, int index, int count, Runnable close, Runnable previous, Runnable next, Runnable open) {
        this(context, row, overlay, index, count, close, previous, next, open, close);
    }
    AlertDetailLayout(Context context, AlertStore.Row row, boolean overlay, int index, int count, Runnable close, Runnable previous, Runnable next, Runnable open, Runnable externalOpened) {
        super(context); setOrientation(VERTICAL);
        boolean test = row.isTest(), listing = row.kind.equals("listing");
        int emphasis = test ? R.color.test_ink : listing ? R.color.live_ink : R.color.danger;
        GradientDrawable background = new GradientDrawable(); background.setColor(color(R.color.panel)); background.setCornerRadius(dp(overlay ? 8 : 0));
        background.setStroke(dp(test ? 1 : 2), color(test ? R.color.line : emphasis)); setBackground(background); setElevation(dp(overlay ? 12 : 0));
        TextView mode = text(test ? "테스트 · 실제 공지 아님" : listing ? "\u2726 실제 원화상장 알림 \u2726" : row.isDesignation() ? "업비트 유의종목 지정" : row.kind.equals("wallet") ? "\u2726 실제 입출금 중단 공지 \u2726" : "\u2726 실제 체인 중단 경보 \u2726", 14,
            test ? R.color.test_ink : listing ? R.color.live_band_ink : R.color.halt_band_ink, true);
        mode.setTag("alert-mode-banner"); mode.setPadding(dp(20), dp(10), dp(20), dp(10));
        mode.setBackgroundColor(color(test ? R.color.test_band : listing ? R.color.live_band : R.color.halt_band)); addView(mode);
        LinearLayout header = new LinearLayout(context); header.setGravity(Gravity.CENTER_VERTICAL); header.setPadding(dp(20), dp(8), dp(12), 0);
        TextView title = text(row.title(), test ? 20 : 22, emphasis, true); title.setTag("alert-kind-title");
        header.addView(title, new LayoutParams(0, -2, 1)); header.addView(icon("큰 팝업 닫기", android.R.drawable.ic_menu_close_clear_cancel, close), new LayoutParams(dp(52), dp(52)));
        addView(header);
        TextView time = text(new SimpleDateFormat("MM.dd HH:mm:ss", Locale.KOREA).format(new Date(row.at)), 13, R.color.muted, false);
        time.setPadding(dp(20), 0, dp(20), dp(4)); addView(time);
        ScrollView scroll = new ScrollView(context); scroll.setFillViewport(true);
        LinearLayout body = new LinearLayout(context); body.setOrientation(VERTICAL); body.setPadding(dp(20), dp(8), dp(20), dp(20));
        AlertPresentation presentation = new AlertPresentation(row.text);
        for (AlertPresentation.Asset asset : presentation.assets) {
            TextView name = text(asset.name, test ? 30 : 34, emphasis, true); name.setTag("listing-name-" + asset.symbol); body.addView(name);
            TextView pair = text(asset.pair, 19, emphasis, true); pair.setTag("listing-pair-" + asset.symbol); body.addView(pair);
            body.addView(text("시가총액", 13, R.color.muted, false));
            TextView cap = text(asset.cap, test ? 26 : 28, emphasis, true); cap.setTag("listing-cap-" + asset.symbol); body.addView(cap);
            body.addView(text("해외 현물 상장", 13, R.color.muted, false));
            TextView exchanges = text(asset.exchanges, test ? 22 : 24, test ? R.color.test_ink : R.color.ink, true); exchanges.setTag("listing-exchanges-" + asset.symbol);
            if (listing) {
                SpannableString links = new SpannableString(asset.exchanges);
                for (ExchangeTradeLinks.Target target : ExchangeTradeLinks.targets(asset.symbol, asset.exchanges)) links.setSpan(new ClickableSpan() {
                    @Override public void onClick(View widget) { ExchangeTradeLinks.open(context, target, externalOpened); }
                    @Override public void updateDrawState(TextPaint paint) { paint.setColor(color(R.color.accent)); paint.setUnderlineText(true); }
                }, target.start, target.end, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
                exchanges.setText(links); exchanges.setMovementMethod(LinkMovementMethod.getInstance());
            }
            body.addView(exchanges);
            View line = new View(context); line.setBackgroundColor(color(R.color.line)); LayoutParams lineParams = new LayoutParams(-1, dp(1)); lineParams.topMargin = dp(12); lineParams.bottomMargin = dp(20); body.addView(line, lineParams);
        }
        body.addView(text("공지 원문", 13, R.color.muted, true));
        TextView full = text(row.text, 17, R.color.ink, false); full.setTag("alert-full-text"); full.setTextIsSelectable(!overlay); body.addView(full);
        scroll.addView(body); addView(scroll, new LayoutParams(-1, 0, 1));
        LinearLayout actions = new LinearLayout(context); actions.setGravity(Gravity.CENTER_VERTICAL); actions.setPadding(dp(16), dp(8), dp(16), dp(12));
        if (count > 1) {
            MaterialButton back = icon("이전 알림", android.R.drawable.ic_media_previous, previous); back.setEnabled(index > 0); actions.addView(back, new LayoutParams(dp(48), dp(48)));
            TextView position = text((index + 1) + " / " + count, 13, R.color.muted, true); position.setGravity(Gravity.CENTER); actions.addView(position, new LayoutParams(dp(52), -2));
            MaterialButton forward = icon("다음 알림", android.R.drawable.ic_media_next, next); forward.setEnabled(index < count - 1); actions.addView(forward, new LayoutParams(dp(48), dp(48)));
        }
        MaterialButton openButton = new MaterialButton(context, null, com.google.android.material.R.attr.materialButtonOutlinedStyle);
        openButton.setText(overlay ? "앱에서 보기" : "사이트 열기"); openButton.setTextSize(15); openButton.setLetterSpacing(0); openButton.setAllCaps(false); openButton.setCornerRadius(dp(6));
        openButton.setIconResource(overlay ? android.R.drawable.ic_menu_view : android.R.drawable.ic_menu_compass); openButton.setOnClickListener(view -> open.run());
        openButton.setMinHeight(dp(52)); actions.addView(openButton, new LayoutParams(0, -2, 1)); addView(actions);
    }
}
