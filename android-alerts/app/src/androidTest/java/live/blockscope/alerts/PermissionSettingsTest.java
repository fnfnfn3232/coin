package live.blockscope.alerts;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.ContentValues;
import android.content.Intent;
import android.graphics.Bitmap;
import android.provider.MediaStore;
import android.provider.Settings;
import android.widget.Button;
import androidx.test.core.app.ActivityScenario;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.Test;
import org.junit.runner.RunWith;
import static androidx.test.espresso.Espresso.onView;
import static androidx.test.espresso.action.ViewActions.click;
import static androidx.test.espresso.action.ViewActions.scrollTo;
import static androidx.test.espresso.assertion.ViewAssertions.matches;
import static androidx.test.espresso.matcher.ViewMatchers.*;
import static org.hamcrest.Matchers.allOf;
import static org.junit.Assert.*;

@RunWith(AndroidJUnit4.class)
public class PermissionSettingsTest {
    private static final String FULL_SCREEN = "전체화면 알림 권한 (잠금·화면 꺼짐)";
    private static final String OVERLAY = "다른 앱 위에 표시 권한";
    private Instrumentation instrumentation() { return InstrumentationRegistry.getInstrumentation(); }
    private Context context() { return instrumentation().getTargetContext(); }
    private void shell(String command) throws Exception {
        try (android.os.ParcelFileDescriptor descriptor = instrumentation().getUiAutomation().executeShellCommand(command);
             java.io.InputStream input = new android.os.ParcelFileDescriptor.AutoCloseInputStream(descriptor)) {
            while (input.read(new byte[1024]) != -1) { }
        }
    }
    private void button(String name) { onView(allOf(withText(name), isAssignableFrom(Button.class))).perform(scrollTo(), click()); }
    private void settings(ActivityScenario<MainActivity> activity) throws Exception {
        java.util.concurrent.CountDownLatch frame = new java.util.concurrent.CountDownLatch(1);
        activity.onActivity(screen -> {
            android.view.View decor = screen.getWindow().getDecorView();
            if (android.os.Build.VERSION.SDK_INT >= 29) decor.getViewTreeObserver().registerFrameCommitCallback(() -> decor.postOnAnimation(frame::countDown));
            else decor.postOnAnimation(frame::countDown);
            decor.postInvalidateOnAnimation();
        });
        assertTrue("Settings taps must follow the first committed activity frame", frame.await(5, java.util.concurrent.TimeUnit.SECONDS));
        onView(withId(R.id.nav_settings)).perform(click());
        onView(withText("알림 설정")).check(matches(isDisplayed()));
    }
    private void destination(Intent intent, String action) {
        assertEquals(action, intent.getAction());
        assertEquals("package:" + context().getPackageName(), intent.getDataString());
    }
    private void screenshot(String name) throws Exception {
        instrumentation().waitForIdleSync();
        Bitmap bitmap = instrumentation().getUiAutomation().takeScreenshot(); assertNotNull(bitmap);
        ContentValues values = new ContentValues(); values.put(MediaStore.Images.Media.DISPLAY_NAME, name + ".png");
        values.put(MediaStore.Images.Media.MIME_TYPE, "image/png"); values.put(MediaStore.Images.Media.RELATIVE_PATH, "Pictures/BlockscopeTests");
        android.net.Uri uri = context().getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values); assertNotNull(uri);
        try (java.io.OutputStream stream = context().getContentResolver().openOutputStream(uri)) { assertTrue(bitmap.compress(Bitmap.CompressFormat.PNG, 100, stream)); }
        finally { bitmap.recycle(); }
    }
    @Test public void permissionButtonsRemainSeparateBeforeAndAfterGrantAndRecreation() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.clear();
        List<Intent> launched = new ArrayList<>();
        Instrumentation.ActivityMonitor monitor = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                launched.add(new Intent(intent)); return new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null);
            }
        };
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            instrumentation().addMonitor(monitor);
            for (String grant : new String[]{"deny", "allow"}) {
                shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT " + grant);
                assertEquals("The diagnostic must reflect the independent full-screen system grant", grant.equals("allow"), LockAlerts.systemAllowed(context()));
                activity.recreate(); settings(activity);
                int before = launched.size(); button(FULL_SCREEN);
                assertEquals(before + 1, launched.size());
                destination(launched.get(before), Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
                screenshot("permission-full-screen-" + grant);
                button(OVERLAY); assertEquals(before + 2, launched.size());
                destination(launched.get(before + 1), Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
                screenshot("permission-overlay-" + grant);
                assertFalse("Opening system settings must not silently opt into lock-screen disclosure", prefs.lockPopupEnabled());
                assertFalse("Opening settings must not enable overlays", prefs.largePopupEnabled());
                assertTrue(prefs.token().isEmpty());
            }
        } finally {
            instrumentation().removeMonitor(monitor); prefs.clear();
            shell("appops set " + context().getPackageName() + " USE_FULL_SCREEN_INTENT allow");
        }
    }
    @Test public void unavailableFullScreenSettingsNeverRedirectToOverlayPermission() throws Exception {
        AlertPrefs prefs = new AlertPrefs(context()); prefs.clear();
        AtomicBoolean rejected = new AtomicBoolean(); List<Intent> launched = new ArrayList<>();
        Instrumentation.ActivityMonitor monitor = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                launched.add(new Intent(intent));
                if (Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT.equals(intent.getAction())) {
                    rejected.set(true); throw new ActivityNotFoundException("Synthetic unavailable full-screen settings");
                }
                return new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null);
            }
        };
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            instrumentation().addMonitor(monitor); settings(activity); button(FULL_SCREEN);
            assertTrue(rejected.get());
            onView(withText("전체화면 알림 설정")).check(matches(isDisplayed()));
            screenshot("permission-full-screen-fallback");
            onView(withText("앱 설정 열기")).perform(click()); assertEquals(2, launched.size());
            destination(launched.get(0), Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
            destination(launched.get(1), Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            assertFalse(prefs.lockPopupEnabled()); assertFalse(prefs.largePopupEnabled());
        } finally { instrumentation().removeMonitor(monitor); prefs.clear(); }
    }
    @Test public void unavailableOverlaySettingsKeepTheirOwnFallback() throws Exception {
        new AlertPrefs(context()).clear(); List<Intent> launched = new ArrayList<>();
        Instrumentation.ActivityMonitor monitor = new Instrumentation.ActivityMonitor() {
            @Override public Instrumentation.ActivityResult onStartActivity(Intent intent) {
                launched.add(new Intent(intent));
                if (Settings.ACTION_MANAGE_OVERLAY_PERMISSION.equals(intent.getAction()))
                    throw new ActivityNotFoundException("Synthetic unavailable overlay settings");
                return new Instrumentation.ActivityResult(Activity.RESULT_CANCELED, null);
            }
        };
        try (ActivityScenario<MainActivity> activity = ActivityScenario.launch(MainActivity.class)) {
            instrumentation().addMonitor(monitor); settings(activity); button(OVERLAY);
            onView(withText("다른 앱 위에 표시 설정")).check(matches(isDisplayed()));
            onView(withText("앱 설정 열기")).perform(click()); assertEquals(2, launched.size());
            destination(launched.get(0), Settings.ACTION_MANAGE_OVERLAY_PERMISSION);
            destination(launched.get(1), Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
        } finally { instrumentation().removeMonitor(monitor); new AlertPrefs(context()).clear(); }
    }
}
