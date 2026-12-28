package live.blockscope.alerts;

import android.content.Context;
import android.content.ContentValues;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.provider.MediaStore;
import android.provider.Settings;
import android.view.View;
import android.view.ViewGroup;
import android.widget.TextView;
import androidx.appcompat.app.AppCompatDelegate;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.matcher.ViewMatchers.withId;
import static androidx.test.espresso.matcher.ViewMatchers.withTagValue;
import static androidx.test.espresso.matcher.ViewMatchers.withText;
import static androidx.test.espresso.matcher.RootMatchers.isDialog;
import static org.hamcrest.Matchers.is;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class VisualStyleTest {
    private Context context() { return InstrumentationRegistry.getInstrumentation().getTargetContext(); }
    private String shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor descriptor = InstrumentationRegistry.getInstrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            return new String(input.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8).trim();
        }
    }
    private void mode(int value) { InstrumentationRegistry.getInstrumentation().runOnMainSync(() -> AppCompatDelegate.setDefaultNightMode(value)); }
    private void example() {
        try (AlertStore store = new AlertStore(context())) {
            store.save(new AlertStore.Row("dbcf86b6-8f7d-4a92-aa5e-a078d347cc8e", "listing", "[테스트] 업비트 원화상장\nGUN/KRW · 시총 123억원\n바이낸스 · 코인베이스", System.currentTimeMillis()));
        }
    }
    private void frame(ActivityScenario<MainActivity> activity) throws Exception {
        CountDownLatch frame = new CountDownLatch(1);
        activity.onActivity(screen -> {
            View decor = screen.getWindow().getDecorView();
            if (android.os.Build.VERSION.SDK_INT >= 29) decor.getViewTreeObserver().registerFrameCommitCallback(() -> decor.postOnAnimation(() -> decor.postOnAnimation(frame::countDown)));
            else decor.postOnAnimation(() -> decor.postOnAnimation(frame::countDown));
            decor.postInvalidateOnAnimation();
        });
        assertTrue("Wait for an actual rendered frame", frame.await(5, TimeUnit.SECONDS));
    }
    private void textFits(View view) {
        if (view.getVisibility() != View.VISIBLE || view.getWidth() == 0 || view.getHeight() == 0) return;
        if (view instanceof TextView) {
            TextView text = (TextView) view; android.text.Layout layout = text.getLayout();
            if (layout != null && text.getText().length() > 0) {
                assertTrue("Text height must fit: " + text.getText(), layout.getHeight() <= text.getHeight() - text.getCompoundPaddingTop() - text.getCompoundPaddingBottom() + 2);
                for (int i = 0; i < layout.getLineCount(); i++) assertEquals("Controls and labels must not truncate: " + text.getText(), 0, layout.getEllipsisCount(i));
            }
        }
        if (view instanceof ViewGroup) for (int i = 0; i < ((ViewGroup) view).getChildCount(); i++) textFits(((ViewGroup) view).getChildAt(i));
    }
    private void screenshot(ActivityScenario<MainActivity> activity, String name) throws Exception {
        frame(activity); activity.onActivity(screen -> textFits(screen.getWindow().getDecorView()));
        capture(name);
    }
    private void capture(String name) throws Exception {
        Bitmap image = InstrumentationRegistry.getInstrumentation().getUiAutomation().takeScreenshot(); assertNotNull(image);
        ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, name + ".png");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
        android.net.Uri uri = context().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(uri);
        try (java.io.OutputStream output = context().getContentResolver().openOutputStream(uri)) { assertTrue(image.compress(Bitmap.CompressFormat.PNG, 100, output)); }
        finally { image.recycle(); }
    }
    private void popupScreenshot(String suffix) throws Exception {
        onView(withTagValue(is("popup-policy"))).perform(scrollTo(), click());
        onView(withTagValue(is("popup-mode-2"))).perform(scrollTo(), click());
        onView(withTagValue(is("popup-mode-2"))).check((view, missing) -> { assertNull(missing); textFits(view.getRootView()); });
        capture("visual-popup-choices-" + suffix);
        onView(withTagValue(is("popup-auto-close"))).perform(scrollTo());
        capture("visual-popup-timer-" + suffix);
        onView(withId(android.R.id.button2)).perform(click());
        assertTrue("A screenshot draft must not change the saved auto-close policy", new AlertPrefs(context()).popupAutoClose());
    }
    @Test public void packagedLauncherMarkHasTransparentBackgroundAndBlueSquares() throws Exception {
        Drawable icon = context().getPackageManager().getApplicationIcon(context().getPackageName());
        Bitmap bitmap = Bitmap.createBitmap(216, 216, Bitmap.Config.ARGB_8888);
        icon.setBounds(0, 0, 216, 216); icon.draw(new Canvas(bitmap));
        assertEquals("The gap between the four squares must reveal the wallpaper, not a backplate", 0, Color.alpha(bitmap.getPixel(108, 108)));
        int blue = 0; for (int x = 0; x < 216; x++) for (int y = 0; y < 216; y++) {
            int pixel = bitmap.getPixel(x, y); if (Color.alpha(pixel) > 240 && Color.blue(pixel) > Color.red(pixel) + 70) blue++;
        }
        assertTrue("Keep a visible blue brand mark", blue > 1000); bitmap.recycle();
        assertEquals("블록스코프", context().getPackageManager().getApplicationLabel(context().getApplicationInfo()).toString());
    }
    @Test public void navigationIdsCannotCollideWithGeneratedFiltersAndRestoreOldTabs() {
        java.util.Set<Integer> navigation = java.util.Set.of(R.id.nav_alerts, R.id.nav_status, R.id.nav_settings);
        for (int id : navigation) assertTrue("Menu IDs must be in the resource-ID range", (id & 0xff000000) != 0);
        for (int i = 0; i < 200; i++) assertFalse(navigation.contains(View.generateViewId()));
        assertEquals(R.id.nav_alerts, MainActivity.restoredTab(101));
        assertEquals(R.id.nav_status, MainActivity.restoredTab(102));
        assertEquals(R.id.nav_settings, MainActivity.restoredTab(103));
        for (int id : navigation) assertEquals(id, MainActivity.restoredTab(id));
        assertEquals(R.id.nav_alerts, MainActivity.restoredTab(-1));
    }
    @Test public void dayAndNightViewsFitWithoutChangingNotificationPreferences() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.clear();
        try (AlertStore store = new AlertStore(context())) { store.clear(); }
        try {
            for (int theme : new int[]{AppCompatDelegate.MODE_NIGHT_NO, AppCompatDelegate.MODE_NIGHT_YES}) {
                mode(theme); String suffix = theme == AppCompatDelegate.MODE_NIGHT_YES ? "night" : "day";
                try (AlertStore store = new AlertStore(context())) { store.clear(); }
                try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
                    screenshot(activity, "visual-alerts-" + suffix);
                    example(); activity.recreate(); screenshot(activity, "visual-alerts-record-" + suffix);
                    onView(withId(R.id.nav_status)).perform(click()); screenshot(activity, "visual-status-" + suffix);
                    onView(withId(R.id.nav_settings)).perform(click()); screenshot(activity, "visual-settings-" + suffix);
                    popupScreenshot(suffix);
                    onView(withText("게이트아이오 BTC/USDT 열기")).perform(scrollTo()); screenshot(activity, "visual-exchange-links-" + suffix);
                    onView(withTagValue(is("update-check"))).perform(scrollTo()); screenshot(activity, "visual-updates-" + suffix);
                }
                assertFalse(prefs.lockPopupEnabled()); assertFalse(prefs.largePopupEnabled()); assertTrue(prefs.enabled("listings")); assertTrue(prefs.enabled("chains"));
            }
        } finally { mode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM); prefs.clear(); }
    }
    @Test public void narrowScreenAndLargerTextKeepControlsReadable() throws Exception {
        float fontScale = Settings.System.getFloat(context().getContentResolver(), Settings.System.FONT_SCALE, 1);
        String size = shell("wm size"), restore = "reset";
        java.util.regex.Matcher override = java.util.regex.Pattern.compile("Override size: (\\d+x\\d+)").matcher(size); if (override.find()) restore = override.group(1);
        new AlertPrefs(context()).clear();
        try (AlertStore store = new AlertStore(context())) { store.clear(); }
        try {
            shell("wm size 840x1800"); shell("settings put system font_scale 1.3"); mode(AppCompatDelegate.MODE_NIGHT_YES);
            try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
                activity.onActivity(screen -> {
                    assertTrue(screen.getResources().getConfiguration().screenWidthDp <= 340);
                    assertEquals(1.3f, screen.getResources().getConfiguration().fontScale, 0.03f);
                });
                screenshot(activity, "visual-narrow-alerts");
                example(); activity.recreate(); screenshot(activity, "visual-narrow-record");
                onView(withId(R.id.nav_settings)).perform(click()); screenshot(activity, "visual-narrow-settings");
                popupScreenshot("narrow");
                onView(withText("게이트아이오 BTC/USDT 열기")).perform(scrollTo()); screenshot(activity, "visual-narrow-exchange-links");
                onView(withTagValue(is("update-check"))).perform(scrollTo()); screenshot(activity, "visual-narrow-updates");
            }
        } finally { shell("settings put system font_scale " + fontScale); shell("wm size " + restore); mode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM); new AlertPrefs(context()).clear(); }
    }

    @Test public void walletNoticeUsesDistinctReadableDetailInBothThemes() throws Exception {
        Context context = context(); AlertPrefs prefs = new AlertPrefs(context); prefs.clear();
        String id = "b02c7b89-c292-432c-90d3-588bb1db1628";
        try {
            for (int theme : new int[]{AppCompatDelegate.MODE_NIGHT_NO, AppCompatDelegate.MODE_NIGHT_YES}) {
                mode(theme);
                try (AlertStore store = new AlertStore(context)) {
                    store.save(new AlertStore.Row(id, "wallet", "[테스트] 업비트 즉시 입출금 중단 공지\n알파(AAA) · 업비트 내부시총 약 5.7억원 · 수정됨\n화면 확인용 가상 예시 · 실제 공지 아님", System.currentTimeMillis()));
                }
                android.content.Intent intent = new android.content.Intent(context, MainActivity.class).putExtra("alertId", id);
                try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(intent)) {
                    onView(withTagValue(is("alert-kind-title"))).inRoot(isDialog()).check(androidx.test.espresso.assertion.ViewAssertions.matches(androidx.test.espresso.matcher.ViewMatchers.withText(org.hamcrest.Matchers.containsString("입출금 중단"))));
                    onView(withTagValue(is("alert-full-text"))).inRoot(isDialog()).check((view, missing) -> { assertNull(missing); textFits(view.getRootView()); });
                    capture("visual-wallet-detail-" + (theme == AppCompatDelegate.MODE_NIGHT_YES ? "night" : "day"));
                }
            }
        } finally { mode(AppCompatDelegate.MODE_NIGHT_FOLLOW_SYSTEM); prefs.clear(); }
    }
}
