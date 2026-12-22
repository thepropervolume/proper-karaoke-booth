package com.thepropervolume.karaoke;

import android.content.Intent;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.spotify.sdk.android.auth.AuthorizationClient;
import com.spotify.sdk.android.auth.AuthorizationRequest;
import com.spotify.sdk.android.auth.AuthorizationResponse;
import com.spotify.sdk.android.auth.PKCEInformation;
import com.spotify.sdk.android.auth.PKCEInformationFactory;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.json.JSONObject;

/** User-initiated PKCE authorization. The fixed account-bound relay alone reads Spotify artists. */
@CapacitorPlugin(name = "TPVSpotifyArtists")
public final class TPVSpotifyArtistsPlugin extends Plugin {
    private static final String CLIENT_ID = "44e607a0e50c43ee88c0a0d53117ecc9";
    private static final String REDIRECT = "https://queue.thepropervolume.com/native/spotify/callback";
    private static final String SCOPE = "user-top-read";
    private static final String TOKEN_URL = "https://accounts.spotify.com/api/token";
    private static final String RELAY_URL = "https://queue.thepropervolume.com/v1/mobile/account/spotify/v2/native-result";
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final ExecutorService worker = Executors.newSingleThreadExecutor();
    private Operation active;
    // Capacitor uses a single activity-result launcher. Do not replace a canceled
    // activity while its result may still arrive and be assigned to a newer call.
    private boolean awaitingActivity;

    private static final class Operation {
        final PluginCall call;
        final String id;
        final String state;
        String accountToken;
        PKCEInformation pkce;
        Runnable deadline;
        Future<?> work;

        Operation(PluginCall call, String id, String state, PKCEInformation pkce, String accountToken) {
            this.call = call;
            this.id = id;
            this.state = state;
            this.pkce = pkce;
            this.accountToken = accountToken;
        }
    }

    private boolean supported() {
        if (awaitingActivity || active != null) return false;
        if (Build.VERSION.SDK_INT < 31) return true;
        try {
            DomainVerificationManager manager = getContext().getSystemService(DomainVerificationManager.class);
            if (manager == null) return false;
            DomainVerificationUserState state = manager.getDomainVerificationUserState(getContext().getPackageName());
            if (state == null || !state.isLinkHandlingAllowed()) return false;
            Integer host = state.getHostToStateMap().get("queue.thepropervolume.com");
            return host != null && (host == DomainVerificationUserState.DOMAIN_STATE_VERIFIED ||
                host == DomainVerificationUserState.DOMAIN_STATE_SELECTED);
        } catch (Exception ignored) { return false; }
    }

    @PluginMethod public void status(PluginCall call) {
        handler.post(() -> {
            JSObject response = new JSObject();
            response.put("supported", supported());
            call.resolve(response);
        });
    }

    @PluginMethod public void authorize(PluginCall call) {
        handler.post(() -> {
            String id = call.getString("operationId");
            String accountToken = call.getString("accountToken");
            try {
                if (!supported() || id == null || !id.matches("[A-Za-z0-9_-]{43}") ||
                    accountToken == null || !accountToken.matches("[A-Za-z0-9_-]{43}")) {
                    call.resolve(failed("spotify-unavailable"));
                    return;
                }
                PKCEInformation pkce = PKCEInformationFactory.create();
                byte[] stateBytes = new byte[32];
                new SecureRandom().nextBytes(stateBytes);
                String state = Base64.encodeToString(stateBytes, Base64.URL_SAFE | Base64.NO_WRAP | Base64.NO_PADDING);
                Operation operation = new Operation(call, id, state, pkce, accountToken);
                active = operation;
                operation.deadline = () -> finish(operation, failed("expired"));
                handler.postDelayed(operation.deadline, 600_000);
                AuthorizationRequest request = new AuthorizationRequest.Builder(CLIENT_ID, AuthorizationResponse.Type.CODE, REDIRECT)
                    .setScopes(new String[] { SCOPE }).setState(state).setPkceInformation(pkce).build();
                Intent intent = AuthorizationClient.createLoginActivityIntent(getActivity(), request);
                awaitingActivity = true;
                startActivityForResult(call, intent, "onAuthorization");
            } catch (Exception ignored) {
                awaitingActivity = false;
                if (active != null && active.call == call) finish(active, failed("spotify-unavailable"));
                else call.resolve(failed("spotify-unavailable"));
            }
        });
    }

    @ActivityCallback private void onAuthorization(PluginCall call, ActivityResult result) {
        awaitingActivity = false;
        Operation operation = active;
        if (operation == null || operation.call != call) return;
        AuthorizationResponse response = AuthorizationClient.getResponse(result.getResultCode(), result.getData());
        AuthorizationResponse.Type type = response.getType();
        if (type == AuthorizationResponse.Type.CANCELLED || type == AuthorizationResponse.Type.EMPTY) {
            finish(operation, failed("denied"));
            return;
        }
        if (!operation.state.equals(response.getState())) {
            finish(operation, failed("spotify-unavailable"));
            return;
        }
        if (type == AuthorizationResponse.Type.ERROR && "access_denied".equals(response.getError())) {
            finish(operation, failed("denied"));
            return;
        }
        String code = response.getCode();
        if (type != AuthorizationResponse.Type.CODE || code == null || code.isEmpty() || code.length() > 1500) {
            finish(operation, failed("spotify-unavailable"));
            return;
        }
        String verifier = operation.pkce.getVerifier();
        operation.pkce = null;
        String accountToken = operation.accountToken;
        operation.accountToken = null;
        operation.work = worker.submit(() -> {
            JSObject list;
            try { list = submitGrant(code, verifier, operation.id, accountToken); }
            catch (Exception ignored) { list = failed("spotify-unavailable"); }
            JSObject finalList = list;
            handler.post(() -> finish(operation, finalList));
        });
    }

