package dev.wealthwallet.app;

import static org.junit.Assert.*;
import android.content.Intent;
import androidx.test.platform.app.InstrumentationRegistry;
import org.junit.Test;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

public class LocalStartupTest {
    static void waitFor(MainActivity activity, String expression) throws Exception {
        for (int attempt = 0; attempt < 60; attempt++) {
            var state = new CompletableFuture<String>();
            activity.runOnUiThread(() -> activity.getBridge().getWebView().evaluateJavascript(
                "!!(" + expression + ")", state::complete));
            if ("true".equals(state.get(10,TimeUnit.SECONDS))) return;
            Thread.sleep(500);
        }
        fail(expression);
    }

    // Use a fresh local-mode test emulator. Do not clear or modify an existing wallet.
    @Test public void rendersWithNativeBridgeAfterActivityRestart() throws Exception {
        var instrumentation = InstrumentationRegistry.getInstrumentation();
        var context = instrumentation.getTargetContext();
        for (int i = 0; i < 2; i++) {
            Intent intent = new Intent(context, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            var activity = (MainActivity)instrumentation.startActivitySync(intent);
            try {
                waitFor(activity, "document.querySelector('.app-shell') && document.body.innerText.includes('SQLite')");
                if ("yes".equals(InstrumentationRegistry.getArguments().getString("emptyTestWallet"))) {
                    waitFor(activity, "location.hash='#/analytics'");
                    waitFor(activity, "document.querySelector('.template-actions button[title]:enabled')");
                    if (i == 0) {
                        waitFor(activity,"(document.querySelector('.workspace-actions .primary').click(),true)");
                        waitFor(activity,"document.querySelector('.styles summary')");
                        waitFor(activity,"(document.querySelector('.styles summary').click(),true)");
                        waitFor(activity,"document.querySelector('.styles .el-collapse-item__header')");
                        waitFor(activity,"(document.querySelector('.styles .el-collapse-item__header').click(),true)");
                        waitFor(activity,"document.querySelector('.fields .check-label input')");
                        waitFor(activity,"(()=>{const el=document.querySelector('.analytics-editor');"
                            + "const body=el.querySelector('.el-dialog__body');body.scrollTop=body.scrollHeight;"
                            + "return el.scrollWidth<=el.clientWidth && el.querySelector('.primary').getBoundingClientRect().bottom"
                            + "<=innerHeight && (body.scrollHeight<=body.clientHeight || body.scrollTop>0)})()");
                        waitFor(activity,"(document.querySelector('.fields .check-label input').click(),true)");
                        waitFor(activity,"(document.querySelector('.analytics-editor .primary').click(),true)");
                        waitFor(activity,"document.querySelector('.analytics-chart') && !document.querySelector('.analytics-editor')");
                        waitFor(activity,"(document.querySelector('.template-actions button[title]').click(),true)");
                        waitFor(activity,"document.querySelector('.el-dialog input[maxlength]')");
                        waitFor(activity,"(()=>{const input=document.querySelector('.el-dialog input[maxlength]');"
                            + "input.value='WalletTest';input.dispatchEvent(new Event('input'));return true})()");
                        waitFor(activity,"document.querySelector('.el-dialog button.primary:enabled')");
                        waitFor(activity,"(document.querySelector('.el-dialog button.primary').click(),true)");
                    }
                    waitFor(activity,"document.querySelector('.template-item')?.textContent.includes('WalletTest')");
                    if (i == 1) {
                        waitFor(activity,"(document.querySelector('.template-item').click(),true)");
                        waitFor(activity,"document.querySelector('.analytics-heading h1')?.textContent==='WalletTest'");
                        waitFor(activity,"document.querySelector('.analytics-chart .chart-actions button')");
                        waitFor(activity,"(document.querySelector('.analytics-chart .chart-actions button').click(),true)");
                        waitFor(activity,"document.querySelector('.styles summary')");
                        waitFor(activity,"(document.querySelector('.styles summary').click(),true)");
                        waitFor(activity,"document.querySelector('.styles .el-collapse-item__header')");
                        waitFor(activity,"(document.querySelector('.styles .el-collapse-item__header').click(),true)");
                        waitFor(activity,"document.querySelector('.fields .check-label input')?.checked");
                    }
                }
            } finally {
                instrumentation.runOnMainSync(activity::finish);
                instrumentation.waitForIdleSync();
            }
        }
    }
}
