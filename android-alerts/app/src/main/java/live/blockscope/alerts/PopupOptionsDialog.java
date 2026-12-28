package live.blockscope.alerts;

import android.content.Context;
import android.graphics.Typeface;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.view.View;
import android.widget.LinearLayout;
import android.widget.RadioGroup;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.appcompat.app.AlertDialog;
import androidx.core.content.ContextCompat;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.radiobutton.MaterialRadioButton;
import com.google.android.material.switchmaterial.SwitchMaterial;

final class PopupOptionsDialog {
    static AlertDialog show(Context context, Runnable applied) {
        AlertPrefs prefs = new AlertPrefs(context); int[] choice = {prefs.popupMode()};
        int padding = Math.round(20 * context.getResources().getDisplayMetrics().density);
        LinearLayout body = new LinearLayout(context); body.setOrientation(LinearLayout.VERTICAL); body.setPadding(padding, 0, padding, padding);
        SwitchMaterial auto = new SwitchMaterial(context); auto.setText("자동으로 닫기"); auto.setTextSize(16); auto.setChecked(prefs.popupAutoClose());
        auto.setLetterSpacing(0); auto.setMinHeight(padding * 3); auto.setUseMaterialThemeColors(true); auto.setTag("popup-auto-close"); body.addView(auto);
        TextView timing = new TextView(context); timing.setTextSize(13); timing.setTextColor(ContextCompat.getColor(context, R.color.muted)); timing.setPadding(0, 0, 0, padding);
        timing.setLetterSpacing(0);
        Runnable update = () -> timing.setText(auto.isChecked() ? "잠금 화면 1분 · 일반 알림창 3분" : "수동 종료 · 시간 제한 없음"); update.run();
        auto.setOnCheckedChangeListener((button, checked) -> update.run()); body.addView(timing);
        TextView heading = new TextView(context); heading.setText("앱에서 다른 화면을 열 때"); heading.setTextSize(14); heading.setTypeface(null, Typeface.BOLD);
        heading.setLetterSpacing(0); heading.setTextColor(ContextCompat.getColor(context, R.color.muted)); heading.setPadding(0, padding / 2, 0, padding / 2); body.addView(heading);
        RadioGroup modes = new RadioGroup(context); modes.setOrientation(RadioGroup.VERTICAL);
        String[] descriptions = {"창을 정리하고 알림 내역에 남김", "알림창을 보관했다가 앱 복귀 시 복원", "거래소 화면 위에도 표시 · 별도 권한 필요"};
        for (int i = 0; i < PopupSession.LABELS.length; i++) {
            final int value = i; MaterialRadioButton radio = new MaterialRadioButton(context); radio.setId(View.generateViewId()); radio.setTag("popup-mode-" + i);
            SpannableString label = new SpannableString(PopupSession.LABELS[i] + "\n" + descriptions[i]); label.setSpan(new StyleSpan(Typeface.BOLD), 0, PopupSession.LABELS[i].length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            radio.setText(label); radio.setTextSize(15); radio.setLetterSpacing(0); radio.setSingleLine(false); radio.setMinHeight(padding * 4); radio.setPadding(0, padding / 2, 0, padding / 2); radio.setUseMaterialThemeColors(true);
            modes.addView(radio); radio.setChecked(prefs.popupMode() == i);
            radio.setOnCheckedChangeListener((button, checked) -> { if (checked) { choice[0] = value; if (value == PopupSession.PIN) auto.setChecked(false); } });
        }
        body.addView(modes);
        ScrollView scroll = new ScrollView(context); scroll.addView(body); scroll.setFillViewport(true);
        AlertDialog dialog = new MaterialAlertDialogBuilder(context).setTitle("알림창 동작").setView(scroll)
            .setNegativeButton("취소", null).setPositiveButton("적용", (ignored, which) -> { PopupSession.apply(context, choice[0], auto.isChecked()); applied.run(); }).create();
        dialog.show(); return dialog;
    }
    private PopupOptionsDialog() { }
}
