package dev.wealthwallet.app;

import android.os.Bundle;
import android.view.View;
import androidx.activity.OnBackPressedCallback;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(Bundle state) {
        registerPlugin(WalletPlugin.class);
        super.onCreate(state);
        if (getBridge() == null) return;
        WindowCompat.enableEdgeToEdge(getWindow());
        var web = getBridge().getWebView();
        // Resize the entire browser viewport, including fixed and teleported elements.
        var container = (View) web.getParent();
        applyBarTheme(true, 0xff100f0e);
        ViewCompat.setOnApplyWindowInsetsListener(container, (view, insets) -> {
            var safe = insets.getInsets(WindowInsetsCompat.Type.systemBars() |
                WindowInsetsCompat.Type.displayCutout() | WindowInsetsCompat.Type.ime());
            view.setPadding(safe.left, safe.top, safe.right, safe.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        ViewCompat.requestApplyInsets(container);
        getOnBackPressedDispatcher().addCallback(this, new OnBackPressedCallback(true) {
            @Override public void handleOnBackPressed() {
                web.evaluateJavascript("!!window.walletBack?.()", handled -> {
                    if ("true".equals(handled)) return;
                    if (web.canGoBack()) web.goBack();
                    else moveTaskToBack(true);
                });
            }
        });
    }

    void applyBarTheme(boolean dark, int background) {
        var container = (View) getBridge().getWebView().getParent();
        container.setBackgroundColor(background);
        var controller = WindowCompat.getInsetsController(getWindow(), container);
        controller.setAppearanceLightStatusBars(!dark);
        controller.setAppearanceLightNavigationBars(!dark);
    }
}
