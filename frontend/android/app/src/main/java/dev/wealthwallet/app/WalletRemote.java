package dev.wealthwallet.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.PluginCall;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.concurrent.TimeUnit;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.*;

final class WalletRemote {
    private static final String ALIAS = "wealth.session";
    private final SharedPreferences prefs;
    private final OkHttpClient client = new OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(10, TimeUnit.SECONDS).callTimeout(30, TimeUnit.SECONDS).build();

    WalletRemote(Context context) {
        prefs = context.getSharedPreferences("sessions", Context.MODE_PRIVATE);
    }

    private SecretKey key() throws Exception {
        var store = KeyStore.getInstance("AndroidKeyStore");
        store.load(null);
        if (store.containsAlias(ALIAS)) return (SecretKey)store.getKey(ALIAS,null);
        var generator = KeyGenerator.getInstance("AES","AndroidKeyStore");
        generator.init(new KeyGenParameterSpec.Builder(ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).build());
        return generator.generateKey();
    }

    private String protect(String origin, String value, boolean encrypt) throws Exception {
        Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
        byte[] aad = origin.getBytes(StandardCharsets.UTF_8);
        if (encrypt) {
            cipher.init(Cipher.ENCRYPT_MODE,key());
            cipher.updateAAD(aad);
            byte[] bytes = cipher.doFinal(value.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(cipher.getIV(),2)+":"+Base64.encodeToString(bytes,2);
        }
        var parts = value.split(":");
        cipher.init(Cipher.DECRYPT_MODE,key(),new GCMParameterSpec(128,Base64.decode(parts[0],2)));
        cipher.updateAAD(aad);
        return new String(cipher.doFinal(Base64.decode(parts[1],2)),StandardCharsets.UTF_8);
    }

    JSObject execute(PluginCall call) throws Exception {
        String origin = call.getString("server");
        String path = call.getString("path");
        HttpUrl base = HttpUrl.get(origin);
        if (!base.isHttps() || !base.username().isEmpty() || !base.password().isEmpty() ||
            !base.encodedPath().equals("/") || base.query()!=null || base.fragment()!=null ||
            !path.startsWith("/") || path.contains("..")) throw new IllegalArgumentException();
        HttpUrl url = HttpUrl.get(origin+"/api"+path);
        if (!url.host().equals(base.host()) || url.port()!=base.port() || !url.encodedPath().startsWith("/api/"))
            throw new IllegalArgumentException();
        boolean probe = call.getBoolean("probe",false);
        String method = call.getString("method");
        var req = new Request.Builder().url(url).header("X-Wealth-Request","1");
        String prior = prefs.getString(origin,null);
        if (!probe && prior!=null && !path.equals("/auth/login"))
            req.header("Cookie","wealth_session="+protect(origin,prior,false));
        RequestBody body = null;
        if (!method.equals("GET") && !method.equals("DELETE")) {
            byte[] bytes = Base64.decode(call.getString("content",""),2);
            body = RequestBody.create(MediaType.get(call.getString("type")),bytes);
        }
        try (Response response = client.newCall(req.method(method,body).build()).execute()) {
            if (!probe) {
                var editor = prefs.edit();
                if (response.code()==401 || path.equals("/auth/logout")) editor.remove(origin);
                for (Cookie cookie: Cookie.parseAll(url,response.headers())) {
                    if (!cookie.name().equals("wealth_session")) continue;
                    if (cookie.expiresAt()<=System.currentTimeMillis()) editor.remove(origin);
                    else editor.putString(origin,protect(origin,cookie.value(),true));
                }
                if (!editor.commit()) throw new java.io.IOException();
            }
            return new JSObject().put("status",response.code())
                .put("body",Base64.encodeToString(response.body().bytes(),2));
        }
    }
}
