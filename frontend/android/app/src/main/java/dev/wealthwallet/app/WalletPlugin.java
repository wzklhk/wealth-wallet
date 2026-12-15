package dev.wealthwallet.app;

import android.app.Activity;
import android.content.Intent;
import android.util.Base64;
import android.provider.OpenableColumns;
import androidx.activity.result.ActivityResult;
import androidx.core.content.FileProvider;
import com.getcapacitor.*;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.*;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

@CapacitorPlugin(name="Wallet")
public class WalletPlugin extends Plugin {
    private WalletDb db;
    private WalletRemote remote;
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private static final String XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

    @Override public void load() {
        db = new WalletDb(getContext());
        remote = new WalletRemote(getContext());
    }

    @Override protected void handleOnDestroy() {
        io.execute(db::close);
        io.shutdown();
    }

    @PluginMethod public void setBarTheme(PluginCall call) {
        String background = call.getString("background", "");
        if (!background.matches("#[0-9a-fA-F]{6}")) {
            call.reject("Invalid theme color");
            return;
        }
        var activity = (MainActivity) getActivity();
        activity.runOnUiThread(() -> {
            activity.applyBarTheme(call.getBoolean("dark", true), android.graphics.Color.parseColor(background));
            call.resolve();
        });
    }

    @PluginMethod public void read(PluginCall call) {
        io.execute(() -> {
            try { call.resolve(db.read()); }
            catch (Exception e) { call.reject("SQLite read failed"); }
        });
    }

    @PluginMethod public void write(PluginCall call) {
        io.execute(() -> {
            try {
                db.write(call.getInt("revision"),call.getObject("data"));
                call.resolve();
            } catch (Exception e) { call.reject("SQLite write failed. Reload and retry."); }
        });
    }

    @PluginMethod public void http(PluginCall call) {
        io.execute(() -> {
            try { call.resolve(remote.execute(call)); }
            catch (javax.net.ssl.SSLException e) { call.reject("TLS certificate or handshake error"); }
            catch (InterruptedIOException e) { call.reject("Request timed out"); }
            catch (IOException e) { call.reject("Network or server unavailable"); }
            catch (Exception e) { call.reject("Invalid server or session. Sign in again."); }
        });
    }

    @PluginMethod public void pick(PluginCall call) {
        var intent = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
            .setType("*/*").putExtra(Intent.EXTRA_MIME_TYPES,new String[]{XLSX,"text/csv"});
        startActivityForResult(call,intent,"selected");
    }

    @ActivityCallback private void selected(PluginCall call, ActivityResult result) {
        if (call==null) return;
        if (result.getResultCode()!=Activity.RESULT_OK || result.getData()==null) {
            call.reject("Cancelled");
            return;
        }
        var uri = result.getData().getData();
        var resolver = getContext().getContentResolver();
        io.execute(() -> {
            try {
                if (!"content".equals(uri.getScheme())) throw new IOException();
                if (call.getMethodName().equals("pick")) {
                    try (var stream = resolver.openInputStream(uri)) {
                        var bytes = new ByteArrayOutputStream();
                        byte[] block = new byte[8192];
                        int n;
                        while ((n=stream.read(block))!=-1) {
                            if (bytes.size()+n>5000000) { call.reject("Upload exceeds 5 MB"); return; }
                            bytes.write(block,0,n);
                        }
                        String name = "text/csv".equals(resolver.getType(uri)) ? "wallet.csv" : "wallet.xlsx";
                        try (var cursor = resolver.query(uri, new String[]{OpenableColumns.DISPLAY_NAME},null,null,null)) {
                            if (cursor != null && cursor.moveToFirst() && !cursor.isNull(0))
                                name = new File(cursor.getString(0)).getName();
                        }
                        call.resolve(new JSObject().put("name",name)
                            .put("bytes",Base64.encodeToString(bytes.toByteArray(),2)));
                    }
                } else {
                    try (var out = resolver.openOutputStream(uri,"wt")) {
                        out.write(Base64.decode(call.getString("bytes"),2));
                    }
                    call.resolve();
                }
            } catch (Exception e) { call.reject("File operation failed"); }
        });
    }

    @PluginMethod public void save(PluginCall call) {
        String name = new File(call.getString("name")).getName();
        String mime = name.endsWith(".xlsx") ? XLSX : "application/octet-stream";
        if (!call.getBoolean("share",false)) {
            var intent = new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType(mime).putExtra(Intent.EXTRA_TITLE,name);
            startActivityForResult(call,intent,"selected");
            return;
        }
        io.execute(() -> {
            try {
                var dir = new File(getContext().getCacheDir(),"exports");
                dir.mkdirs();
                var file = new File(dir,name);
                try (var stream = new FileOutputStream(file)) {
                    stream.write(Base64.decode(call.getString("bytes"),2));
                }
                var uri = FileProvider.getUriForFile(getContext(),getContext().getPackageName()+".fileprovider",file);
                var intent = new Intent(Intent.ACTION_SEND).setType(mime).putExtra(Intent.EXTRA_STREAM,uri)
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                getActivity().startActivity(Intent.createChooser(intent,null));
                call.resolve();
            } catch (Exception e) { call.reject("Share failed"); }
        });
    }
}
