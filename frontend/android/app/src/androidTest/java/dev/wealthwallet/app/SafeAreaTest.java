package dev.wealthwallet.app;

import static dev.wealthwallet.app.LocalStartupTest.waitFor;
import static org.junit.Assert.*;
import android.content.Intent;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;

// Run on a dedicated emulator, once per system navigation / cutout / rotation setting.
public class SafeAreaTest {
    private final android.app.Instrumentation runner = InstrumentationRegistry.getInstrumentation();

    private void checkWindow(MainActivity activity, boolean keyboard, boolean dark) throws Exception {
        String[] detail = {""};
        for (int i = 0; i < 100; i++) {
            runner.runOnMainSync(() -> {
                var window = activity.getWindow();
                var root = window.getDecorView();
                var web = activity.getBridge().getWebView();
                var insets = root.getRootWindowInsets();
                var safe = insets.getInsets(WindowInsets.Type.systemBars() |
                    WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                int[] xy = new int[2];
                web.getLocationInWindow(xy);
                int mask = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS |
                    WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                int icons = window.getInsetsController().getSystemBarsAppearance() & mask;
                boolean ime = insets.isVisible(WindowInsets.Type.ime());
                var actual = android.graphics.Insets.of(xy[0], xy[1],
                    root.getWidth() - xy[0] - web.getWidth(), root.getHeight() - xy[1] - web.getHeight());
                detail[0] = actual.equals(safe) && keyboard == ime && icons == (dark ? 0 : mask)
                    ? "" : "expected " + safe + " actual " + actual + " ime=" + ime + " icons=" + icons;
            });
            if (detail[0].isEmpty()) return;
            Thread.sleep(100);
        }
        fail(detail[0]);
    }

    @Test public void viewportControlsAndKeyboard() throws Exception {
        var intent = new Intent(runner.getTargetContext(), MainActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        var activity = (MainActivity) runner.startActivitySync(intent);
        try {
            waitFor(activity, "document.querySelector('.topbar') && document.documentElement.classList.contains('native-insets')");
            waitFor(activity, """
                (() => {
                  const controls = [...document.querySelectorAll('.topbar button,.topbar a,.breadcrumbs strong')]
                    .filter(el => el.getClientRects().length)
                  const required = ['.breadcrumbs strong', '.topbar a.muted', '.top-actions .el-dropdown button']
                  if (innerWidth <= 760) required.push('.mobile-menu')
                  return required.every(selector => controls.includes(document.querySelector(selector))) &&
                    controls.filter(el => el.matches('.top-actions > button')).length >= 2 &&
                    controls.every(el => {
                    const r = el.getBoundingClientRect()
                    return !el.disabled && r.width > 0 && r.height > 0 && r.left >= 0 && r.top >= 0 &&
                      r.right <= innerWidth && r.bottom <= innerHeight &&
                      el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))
                  })
                })()
                """);
            for (boolean dark : new boolean[]{false, true}) {
                waitFor(activity, "(() => { if(document.documentElement.classList.contains('dark') !== " + dark +
                    ") document.querySelector('.top-actions > button:last-of-type').click(); return true })()");
                checkWindow(activity, false, dark);
            }
            // A bottom-of-document input exercises real Chromium focus and the system IME.
            waitFor(activity, """
                (() => {
                  const input = document.body.appendChild(document.createElement('input'))
                  input.id = 'keyboard-probe'
                  input.style.display = 'block'
                  input.focus()
                  input.scrollIntoView()
                  return true
                })()
                """);
            runner.runOnMainSync(() -> activity.getWindow().getInsetsController().show(WindowInsets.Type.ime()));
            checkWindow(activity, true, true);
            waitFor(activity, """
                (() => {
                  const input = document.activeElement
                  const r = input.getBoundingClientRect()
                  return input.id === 'keyboard-probe' && r.top >= 0 && r.bottom <= innerHeight + 1 &&
                    document.elementFromPoint(r.x+r.width/2,r.y+r.height/2) === input
                })()
                """);
            runner.runOnMainSync(() -> activity.getWindow().getInsetsController().hide(WindowInsets.Type.ime()));
            checkWindow(activity, false, true);
        } finally {
            runner.runOnMainSync(activity::finish);
        }
    }
}
