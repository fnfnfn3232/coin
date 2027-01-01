package live.blockscope.alerts;

import android.Manifest;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.content.res.Configuration;
import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.text.InputType;
import android.view.Menu;
import android.view.MenuItem;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.ScrollView;
import android.widget.TextView;
import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.appcompat.app.AppCompatDialog;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.work.WorkManager;
import androidx.work.WorkInfo;
import androidx.work.Operation;
import com.google.android.material.appbar.MaterialToolbar;
import com.google.android.material.bottomnavigation.BottomNavigationView;
import com.google.android.material.button.MaterialButton;
import com.google.android.material.chip.Chip;
import com.google.android.material.chip.ChipGroup;
import com.google.android.material.dialog.MaterialAlertDialogBuilder;
import com.google.android.material.switchmaterial.SwitchMaterial;
import com.google.firebase.messaging.FirebaseMessaging;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONObject;

public final class MainActivity extends AppCompatActivity {
    private static final int ALERTS = R.id.nav_alerts, STATUS = R.id.nav_status, SETTINGS = R.id.nav_settings, REFRESH = R.id.action_refresh;
    static int restoredTab(int value) {
        if (value == 102 || value == STATUS) return STATUS;
        if (value == 103 || value == SETTINGS) return SETTINGS;
        return ALERTS;
    }
    private final ExecutorService network = Executors.newSingleThreadExecutor();
    private final ExecutorService files = Executors.newSingleThreadExecutor();
    private LinearLayout content; private TextView feedback; private ProgressBar progress; private AlertPrefs prefs;
    private int selected = ALERTS; private String filter = ""; private boolean busy, installing; private JSONObject serverStatus;
    private long lastRefresh; private String openedAlert; private boolean resumed; private AppCompatDialog alertDialog;
    private ScrollView scroller; private WorkInfo updateWork; private boolean updateRequested;
    private boolean manualUpdatePrompt; private long manualUpdateAfter;
    private androidx.appcompat.app.AlertDialog updateDialog, displayHealthDialog;
    private LinearLayout displayHealthBanner; private boolean openDisplayHealth;
    private boolean awaitInstallConfirmation;
    private boolean[] popupPreserve;
    private final android.os.Handler popupTimer = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable popupTimeout = this::closeAlert;
    private final BroadcastReceiver incoming = new BroadcastReceiver() { @Override public void onReceive(Context context, Intent intent) {
        if (AppInstaller.ACTION.equals(intent.getAction())) { renderUpdate(); continueInstallation(); return; }
        if (DisplayHealth.ACTION.equals(intent.getAction())) { refreshDisplayHealth(); maybePromptDisplayHealth(); return; }
        if (UpdateWorker.ACTION.equals(intent.getAction())) renderUpdate(); else render();
        String id = intent.getStringExtra("alertId");
        if (resumed && id != null && !intent.getBooleanExtra("overlayRequested", false) && intent.getLongExtra("expiresAt", 0) > System.currentTimeMillis()) {
            try (AlertStore store = new AlertStore(MainActivity.this)) { AlertStore.Row row = store.find(id); if (row != null) detail(row); }
        }
    } };
    private int color(int id) { return ContextCompat.getColor(this, id); }
    private int dp(float n) { return Math.round(n * getResources().getDisplayMetrics().density); }
    private String time(long value) { return value <= 0 ? "아직 없음" : new SimpleDateFormat("MM.dd HH:mm:ss", Locale.KOREA).format(new Date(value)); }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state); prefs = new AlertPrefs(this);
        if (state != null) { selected = restoredTab(state.getInt("selected", ALERTS)); filter = state.getString("filter", ""); manualUpdatePrompt = state.getBoolean("manualUpdatePrompt"); manualUpdateAfter = state.getLong("manualUpdateCompletion"); }
        LinearLayout root = new LinearLayout(this); root.setOrientation(LinearLayout.VERTICAL); root.setBackgroundColor(color(R.color.surface));
        ViewCompat.setOnApplyWindowInsetsListener(root, (view, insets) -> { Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()); view.setPadding(bars.left, bars.top, bars.right, bars.bottom); return insets; });
        MaterialToolbar toolbar = new MaterialToolbar(this); toolbar.setBackgroundColor(color(R.color.panel)); toolbar.setPadding(dp(8), 0, dp(4), 0);
        LinearLayout brand = new LinearLayout(this); brand.setGravity(Gravity.CENTER_VERTICAL); brand.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        ImageView mark = new ImageView(this); mark.setImageResource(R.drawable.blockscope_mark); brand.addView(mark, new LinearLayout.LayoutParams(dp(36), dp(36)));
        TextView name = text(getString(R.string.app_name), 20, R.color.ink, true); name.setPadding(dp(5), 0, 0, 0); brand.addView(name);
        toolbar.addView(brand, new androidx.appcompat.widget.Toolbar.LayoutParams(-2, -1, Gravity.START));
        toolbar.getMenu().add(Menu.NONE, REFRESH, Menu.NONE, "새로고침").setIcon(R.drawable.ui_refresh).setShowAsAction(MenuItem.SHOW_AS_ACTION_ALWAYS);
        toolbar.getMenu().findItem(REFRESH).setContentDescription("새로고침"); toolbar.getMenu().findItem(REFRESH).setTooltipText("새로고침");
        toolbar.getMenu().findItem(REFRESH).getIcon().mutate().setTint(color(R.color.ink));
        toolbar.setOnMenuItemClickListener(item -> { refresh(); return true; }); root.addView(toolbar, new LinearLayout.LayoutParams(-1, dp(56)));
        View headerLine = new View(this); headerLine.setBackgroundColor(color(R.color.line)); root.addView(headerLine, new LinearLayout.LayoutParams(-1, dp(1)));
        progress = new ProgressBar(this, null, android.R.attr.progressBarStyleHorizontal); progress.setIndeterminate(true); progress.setVisibility(View.GONE); root.addView(progress, new LinearLayout.LayoutParams(-1, dp(3)));
        feedback = text("", 13, R.color.muted, false); feedback.setPadding(dp(20), dp(8), dp(20), dp(8)); feedback.setVisibility(View.GONE); feedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE); root.addView(feedback);
        displayHealthBanner = new LinearLayout(this); displayHealthBanner.setOrientation(LinearLayout.VERTICAL);
        displayHealthBanner.setPadding(dp(20), dp(10), dp(20), dp(10)); displayHealthBanner.setBackgroundColor(color(R.color.panel));
        displayHealthBanner.setTag("display-health-banner"); displayHealthBanner.setVisibility(View.GONE); root.addView(displayHealthBanner);
        ScrollView scroll = new ScrollView(this); scroller = scroll; scroll.setFillViewport(true);
        content = new LinearLayout(this); content.setOrientation(LinearLayout.VERTICAL); content.setPadding(dp(20), dp(20), dp(20), dp(24)); scroll.addView(content);
        root.addView(scroll, new LinearLayout.LayoutParams(-1, 0, 1));
        BottomNavigationView navigation = new BottomNavigationView(this); navigation.setBackgroundColor(color(R.color.panel));
        navigation.setElevation(0); navigation.setItemIconSize(dp(22)); navigation.setItemActiveIndicatorEnabled(false); navigation.setItemHorizontalTranslationEnabled(false);
        ColorStateList navigationColors = new ColorStateList(new int[][]{new int[]{android.R.attr.state_checked}, new int[]{}}, new int[]{color(R.color.accent), color(R.color.muted)});
        navigation.setItemIconTintList(navigationColors); navigation.setItemTextColor(navigationColors); navigation.setItemRippleColor(ColorStateList.valueOf(color(R.color.accent_soft)));
        navigation.setItemTextAppearanceActive(R.style.TextAppearance_Blockscope_Navigation); navigation.setItemTextAppearanceInactive(R.style.TextAppearance_Blockscope_Navigation);
        navigation.getMenu().add(Menu.NONE, ALERTS, 0, R.string.nav_alerts).setIcon(R.drawable.ui_bell);
        navigation.getMenu().add(Menu.NONE, STATUS, 1, R.string.nav_status).setIcon(R.drawable.ui_activity);
        navigation.getMenu().add(Menu.NONE, SETTINGS, 2, R.string.nav_settings).setIcon(R.drawable.ui_settings);
        navigation.setSelectedItemId(selected); navigation.setOnItemSelectedListener(item -> { selected = item.getItemId(); render(); return true; });
        View navigationLine = new View(this); navigationLine.setBackgroundColor(color(R.color.line)); root.addView(navigationLine, new LinearLayout.LayoutParams(-1, dp(1))); root.addView(navigation);
        setContentView(root); render(); openIntent(getIntent());
        WorkManager.getInstance(this).getWorkInfosForUniqueWorkLiveData(UpdateWorker.CHECK).observe(this, rows -> {
            WorkInfo next = UpdateWorker.latest(rows);
            if (java.util.Objects.equals(updateWork, next)) return;
            updateWork = next; updateRequested = false; renderUpdate();
        });
    }
    @Override protected void onResume() { super.onResume(); resumed = true; AppInstaller.reconcile(this); render(); restorePopup(); continueInstallation(); DisplayHealthWorker.schedule(this); UpdateWorker.schedule(this); if (!prefs.token().isEmpty() && UpdateTiming.due(System.currentTimeMillis(), lastRefresh, 30000)) refresh(); maybePromptDisplayHealth(); maybePromptUpdate(); }
    @Override protected void onPause() { resumed = false; super.onPause(); }
    @Override protected void onStart() { super.onStart(); IntentFilter filter = new IntentFilter(BuildConfig.APPLICATION_ID + ".ALERT_RECEIVED"); filter.addAction(UpdateWorker.ACTION); filter.addAction(DisplayHealth.ACTION); filter.addAction(AppInstaller.ACTION); ContextCompat.registerReceiver(this, incoming, filter, ContextCompat.RECEIVER_NOT_EXPORTED); }
    @Override protected void onStop() { if (!isChangingConfigurations()) leaveAlert(); unregisterReceiver(incoming); super.onStop(); }
    @Override protected void onNewIntent(Intent intent) { super.onNewIntent(intent); setIntent(intent); openIntent(intent); }
    @Override protected void onSaveInstanceState(@NonNull Bundle state) { state.putInt("selected", selected); state.putString("filter", filter); state.putBoolean("manualUpdatePrompt", manualUpdatePrompt); state.putLong("manualUpdateCompletion", manualUpdateAfter); super.onSaveInstanceState(state); }
    @Override protected void onDestroy() { resumed = false; popupTimer.removeCallbacksAndMessages(null); if (displayHealthDialog != null) displayHealthDialog.dismiss(); if (updateDialog != null) updateDialog.dismiss(); if (alertDialog != null) { if (isChangingConfigurations() && popupPreserve != null) popupPreserve[0] = true; alertDialog.dismiss(); } network.shutdown(); files.shutdown(); super.onDestroy(); }
    private void openIntent(Intent intent) {
        if (intent == null) return;
        try {
        if (intent.getBooleanExtra("openInstallConfirmation", false)) { intent.removeExtra("openInstallConfirmation"); selected = SETTINGS; awaitInstallConfirmation = true; renderUpdate(); continueInstallation(); return; }
        if (intent.getBooleanExtra("openDisplayHealth", false)) { intent.removeExtra("openDisplayHealth"); selected = SETTINGS; openDisplayHealth = true; render(); maybePromptDisplayHealth(); return; }
        if (intent.getBooleanExtra("openUpdate", false)) { intent.removeExtra("openUpdate"); selected = SETTINGS; manualUpdatePrompt = true; manualUpdateAfter = 0; renderUpdate(); return; }
        String id = intent.getStringExtra("alertId");
        if (id != null) { intent.removeExtra("alertId"); if (!id.equals(openedAlert)) try (AlertStore store = new AlertStore(this)) { AlertStore.Row row = store.find(id); if (row != null) detail(row); } }
        } catch (RuntimeException error) { feedback("알림 링크를 열지 못했습니다. 저장된 알림은 유지됩니다.", true); }
    }
    private TextView text(String value, int size, int tint, boolean strong) {
        TextView view = new TextView(this); view.setText(value); view.setTextSize(size); view.setTextColor(color(tint)); view.setLetterSpacing(0); view.setLineSpacing(dp(2), 1);
        if (strong) view.setTypeface(Typeface.DEFAULT, Typeface.BOLD); return view;
    }
    private void heading(String value) {
        boolean first = content.getChildCount() == 0;
        TextView view = text(value, first ? 23 : 16, R.color.ink, true); view.setPadding(0, dp(first ? 4 : 24), 0, dp(first ? 18 : 10)); content.addView(view);
    }
    private TextView label(String name, String value) {
        TextView title = text(name, 12, R.color.muted, false); title.setPadding(0, dp(10), 0, dp(3)); content.addView(title);
        TextView detail = text(value, 15, R.color.ink, false); detail.setTextIsSelectable(true); content.addView(detail);
        View line = new View(this); line.setBackgroundColor(color(R.color.line)); LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, dp(1)); params.topMargin = dp(10); content.addView(line, params);
        return detail;
    }
    private MaterialButton command(String title, int icon, Runnable click) {
        MaterialButton button = new MaterialButton(this, null, com.google.android.material.R.attr.materialButtonOutlinedStyle); button.setText(title); button.setAllCaps(false); button.setLetterSpacing(0); button.setCornerRadius(dp(6));
        int resource = icon == android.R.drawable.ic_popup_sync ? R.drawable.ui_refresh : icon == android.R.drawable.ic_menu_preferences ? R.drawable.ui_settings
            : icon == android.R.drawable.ic_dialog_info || icon == android.R.drawable.ic_dialog_alert ? R.drawable.ui_shield
            : icon == android.R.drawable.ic_menu_add ? R.drawable.ui_link : icon == R.drawable.ic_notification ? R.drawable.ui_bell
            : icon == android.R.drawable.ic_menu_view ? R.drawable.ui_chevron : icon;
        button.setIconResource(resource); button.setIconSize(dp(20)); button.setIconPadding(dp(12)); button.setIconTint(ColorStateList.valueOf(color(R.color.muted)));
        button.setTextSize(14); button.setTextColor(color(R.color.ink)); button.setGravity(Gravity.START | Gravity.CENTER_VERTICAL); button.setSingleLine(false);
        button.setPadding(dp(12), dp(8), dp(12), dp(8)); button.setStrokeWidth(0); button.setBackgroundTintList(ColorStateList.valueOf(Color.TRANSPARENT));
        button.setRippleColor(ColorStateList.valueOf(color(R.color.accent_soft))); button.setElevation(0); button.setStateListAnimator(null);
        button.setMinHeight(dp(50)); button.setOnClickListener(view -> click.run()); return button;
    }
    private void addCommand(String title, int icon, Runnable click) { MaterialButton button = command(title, icon, click); LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.topMargin = dp(3); content.addView(button, params); }
    private void render() {
        if (content == null || isFinishing() || isDestroyed()) return;
        content.removeAllViews();
        AppUpdates.Release update = AppUpdates.ready(this);
        if (update != null && selected != SETTINGS) { label("앱 업데이트", update.versionName + " 설치 준비됨"); addCommand("업데이트 설치", android.R.drawable.stat_sys_download_done, this::installUpdate); }
        if (selected == SETTINGS) renderSettings(); else if (selected == STATUS) renderStatus(); else renderAlerts();
        refreshDisplayHealth();
    }
    private void refreshDisplayHealth() {
        if (displayHealthBanner == null || isFinishing() || isDestroyed()) return;
        DisplayHealth.check(this); DisplayHealth.Issue issue = DisplayHealth.inspect(this);
        displayHealthBanner.removeAllViews(); displayHealthBanner.setVisibility(issue.blocked() ? View.VISIBLE : View.GONE);
        if (!issue.blocked()) { openDisplayHealth = false; if (displayHealthDialog != null) displayHealthDialog.dismiss(); return; }
        TextView message = text(issue.message, 14, R.color.danger, true); message.setTag("display-health-message"); displayHealthBanner.addView(message);
        MaterialButton action = command(issue.button(), android.R.drawable.ic_dialog_alert, () -> openDisplayHealthSettings(DisplayHealth.inspect(this)));
        action.setTag("display-health-action"); displayHealthBanner.addView(action, new LinearLayout.LayoutParams(-1, -2));
    }
    private void maybePromptDisplayHealth() {
        if (!resumed || isFinishing() || isDestroyed() || displayHealthDialog != null || updateDialog != null || alertDialog != null) return;
        DisplayHealth.Issue issue = DisplayHealth.inspect(this); long now = System.currentTimeMillis();
        if (!issue.blocked() || !openDisplayHealth && !prefs.displayPromptDue(issue.key(), now)) return;
        openDisplayHealth = false;
        displayHealthDialog = new MaterialAlertDialogBuilder(this).setTitle("잠금화면 큰 알림 점검 필요")
            .setMessage(issue.message + "\n\n앱이 이 권한을 강제로 허용할 수는 없습니다.")
            .setNegativeButton("나중에", null).setPositiveButton("설정 확인", (dialog, which) -> openDisplayHealthSettings(DisplayHealth.inspect(this))).create();
        displayHealthDialog.setOnDismissListener(ignored -> displayHealthDialog = null);
        displayHealthDialog.show(); prefs.displayPromptShown(issue.key(), now);
    }
    private void openDisplayHealthSettings(DisplayHealth.Issue issue) {
        if (!issue.blocked()) { refreshDisplayHealth(); return; }
        if ("fullscreen".equals(issue.code)) { lockPermission(); return; }
        if ("notifications".equals(issue.code)) { notificationPermission(); return; }
        Intent settings = issue.settings(this);
        if (settings != null) systemSetting(settings);
        else { selected = SETTINGS; render(); scroller.scrollTo(0, 0); }
    }
    private void renderAlerts() {
        heading("알림 내역");
        ChipGroup group = new ChipGroup(this); group.setSingleSelection(true); group.setSelectionRequired(true);
        String[] labels = {"전체", "상장", "체인 중단", "중단·유의"}, values = {"", "listing", "chain", "wallet"};
        for (int i = 0; i < labels.length; i++) {
            final String value = values[i]; Chip chip = new Chip(this); chip.setId(View.generateViewId()); chip.setText(labels[i]); chip.setTextSize(13);
            chip.setCheckable(true); chip.setChecked(filter.equals(value)); chip.setCheckedIconVisible(false); chip.setChipCornerRadius(dp(6)); chip.setChipStrokeWidth(dp(1));
            chip.setChipBackgroundColor(new ColorStateList(new int[][]{new int[]{android.R.attr.state_checked}, new int[]{}}, new int[]{color(R.color.accent_soft), color(R.color.panel)}));
            chip.setChipStrokeColor(new ColorStateList(new int[][]{new int[]{android.R.attr.state_checked}, new int[]{}}, new int[]{color(R.color.accent), color(R.color.line)}));
            chip.setTextColor(new ColorStateList(new int[][]{new int[]{android.R.attr.state_checked}, new int[]{}}, new int[]{color(R.color.accent), color(R.color.muted)}));
            chip.setEnsureMinTouchTargetSize(true); chip.setOnClickListener(view -> { filter = value; render(); }); group.addView(chip);
        }
        content.addView(group);
        List<AlertStore.Row> rows; try (AlertStore store = new AlertStore(this)) { rows = store.rows(filter); }
        TextView count = text(rows.size() + "건", 12, R.color.muted, false); count.setPadding(0, dp(10), 0, dp(14)); content.addView(count);
        if (rows.isEmpty()) {
            LinearLayout emptyState = new LinearLayout(this); emptyState.setOrientation(LinearLayout.VERTICAL); emptyState.setGravity(Gravity.CENTER_HORIZONTAL); emptyState.setPadding(dp(16), dp(42), dp(16), dp(32));
            ImageView icon = new ImageView(this); icon.setImageResource(R.drawable.blockscope_mark); icon.setContentDescription(getString(R.string.app_name));
            emptyState.addView(icon, new LinearLayout.LayoutParams(dp(72), dp(72)));
            TextView empty = text("아직 알림이 없습니다.", 17, R.color.ink, true); empty.setGravity(Gravity.CENTER); empty.setPadding(0, dp(14), 0, dp(8)); emptyState.addView(empty);
            if (prefs.token().isEmpty()) {
                MaterialButton pair = command("기기 연결", android.R.drawable.ic_menu_add, this::pairDialog);
                pair.setBackgroundTintList(ColorStateList.valueOf(color(R.color.accent))); pair.setTextColor(color(R.color.on_accent)); pair.setIconTint(ColorStateList.valueOf(color(R.color.on_accent)));
                pair.setGravity(Gravity.CENTER); LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.topMargin = dp(18); emptyState.addView(pair, params);
            }
            content.addView(emptyState, new LinearLayout.LayoutParams(-1, -2));
            return;
        }
        for (AlertStore.Row row : rows) {
            int tone = row.isTest() ? R.color.test_ink : row.kind.equals("listing") ? R.color.live_ink : R.color.danger;
            LinearLayout item = new LinearLayout(this); item.setOrientation(LinearLayout.VERTICAL); item.setPadding(dp(16), dp(14), dp(16), dp(14));
            GradientDrawable background = new GradientDrawable(); background.setColor(color(R.color.panel)); background.setCornerRadius(dp(8)); background.setStroke(dp(1), color(R.color.line)); item.setBackground(background);
            String category = row.title(); android.text.SpannableString metadata = new android.text.SpannableString(category + " · " + time(row.at));
            metadata.setSpan(new android.text.style.StyleSpan(Typeface.BOLD), 0, category.length(), 0);
            metadata.setSpan(new android.text.style.ForegroundColorSpan(color(R.color.muted)), category.length(), metadata.length(), 0);
            metadata.setSpan(new android.text.style.RelativeSizeSpan(0.92f), category.length(), metadata.length(), 0);
            TextView meta = text("", 12, tone, false); meta.setText(metadata); item.addView(meta);
            item.addView(text(row.timing(), 13, R.color.muted, false));
            TextView summary = text(row.text, 15, R.color.ink, false); summary.setMaxLines(4); summary.setEllipsize(android.text.TextUtils.TruncateAt.END); summary.setPadding(0, dp(8), 0, 0); item.addView(summary);
            item.setOnClickListener(view -> detail(row)); item.setFocusable(true); item.setContentDescription(row.title() + ", " + time(row.at) + ", 상세 보기");
            LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.bottomMargin = dp(10); content.addView(item, params);
        }
    }
    private void renderStatus() {
        heading("연결 상태");
        label("기기", Build.MANUFACTURER + " " + Build.MODEL);
        label("서버 연결", prefs.token().isEmpty() ? "연결 안 됨" : serverStatus == null ? "등록 확인 필요" : serverStatus.optBoolean("connected") ? "푸시 토큰 등록됨" : "푸시 토큰 등록 대기");
        label("휴대폰 알림", AlertNotifications.allowed(this) ? "허용됨" : "알림 허용 필요");
        heading("내 알림 대상");
        alertScope("업비트 원화 상장", "listings", AlertNotifications.LISTINGS,
            "KRW가 포함된 신규 거래지원 · BTC·USDT만 추가되는 공지는 제외");
        alertScope("체인 중단", "chains", AlertNotifications.CHAINS,
            "원화 상장 코인 · 내부시총 업비트 22억원 미만, 빗썸 15억원 미만");
        alertScope("업비트 즉시 입금 중단", "wallets", AlertNotifications.WALLETS,
            "원화 상장 · 내부시총 35억원 이하 · 입금 또는 입출금 동시 중단만 해당\n중단 예정·출금만 중단·빗썸 공지는 제외");
        alertScope("업비트 유의종목 지정", "wallets", AlertNotifications.WALLETS,
            "KRW·BTC 마켓 신규 지정 · 내부시총 35억원 이하 · 해제·연장 제외");
        heading("최근 알림");
        label("마지막 자료 동기화", time(prefs.lastSync()));
        label("마지막 실제 푸시 수신", time(prefs.lastPushAt()));
        label("마지막 알림 게시", time(prefs.lastNotificationAt()));
        label("알림 게시 상태", AlertNotifications.outcomeText(prefs.notificationOutcome()));
        heading("화면 표시");
        label("상장 알림 채널", channelEnabled(AlertNotifications.LISTINGS) ? "켜짐" : "꺼짐");
        label("체인 알림 채널", channelEnabled(AlertNotifications.CHAINS) ? "켜짐" : "꺼짐");
        label("입출금 중단 알림 채널", channelEnabled(AlertNotifications.WALLETS) ? "켜짐" : "꺼짐");
        label("잠금화면 큰 알림", LockAlerts.status(this));
        label("마지막 화면 권한 점검", time(prefs.displayHealthCheckedAt()));
        label("권한 경고 게시 상태", DisplayHealth.resultText(prefs.displayWarningResult()));
        label("마지막 전체화면 요청", time(prefs.fullScreenAttemptAt()) + "\n" + prefs.fullScreenResult());
        label("마지막 큰 창 활성화", time(prefs.lockWindowActivatedAt()));
        addCommand("표시 진단 복사", android.R.drawable.ic_menu_info_details, this::copyDisplayDiagnostics);
        heading("휴대폰 환경");
        label("인터넷", AlertReadiness.network(this));
        label("Google 푸시 서비스", AlertReadiness.google(this));
        label("백그라운드 실행", AlertReadiness.background(this));
        label("배터리", AlertReadiness.battery(this));
        label("모바일 데이터", AlertReadiness.dataSaver(this));
        label("소리·화면 방해 금지", AlertReadiness.interruptions(this));
        label("자동 복구 점검", time(prefs.recoveryCheckedAt()) + (prefs.recoveryError().isEmpty() ? "" : " · " + prefs.recoveryError()));
        addCommand("연결 복구 점검", android.R.drawable.ic_popup_sync, () -> { RecoveryWorker.enqueue(this); feedback("연결 복구 점검을 요청했습니다. 네트워크 연결 상태에 따라 실행됩니다.", false); });
        if (serverStatus != null && !serverStatus.optString("error").isEmpty()) label("푸시 상태", errorText(serverStatus.optString("error")));
        addCommand("연결 다시 확인", android.R.drawable.ic_popup_sync, this::refresh);
        if (prefs.token().isEmpty()) addCommand("기기 연결", android.R.drawable.ic_menu_add, this::pairDialog);
    }
    private void alertScope(String title, String preference, String channel, String scope) {
        String state = !prefs.enabled(preference) ? "설정 꺼짐"
            : !AlertNotifications.allowed(this) ? "휴대폰 알림 차단"
            : !channelEnabled(channel) ? "알림 채널 차단"
            : prefs.token().isEmpty() ? "기기 연결 필요"
            : serverStatus == null || !serverStatus.optBoolean("connected") ? "서버 등록 확인 필요"
            : "수신 설정 켜짐";
        label(title + " · " + state, scope);
    }
    private boolean channelEnabled(String id) {
        return !AlertNotifications.channelBlocked(this, id);
    }
    private void toggle(String title, String key, boolean remote) {
        SwitchMaterial control = new SwitchMaterial(this); control.setText(title); styleToggle(control); control.setChecked(prefs.enabled(key));
        control.setOnCheckedChangeListener((button, checked) -> { prefs.enabled(key, checked); if (remote) RegistrationWorker.enqueue(this); if (key.equals("updates")) UpdateWorker.schedule(this); DisplayHealthWorker.schedule(this); refreshDisplayHealth(); }); content.addView(control);
    }
    private void styleToggle(SwitchMaterial control) {
        control.setTextColor(color(R.color.ink)); control.setTextSize(15); control.setMinHeight(dp(54)); control.setPadding(dp(2), dp(8), dp(2), dp(8)); control.setSingleLine(false); control.setUseMaterialThemeColors(true);
    }
    private void renderSettings() {
        heading("알림 설정"); toggle("업비트 원화 상장", "listings", true); toggle("체인 중단 감지", "chains", true); toggle("업비트 입금 중단·유의종목 지정", "wallets", true); toggle("잠금 화면에 내용 표시", "preview", false);
        heading("알림창");
        label("현재 표시 방식", (prefs.popupAutoClose() ? "자동 종료 · " : "수동 종료 · ") + PopupSession.LABELS[prefs.popupMode()]);
        MaterialButton popupSettings = command("알림창 동작 선택", android.R.drawable.ic_menu_preferences, this::popupOptions); popupSettings.setTag("popup-policy"); content.addView(popupSettings);
        heading("잠금·화면 꺼짐 알림");
        SwitchMaterial locked = new SwitchMaterial(this); locked.setText("잠금·화면 꺼짐에도 큰 알림"); styleToggle(locked); locked.setChecked(prefs.lockPopupEnabled());
        locked.setOnCheckedChangeListener((button, checked) -> {
            if (!checked) { prefs.lockPopupEnabled(false); DisplayHealthWorker.schedule(this); refreshDisplayHealth(); return; }
            new MaterialAlertDialogBuilder(this).setTitle("잠금화면에 큰 알림을 표시할까요?")
                .setMessage("잠금 상태에서도 코인명·시총·해외거래소와 공지 내용이 누구에게나 보입니다. 알림창 유지 설정이 적용되며, 휴대폰 잠금은 해제하지 않습니다.")
                .setNegativeButton("취소", (dialog, which) -> locked.setChecked(false))
                .setOnCancelListener(dialog -> locked.setChecked(false))
                .setPositiveButton("허용", (dialog, which) -> { prefs.lockPopupEnabled(true); DisplayHealthWorker.schedule(this); refreshDisplayHealth(); lockPermission(); }).show();
        }); content.addView(locked);
        label("잠금화면 큰 알림", LockAlerts.status(this));
        if (Build.VERSION.SDK_INT >= 34) label("전체화면 알림 권한", LockAlerts.systemAllowed(this) ? "허용됨" : "허용 필요");
        addCommand("전체화면 알림 권한 (잠금·화면 꺼짐)", android.R.drawable.ic_menu_preferences, this::lockPermission);
        addCommand("잠금화면 큰 알림 미리 보기", android.R.drawable.ic_menu_view, this::lockPreview);
        heading("다른 앱 사용 중 팝업");
        SwitchMaterial large = new SwitchMaterial(this); large.setText("다른 앱 위에 큰 팝업"); styleToggle(large); large.setChecked(prefs.largePopupEnabled());
        large.setOnCheckedChangeListener((button, checked) -> { prefs.largePopupEnabled(checked); if (checked && !Settings.canDrawOverlays(this)) overlayPermission(); if (!checked) stopService(new Intent(this, AlertOverlayService.class)); }); content.addView(large);
        label("다른 앱 위에 표시 권한", Settings.canDrawOverlays(this) ? "허용됨" : "허용 필요");
        addCommand("다른 앱 위에 표시 권한", android.R.drawable.ic_menu_preferences, this::overlayPermission);
        addCommand("다른 앱 위 큰 팝업 테스트", android.R.drawable.ic_menu_view, this::largePopupTest);
        heading("휴대폰 알림·연결");
        addCommand("휴대폰 알림 허용", R.drawable.ic_notification, this::notificationPermission);
        addCommand("상장 알림 소리·팝업", android.R.drawable.ic_menu_preferences, () -> channelSettings(AlertNotifications.LISTINGS));
        addCommand("체인 알림 소리·팝업", android.R.drawable.ic_menu_preferences, () -> channelSettings(AlertNotifications.CHAINS));
        addCommand("입출금 중단 알림 소리·팝업", android.R.drawable.ic_menu_preferences, () -> channelSettings(AlertNotifications.WALLETS));
        addCommand("휴대폰 테스트 알림", R.drawable.ic_notification, this::localTest);
        addCommand("앱 배터리·백그라운드 설정", android.R.drawable.ic_menu_preferences, () -> systemSetting(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        addCommand("배터리 최적화 목록", android.R.drawable.ic_menu_preferences, () -> systemSetting(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS)));
        addCommand("백그라운드 데이터 설정", android.R.drawable.ic_menu_preferences, () -> systemSetting(new Intent(Settings.ACTION_IGNORE_BACKGROUND_DATA_RESTRICTIONS_SETTINGS, Uri.parse("package:" + getPackageName()))));
        if (prefs.token().isEmpty()) addCommand("기기 연결", android.R.drawable.ic_menu_add, this::pairDialog);
        else addCommand("기기 연결 해제", android.R.drawable.ic_menu_close_clear_cancel, this::unlink);
        heading("거래소 앱 연결");
        for (ExchangeTradeLinks.Target target : ExchangeTradeLinks.targets("BTC", "바이낸스(USDT) · 게이트아이오(USDT)")) {
            label(target.label, ExchangeTradeLinks.status(this, target));
            addCommand(target.label + " BTC/USDT 열기", R.drawable.ui_link, () -> ExchangeTradeLinks.open(this, target, () -> { }));
        }
        addCommand("저장된 알림 지우기", android.R.drawable.ic_menu_delete, () -> new MaterialAlertDialogBuilder(this).setTitle("알림 내역을 지울까요?").setMessage("휴대폰에 저장된 내역만 지워집니다.").setNegativeButton("취소", null).setPositiveButton("지우기", (dialog, which) -> { try (AlertStore store = new AlertStore(this)) { store.clear(); } PopupSession.clear(this); render(); }).show());
        heading("앱 업데이트");
        label("현재 설치 버전", BuildConfig.VERSION_NAME);
        toggle("앱 업데이트 자동 확인", "updates", false);
        label("업데이트 상태", updateStatus()).setTag("app-update-status");
        if (!AppInstaller.status(this).isEmpty()) label("설치 진행 상태", AppInstaller.status(this));
        if (!prefs.updateVersion().isEmpty()) label("마지막 조회된 서버 버전", prefs.updateVersion());
        label("마지막 확인 시각", time(prefs.updateCheckedAt()));
        MaterialButton check = command("업데이트 확인", android.R.drawable.stat_sys_download, this::checkUpdate);
        check.setTag("update-check");
        check.setEnabled(!updateRequested && (updateWork == null || updateWork.getState() != WorkInfo.State.RUNNING)); content.addView(check);
        AppUpdates.Release ready = AppUpdates.ready(this);
        if (ready != null) {
            MaterialButton install = new MaterialButton(this); install.setText(AppInstaller.busy(this) ? "설치 확인 계속" : ready.versionName + " 업데이트 설치"); install.setTextSize(17); install.setAllCaps(false); install.setLetterSpacing(0);
            install.setSingleLine(false);
            install.setIconResource(android.R.drawable.stat_sys_download_done); install.setMinHeight(dp(56)); install.setCornerRadius(dp(6)); install.setTag("update-install");
            install.setEnabled(!installing); install.setOnClickListener(view -> installUpdate()); LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(-1, -2); params.topMargin = dp(8); content.addView(install, params);
            if (AppInstaller.busy(this)) addCommand("설치 취소", android.R.drawable.ic_menu_close_clear_cancel, () -> { AppInstaller.cancel(this); renderUpdate(); });
        }
    }
    private void renderUpdate() {
        if (scroller == null || isFinishing() || isDestroyed()) return;
        int position = scroller.getScrollY(); int view = selected; render();
        scroller.post(() -> { if (selected == view && !isDestroyed()) scroller.scrollTo(0, position); });
        maybePromptUpdate();
    }
    private void maybePromptUpdate() {
        if (!manualUpdatePrompt || !resumed || updateRequested || isFinishing() || isDestroyed() || updateDialog != null || alertDialog != null || displayHealthDialog != null) return;
        if (updateWork != null && !updateWork.getState().isFinished()) return;
        if (manualUpdateAfter > 0 ? prefs.updateCompletion() < manualUpdateAfter : prefs.updateCheckedAt() <= 0) return;
        AppUpdates.Release ready = AppUpdates.ready(this); manualUpdatePrompt = false;
        if (ready == null) return;
        View install = content.findViewWithTag("update-install");
        if (install != null) install.getViewTreeObserver().addOnGlobalLayoutListener(new android.view.ViewTreeObserver.OnGlobalLayoutListener() {
            @Override public void onGlobalLayout() {
                if (install.getViewTreeObserver().isAlive()) install.getViewTreeObserver().removeOnGlobalLayoutListener(this);
                if (!isDestroyed()) install.requestRectangleOnScreen(new android.graphics.Rect(0, 0, install.getWidth(), install.getHeight()), true);
            }
        });
        updateDialog = new MaterialAlertDialogBuilder(this).setTitle("업데이트 설치")
            .setMessage("현재 " + BuildConfig.VERSION_NAME + " → 새 버전 " + ready.versionName + "\n다운로드와 검증이 완료됐습니다. 지금 설치할까요?")
            .setNegativeButton("나중에", null).setPositiveButton("설치", (dialog, which) -> installUpdate()).create();
        updateDialog.setOnDismissListener(ignored -> updateDialog = null); updateDialog.show();
    }
    private String updateStatus() {
        if (prefs.token().isEmpty()) return "업데이트를 확인하려면 기기를 연결해 주세요.";
        if (updateRequested) return "업데이트 확인을 요청하고 있습니다.";
        if (updateWork != null) {
            WorkInfo.State state = updateWork.getState();
            if (state == WorkInfo.State.RUNNING) return AppUpdates.activeStatus(updateWork.getProgress().getString("phase"), updateWork.getProgress().getString("version") == null ? "" : updateWork.getProgress().getString("version"));
            if (state == WorkInfo.State.ENQUEUED || state == WorkInfo.State.BLOCKED) return updateWork.getRunAttemptCount() > 0
                ? "확인 또는 다운로드 실패 · 자동 재시도 대기 중입니다. 지금 다시 확인할 수도 있습니다."
                : "확인 대기 중 · 네트워크 연결과 시스템 실행을 기다리고 있습니다.";
            if (state == WorkInfo.State.CANCELLED) return "업데이트 확인이 취소됐습니다. 다시 확인해 주세요.";
        }
        JSONObject previous = prefs.readyUpdate();
        if ("ready".equals(prefs.updateResult())) {
            if (previous != null && previous.optInt("versionCode") <= BuildConfig.VERSION_CODE) return "설치 완료 · 현재 버전 " + BuildConfig.VERSION_NAME + ". 새 버전 여부는 다시 확인해 주세요.";
            if (AppUpdates.ready(this) == null) return "다운로드한 설치 파일이 없습니다. 업데이트를 다시 확인해 주세요.";
        }
        if ("latest".equals(prefs.updateResult()) && prefs.updateCheckedBuild() != BuildConfig.VERSION_CODE) return "현재 버전 " + BuildConfig.VERSION_NAME + ". 새 버전 여부를 다시 확인해 주세요.";
        return AppUpdates.completedStatus(prefs.updateResult(), prefs.updateVersion(), prefs.updateError());
    }
    private void checkUpdate() {
        if (prefs.token().isEmpty()) { pairDialog(); return; }
        boolean retry = updateWork != null && updateWork.getState() == WorkInfo.State.ENQUEUED && updateWork.getRunAttemptCount() > 0;
        manualUpdatePrompt = true; manualUpdateAfter = prefs.updateCompletion() + 1; updateRequested = true; feedback("", false); renderUpdate();
        Operation operation = UpdateWorker.check(this, retry);
        if (operation != null) operation.getResult().addListener(() -> {
            try { operation.getResult().get(); updateRequested = false; renderUpdate(); }
            catch (Exception error) { manualUpdatePrompt = false; updateRequested = false; renderUpdate(); feedback("업데이트 확인을 시작하지 못했습니다. 다시 눌러 주세요.", true); }
        }, ContextCompat.getMainExecutor(this));
        else { manualUpdatePrompt = false; updateRequested = false; renderUpdate(); }
    }
    private void channelSettings(String channel) { startActivity(new Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()).putExtra(Settings.EXTRA_CHANNEL_ID, channel)); }
    private void notificationPermission() {
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 70);
        else startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
    }
    @Override public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] results) { super.onRequestPermissionsResult(requestCode, permissions, results); render(); }
    private void localTest() {
        if (!AlertNotifications.allowed(this)) { notificationPermission(); return; }
        AlertStore.Row row = new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] 휴대폰 알림 표시 확인용입니다. 서버 푸시 수신 시험이나 실제 상장 공지가 아닙니다.", System.currentTimeMillis());
        try (AlertStore store = new AlertStore(this)) { store.save(row); }
        AlertNotifications.show(this, row, System.currentTimeMillis() + 600000); feedback("휴대폰 테스트 알림을 표시했습니다.", false);
    }
    private void overlayPermission() {
        permissionSetting(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + getPackageName())),
            "다른 앱 위에 표시");
    }
    private void permissionSetting(Intent intent, String title) {
        try { startActivity(intent); }
        catch (RuntimeException error) {
            new MaterialAlertDialogBuilder(this).setTitle(title + " 설정")
                .setMessage("설정 화면을 바로 열지 못했습니다. 휴대폰 설정 → 애플리케이션 → 특별한 접근 → " + title + "에서 블록스코프를 선택해 주세요.")
                .setNegativeButton("닫기", null)
                .setPositiveButton("앱 설정 열기", (dialog, which) -> systemSetting(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName())))).show();
        }
    }
    private void systemSetting(Intent intent) {
        try { startActivity(intent); } catch (RuntimeException error) { feedback("휴대폰 설정에서 해당 항목을 직접 확인해 주세요.", true); }
    }
    private void copyDisplayDiagnostics() {
        String report = "블록스코프 " + BuildConfig.VERSION_NAME + " / Android " + Build.VERSION.RELEASE + " (" + Build.VERSION.SDK_INT + ")\n"
            + Build.MANUFACTURER + " " + Build.MODEL + "\n" + LockAlerts.status(this)
            + "\n실제 푸시 수신: " + time(prefs.lastPushAt()) + "\n알림 게시: " + time(prefs.lastNotificationAt())
            + "\n전체화면 요청: " + time(prefs.fullScreenAttemptAt()) + " / " + prefs.fullScreenResult()
            + "\n큰 창 활성화: " + time(prefs.lockWindowActivatedAt())
            + "\n화면 권한 점검: " + time(prefs.displayHealthCheckedAt()) + " / " + DisplayHealth.inspect(this).code
            + "\n권한 경고 게시: " + prefs.displayWarningResult() + AppInstaller.diagnostics(this)
            + "\n거래소 앱 연결\n" + ExchangeTradeLinks.diagnostics(this);
        getSystemService(android.content.ClipboardManager.class).setPrimaryClip(android.content.ClipData.newPlainText("블록스코프 표시 진단", report));
        feedback("표시 진단을 복사했습니다. 인증정보와 알림 본문은 포함하지 않습니다.", false);
    }
    private void lockPermission() {
        if (Build.VERSION.SDK_INT >= 34) {
            permissionSetting(new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT, Uri.parse("package:" + getPackageName())),
                "전체화면 알림");
        } else {
            systemSetting(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
        }
    }
    private void lockPreview() {
        if (!LockAlerts.permitted(this, "listing")) { feedback("잠금화면 큰 알림을 켜고 전체화면 알림 권한을 허용해 주세요.", true); return; }
        AlertStore.Row row = new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] 잠금화면 표시 미리 보기 · 실제 발송 없음\nDIA/KRW | 바이낸스(USDT) · 코인베이스(USD) | 시총 약 368억원\n디아(DIA) 화면 확인용 예시입니다.", System.currentTimeMillis());
        try (AlertStore store = new AlertStore(this)) { store.save(row); }
        startActivity(LockAlerts.intent(this, row.id, System.currentTimeMillis() + 60000));
    }
    private void largePopupTest() {
        AlertStore.Row row = new AlertStore.Row(UUID.randomUUID().toString(), "listing", "[테스트] 가상 예시 · 실제 상장 공지가 아닙니다.\nDIA/KRW | 바이낸스(USDT) · 게이트아이오(USDT) · 코인베이스(USD) | 시총 약 368억원\n디아(DIA) 원화 상장 표시 확인용입니다.\n시총과 거래소는 화면 확인용 예시이며 실제 자료가 아닙니다.", System.currentTimeMillis());
        try (AlertStore store = new AlertStore(this)) { store.save(row); }
        AlertNotifications.show(this, row, System.currentTimeMillis() + 600000);
        if (!AlertOverlayService.request(this, row.id, System.currentTimeMillis() + 600000)) detail(row);
    }
    private void pairDialog() {
        if (busy) return;
        EditText input = new EditText(this); input.setSingleLine(true); input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS); input.setHint("관리창의 일회용 연결 코드"); input.setTypeface(Typeface.MONOSPACE); input.setPadding(dp(20), dp(16), dp(20), dp(16)); input.setImportantForAutofill(View.IMPORTANT_FOR_AUTOFILL_NO);
        androidx.appcompat.app.AlertDialog dialog = new MaterialAlertDialogBuilder(this).setTitle("기기 연결").setView(input).setNegativeButton("취소", null).setPositiveButton("연결", null).create();
        dialog.setOnShowListener(ignored -> dialog.getButton(-1).setOnClickListener(view -> {
            String code = input.getText().toString().trim().toLowerCase(Locale.ROOT);
            if (!code.matches("[a-f0-9]{32}")) { input.setError("32자리 연결 코드를 확인해 주세요."); return; }
            input.setText(""); dialog.dismiss(); busy(true);
            network.execute(() -> {
                try {
                    JSONObject result = new AlertApi(this).request("pair", new JSONObject().put("code", code).put("name", Build.MANUFACTURER + " " + Build.MODEL), false);
                    prefs.pair(result);
                    boolean initialized = ((AlertApplication) getApplication()).initializeFirebase();
                    runOnUiThread(() -> { busy(false); if (initialized) { RegistrationWorker.enqueue(this); UpdateWorker.schedule(this); RecoveryWorker.schedule(this); RecoveryWorker.enqueue(this); feedback("기기가 연결됐습니다. 푸시 등록 중입니다.", false); notificationPermission(); } else feedback("Firebase 설정을 확인해 주세요.", true); render(); });
                } catch (Exception error) { runOnUiThread(() -> { busy(false); feedback(errorText(error.getMessage()), true); }); }
            });
        })); dialog.show();
    }
    private void refresh() {
        if (busy) return;
        if (prefs.token().isEmpty()) { selected = STATUS; render(); feedback("사이트 관리창에서 연결 코드를 발급해 주세요.", false); return; }
        busy(true); lastRefresh = System.currentTimeMillis(); RegistrationWorker.enqueue(this);
        network.execute(() -> {
            try {
                JSONObject status = new AlertApi(this).request("status", null, true), history = new AlertApi(this).request("history", null, true);
                JSONArray rows = history.getJSONArray("alerts");
                try (AlertStore store = new AlertStore(this)) { for (int i = 0; i < rows.length(); i++) { JSONObject row = rows.getJSONObject(i); store.save(new AlertStore.Row(row.getString("id"), row.getString("kind"), row.getString("text"), row.getLong("at"))); } }
                prefs.synced(); runOnUiThread(() -> { serverStatus = status; busy(false); feedback("", false); render(); });
            } catch (Exception error) { runOnUiThread(() -> { busy(false); feedback(errorText(error.getMessage()), true); }); }
        });
    }
    private void unlink() {
        new MaterialAlertDialogBuilder(this).setTitle("이 기기의 연결을 해제할까요?").setNegativeButton("취소", null).setPositiveButton("연결 해제", (dialog, which) -> {
            if (busy) return; busy(true);
            network.execute(() -> {
                try {
                    new AlertApi(this).request("unlink", new JSONObject(), true);
                    WorkManager.getInstance(this).cancelUniqueWork("native-push-registration");
                    UpdateWorker.cancel(this);
                    AppInstaller.cancel(this);
                    stopService(new Intent(this, AlertOverlayService.class));
                    if (prefs.firebase() != null) { FirebaseMessaging.getInstance().setAutoInitEnabled(false); FirebaseMessaging.getInstance().deleteToken(); }
                    prefs.clear(); RecoveryWorker.schedule(this); DisplayHealthWorker.schedule(this); serverStatus = null; manualUpdatePrompt = false; manualUpdateAfter = 0;
                    runOnUiThread(() -> { busy(false); feedback("기기 연결을 해제했습니다.", false); render(); });
                } catch (Exception error) { runOnUiThread(() -> { busy(false); feedback(errorText(error.getMessage()), true); }); }
            });
        }).show();
    }
    private void popupOptions() {
        PopupOptionsDialog.show(this, () -> {
            render();
            if (prefs.popupMode() == PopupSession.PIN && (!prefs.largePopupEnabled() || !Settings.canDrawOverlays(this)))
                new MaterialAlertDialogBuilder(this).setTitle("화면 위 표시 사용")
                    .setMessage("다른 화면에서도 알림창을 유지하려면 큰 팝업과 다른 앱 위에 표시 권한이 필요합니다. 허용 전에는 앱 복귀 시 알림창을 복원합니다.")
                    .setNegativeButton("나중에", null).setPositiveButton("표시 설정", (dialog, which) -> { prefs.largePopupEnabled(true); if (!Settings.canDrawOverlays(this)) overlayPermission(); else render(); }).show();
        });
    }
    private void parkAlert() {
        popupTimer.removeCallbacks(popupTimeout);
        if (alertDialog != null) {
            if (popupPreserve != null) popupPreserve[0] = true;
            AppCompatDialog previous = alertDialog; alertDialog = null; openedAlert = null; previous.dismiss();
        }
    }
    private void closeAlert() {
        if (openedAlert != null) prefs.forgetPopup(openedAlert);
        parkAlert();
        if (resumed && !isFinishing() && !isDestroyed()) maybePromptUpdate();
    }
    private void leaveAlert() {
        if (alertDialog == null || openedAlert == null) return;
        if (prefs.popupMode() == PopupSession.CLOSE) { closeAlert(); return; }
        if (prefs.popupMode() == PopupSession.PIN) AlertOverlayService.requestRetained(this, openedAlert);
        parkAlert();
    }
    private void restorePopup() {
        if (alertDialog != null || AlertOverlayService.isShowing()) return;
        String id = prefs.popupId(); if (id.isEmpty()) return;
        if (!PopupSession.held(prefs, id, System.currentTimeMillis())) { prefs.forgetPopup(id); return; }
        if (AlertOverlayService.holds(id) && prefs.largePopupEnabled() && Settings.canDrawOverlays(this)) {
            if (AlertOverlayService.permitted(this)) sendBroadcast(new Intent(PopupSession.ACTION).setPackage(getPackageName()));
            return;
        }
        try (AlertStore store = new AlertStore(this)) {
            AlertStore.Row row = store.find(id);
            if (row != null && prefs.enabled(AlertKinds.subscription(row.kind))) detail(row); else prefs.forgetPopup(id);
        }
    }
    private void detail(AlertStore.Row row) {
        parkAlert(); openedAlert = row.id;
        stopService(new Intent(this, AlertOverlayService.class));
        boolean[] preserve = {false}; popupPreserve = preserve;
        AppCompatDialog dialog = new AppCompatDialog(this, R.style.Theme_Blockscope_AlertDialog); dialog.supportRequestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        AlertDetailLayout body = new AlertDetailLayout(this, row, false, 0, 1, this::closeAlert, () -> {}, () -> {},
            () -> { startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://fnfnfn3232.github.io/coin/"))); leaveAlert(); }, this::leaveAlert);
        ViewCompat.setOnApplyWindowInsetsListener(body, (view, insets) -> { Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()); view.setPadding(bars.left, bars.top, bars.right, bars.bottom); return insets; });
        dialog.setContentView(body); dialog.setCanceledOnTouchOutside(false); dialog.show();
        if (dialog.getWindow() != null) { dialog.getWindow().setBackgroundDrawableResource(R.color.surface); dialog.getWindow().setLayout(-1, -1); }
        alertDialog = dialog;
        long until = PopupSession.remember(this, row.id, System.currentTimeMillis() + 180000, 180000);
        if (until > 0) popupTimer.postDelayed(popupTimeout, Math.max(0, until - System.currentTimeMillis()));
        dialog.setOnDismissListener(ignored -> { if (alertDialog == dialog) { popupTimer.removeCallbacks(popupTimeout); if (!preserve[0]) prefs.forgetPopup(row.id); alertDialog = null; openedAlert = null; if (!isFinishing() && !isDestroyed()) maybePromptUpdate(); } });
    }
    private void installUpdate() {
        if (installing) return;
        long installRevision = AppInstaller.cancellationRevision(this);
        if (AppInstaller.busy(this)) { awaitInstallConfirmation = true; continueInstallation(); feedback(AppInstaller.status(this), false); return; }
        AppUpdates.Release release = AppUpdates.ready(this);
        if (release == null) { checkUpdate(); return; }
        if (!getPackageManager().canRequestPackageInstalls()) {
            try { startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getPackageName()))); }
            catch (Exception error) { feedback("휴대폰의 앱 설치 권한을 확인해 주세요.", true); }
            return;
        }
        installing(true); feedback("설치 파일을 검증하고 있습니다.", false);
        files.execute(() -> {
            try {
                java.io.File file = AppUpdates.file(this, release);
                AppUpdates.verify(this, file, release, BuildConfig.VERSION_CODE);
                if (Build.VERSION.SDK_INT >= 34) {
                    AppInstaller.start(this, file, release, installRevision);
                    runOnUiThread(() -> { installing(false); awaitInstallConfirmation = true; renderUpdate(); continueInstallation(); });
                    return;
                }
                runOnUiThread(() -> {
                    installing(false);
                    if (!resumed || isFinishing() || isDestroyed() || installRevision != AppInstaller.cancellationRevision(this)) return;
                    try {
                        startActivity(AppInstaller.legacyIntent(this, file));
                    } catch (Exception error) { feedback("휴대폰의 업데이트 설치 화면을 열지 못했습니다.", true); }
                });
            } catch (Exception error) { runOnUiThread(() -> {
                installing(false);
                if ("native_update_verification_failed".equals(error.getMessage())) { prefs.clearReadyUpdate(release.sha256); feedback("설치 파일 검증에 실패했습니다. 업데이트를 다시 확인해 주세요.", true); }
                else feedback("설치를 시작하지 못했습니다. 설치 진행 상태를 확인하고 다시 시도해 주세요.", true);
                renderUpdate();
            }); }
        });
    }
    private void continueInstallation() {
        if (!awaitInstallConfirmation || !resumed || isFinishing() || isDestroyed()) return;
        android.app.PendingIntent confirmation = AppInstaller.confirmation(this);
        if (confirmation == null) { if (!AppInstaller.busy(this)) awaitInstallConfirmation = false; return; }
        awaitInstallConfirmation = false;
        try { confirmation.send(); }
        catch (android.app.PendingIntent.CanceledException error) { AppInstaller.cancel(this); feedback("설치 확인창이 만료됐습니다. 다시 설치해 주세요.", true); renderUpdate(); }
    }
    private void busy(boolean value) { if (isFinishing() || isDestroyed()) return; busy = value; progress.setVisibility(busy || installing ? View.VISIBLE : View.GONE); }
    private void installing(boolean value) { if (isFinishing() || isDestroyed()) return; installing = value; progress.setVisibility(busy || installing ? View.VISIBLE : View.GONE); }
    private void feedback(String message, boolean error) { if (isFinishing() || isDestroyed()) return; feedback.setText(message); feedback.setTextColor(color(error ? R.color.danger : R.color.muted)); feedback.setVisibility(message.isEmpty() ? View.GONE : View.VISIBLE); }
    private String errorText(String code) {
        if ("native_pair_expired".equals(code)) return "연결 코드가 만료됐거나 이미 사용됐습니다.";
        if ("native_not_configured".equals(code)) return "사이트 관리창에서 Firebase 연결이 필요합니다.";
        if ("native_unauthorized".equals(code)) return "기기 연결이 해제됐습니다. 다시 연결해 주세요.";
        if ("native_device_limit".equals(code)) return "연결 가능한 기기 수를 초과했습니다.";
        if ("native_google_auth_failed".equals(code)) return "서버의 Firebase 발송 권한을 확인해 주세요.";
        if ("native_token_expired".equals(code)) return "푸시 토큰 재등록이 필요합니다. 다시 확인해 주세요.";
        return "연결을 확인하지 못했습니다. 저장된 알림은 유지됩니다.";
    }
}