    @PluginMethod public void cancel(PluginCall call) {
        handler.post(() -> {
            Operation operation = active;
            if (operation != null && operation.id.equals(call.getString("operationId"))) finish(operation, failed("denied"));
            call.resolve();
        });
    }

    private void finish(Operation operation, JSObject result) {
        if (active != operation) return;
        active = null;
        operation.pkce = null;
        operation.accountToken = null;
        handler.removeCallbacks(operation.deadline);
        if (operation.work != null) operation.work.cancel(true);
        operation.call.resolve(result);
    }

    @Override protected void handleOnDestroy() {
        handler.post(() -> {
            if (active != null) finish(active, failed("denied"));
            worker.shutdownNow();
        });
        super.handleOnDestroy();
    }

    private static JSObject failed(String reason) {
        JSObject response = new JSObject();
        response.put("status", "failed");
        response.put("reason", reason);
        return response;
    }

    private static String form(String value) throws Exception { return URLEncoder.encode(value, "UTF-8"); }

    private static HttpURLConnection connection(String address) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(15_000);
        connection.setUseCaches(false);
        connection.setInstanceFollowRedirects(false);
        return connection;
    }

    private static JSONObject json(HttpURLConnection connection) throws Exception {
        if (connection.getContentLengthLong() > 16_384) throw new IllegalArgumentException();
        try (InputStream input = connection.getInputStream(); ByteArrayOutputStream output = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[4096];
            int count;
            while ((count = input.read(buffer)) != -1) {
                if (Thread.currentThread().isInterrupted() || output.size() + count > 16_384) throw new IllegalArgumentException();
                output.write(buffer, 0, count);
            }
            return new JSONObject(new String(output.toByteArray(), StandardCharsets.UTF_8));
        }
    }

    private static String reason(int status) {
        if (status == 429) return "spotify-rate-limited";
        if (status == 401 || status == 403) return "spotify-access-restricted";
        return "spotify-unavailable";
    }

    private static JSObject submitGrant(String code, String verifier, String flowId, String accountToken) throws Exception {
        String token;
        HttpURLConnection exchange = connection(TOKEN_URL);
        try {
            exchange.setRequestMethod("POST");
            exchange.setRequestProperty("Content-Type", "application/x-www-form-urlencoded");
            exchange.setDoOutput(true);
            byte[] body = ("grant_type=authorization_code&client_id=" + form(CLIENT_ID) + "&redirect_uri=" + form(REDIRECT) +
                "&code=" + form(code) + "&code_verifier=" + form(verifier)).getBytes(StandardCharsets.UTF_8);
            exchange.setFixedLengthStreamingMode(body.length);
            try (java.io.OutputStream out = exchange.getOutputStream()) { out.write(body); }
            int status = exchange.getResponseCode();
            if (status != 200) return failed(reason(status));
            JSONObject session = json(exchange);
            token = session.optString("access_token");
            if (!SCOPE.equals(session.optString("scope")) || !"Bearer".equalsIgnoreCase(session.optString("token_type")) ||
                session.optLong("expires_in") <= 0 || token.isEmpty() || token.length() > 4096 || !token.matches("[!-~]+")) {
                return failed("spotify-access-restricted");
            }
        } finally { exchange.disconnect(); }
        if (Thread.currentThread().isInterrupted()) return failed("denied");
        HttpURLConnection provider = connection(RELAY_URL);
        try {
            provider.setRequestMethod("POST");
            provider.setRequestProperty("Authorization", "Bearer " + accountToken);
            provider.setRequestProperty("Origin", "https://queue.thepropervolume.com");
            provider.setRequestProperty("Content-Type", "application/json");
            provider.setDoOutput(true);
            byte[] body = new JSONObject().put("flowId", flowId).put("accessToken", token).toString().getBytes(StandardCharsets.UTF_8);
            provider.setFixedLengthStreamingMode(body.length);
            provider.setReadTimeout(25_000);
            try (java.io.OutputStream out = provider.getOutputStream()) { out.write(body); }
            int status = provider.getResponseCode();
            if (status != 200) return failed(reason(status));
            JSONObject reply = json(provider);
            String result = reply.optString("status");
            if (!"ready".equals(result) && !"pending".equals(result)) {
                String reason = reply.optString("reason");
                return failed("spotify-rate-limited".equals(reason) || "spotify-access-restricted".equals(reason) ? reason : "spotify-unavailable");
            }
            JSObject response = new JSObject();
            response.put("status", result);
            return response;
        } catch (java.io.IOException ignored) {
            if (Thread.currentThread().isInterrupted()) return failed("denied");
            // A lost reply may follow a successful relay read. Let the
            // authenticated status poll resolve it without resending the token.
            JSObject response = new JSObject();
            response.put("status", "pending");
            return response;
        } finally { provider.disconnect(); }
    }
}
