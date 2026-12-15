package com.deliveryassistant.app;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import androidx.annotation.NonNull;
import androidx.annotation.Nullable;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewAssetLoader;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;

/**
 * WebView 殼：載入打包在 assets/public 的 Next.js 靜態輸出，並提供原生橋接。
 *
 * 為什麼不用 Capacitor：本次原始碼遺失，node_modules 內沒有 @capacitor/*，
 * 但前端 native-plugins.ts 只依賴 window.Capacitor 這個形狀。因此這裡用
 * native-bridge.js 墊片偽造同一個介面，Java 端以單一 request() 入口處理所有呼叫，
 * 好處是橋接協定只有一份、可一目了然，也避免為此再拉進一整套 Capacitor 依賴。
 */
public class MainActivity extends AppCompatActivity {

    private static final String TAG = "DeliveryAssistant";
    private static final String ASSET_DOMAIN = WebViewAssetLoader.DEFAULT_DOMAIN; // appassets.androidplatform.net
    private static final int REQ_LOCATION = 4101;

    private WebView webView;
    private GeolocationPermissions.Callback pendingGeoCallback;
    private String pendingGeoOrigin;
    private final java.util.ArrayList<String> pendingLocationRequests = new java.util.ArrayList<>();
    private boolean requestingLocation;

    private final BroadcastReceiver hudReceiver = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            String type = intent.getStringExtra("type");
            if (type == null) {
                return;
            }
            /*
             * 之前不論 type 是什麼都轉成 "hudEvent"，導致：
             * - hudTouch（使用者碰 HUD）永遠到不了 JS → 自動回精簡的計時不會被重置
             * - heartbeat 也被當成動作事件
             * 現在照 type 轉發；actionQueued 仍沿用舊事件名 hudEvent 以免動到既有流程。
             */
            String eventName = "actionQueued".equals(type) ? "hudEvent" : type;
            emitNativeEvent("HudOverlay", eventName, intent.getStringExtra("payload"));
        }
    };

    @Override
    protected void onCreate(@Nullable Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        handleDebugIntent(getIntent());

        if (isDebuggable()) {
            WebView.setWebContentsDebuggingEnabled(true);
        }

        // Android 15 (targetSdk 35) 預設強制 Edge-to-Edge，用深色容器套用系統列安全邊距，
        // 避免狀態列（時間／電量）重疊壓在 WebView 頂部標題與底部導覽列上。
        android.widget.FrameLayout rootContainer = new android.widget.FrameLayout(this);
        rootContainer.setBackgroundColor(android.graphics.Color.parseColor("#171318"));
        webView = new WebView(this);
        webView.setBackgroundColor(android.graphics.Color.parseColor("#171318"));
        rootContainer.addView(webView, new android.widget.FrameLayout.LayoutParams(
                android.view.ViewGroup.LayoutParams.MATCH_PARENT,
                android.view.ViewGroup.LayoutParams.MATCH_PARENT));
        ViewCompat.setOnApplyWindowInsetsListener(rootContainer, (view, windowInsets) -> {
            Insets bars = windowInsets.getInsets(
                    WindowInsetsCompat.Type.systemBars()
                            | WindowInsetsCompat.Type.displayCutout()
                            | WindowInsetsCompat.Type.ime());
            view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
            return WindowInsetsCompat.CONSUMED;
        });
        setContentView(rootContainer);
        ViewCompat.requestApplyInsets(rootContainer);

        WebSettings settings = webView.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setGeolocationEnabled(true);
        settings.setAllowFileAccess(false);
        settings.setAllowContentAccess(false);
        settings.setMediaPlaybackRequiresUserGesture(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        }

        final WebViewAssetLoader assetLoader = new WebViewAssetLoader.Builder()
                .setDomain(ASSET_DOMAIN)
                .addPathHandler("/", new PublicAssetsPathHandler(this))
                .build();

        webView.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return assetLoader.shouldInterceptRequest(request.getUrl());
            }

            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                // 站內（asset 網域）一律留在 WebView；外部連結交給系統瀏覽器。
                if (uri != null && ASSET_DOMAIN.equals(uri.getHost())) {
                    return false;
                }
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, uri));
                } catch (Exception ignored) {
                }
                return true;
            }

            @Override
            public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                super.onPageStarted(view, url, favicon);
                pageReady = false;
            }

            public void onPageFinished(WebView view, String url) {
                flushPendingEvents();
                super.onPageFinished(view, url);
                emitNativeEvent("App", "appStateChange", "{\"isActive\":true}");
            }
        });

        webView.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false);
                    return;
                }
                pendingGeoCallback = callback;
                pendingGeoOrigin = origin;
                requestLocationPermission();
            }
        });

        webView.addJavascriptInterface(new NativeBridge(), "DSHBridge");
        webView.loadUrl(buildStartUrl());
        dispatchIntentAction(getIntent());

        IntentFilter filter = new IntentFilter(HudOverlayService.BROADCAST_EVENT);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(hudReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        } else {
            registerReceiver(hudReceiver, filter);
        }
    }
    /**
     * 所有除錯／自動化入口集中在這裡：onCreate 與 onNewIntent 都會呼叫，
     * 否則 adb 對「已經在跑的 Activity」送 extra 時（只會走 onNewIntent）會完全沒反應。
     */
    private void handleDebugIntent(Intent intent) {
        if (!isDebuggable() || intent == null) return;
        if (intent.getBooleanExtra("engineSelfTest", false)) {
            DeliveryEngineSelfTest.run(this);
        }
        if (intent.getBooleanExtra("engineDump", false)) {
            android.util.Log.i("DeliveryEngineDump", DeliveryEngine.get(this).snapshot().toJson().toString());
        }
        String storeStatsPrefix = intent.getStringExtra("storeStats");
        if (storeStatsPrefix != null && !storeStatsPrefix.isEmpty()) {
            DeliveryEngine engine = DeliveryEngine.get(this);
            org.json.JSONObject stats = engine.storeStats(storeStatsPrefix);
            int seedSamples = intent.getIntExtra("seedSamples", 0);
            double seedRatio = intent.getDoubleExtra("seedRatio", 1d);
            android.util.Log.i("DeliveryEngineDump", "storeStats prefix=" + storeStatsPrefix
                    + " local=" + stats
                    + " merged=" + engine.mergedStoreRatio(storeStatsPrefix, seedSamples, seedRatio));
        }
        if (intent.getBooleanExtra("engineReset", false)) {
            DeliveryEngine.get(this).reset(null);
            android.util.Log.i("DeliveryEngineDump", "reset snapshot=" + DeliveryEngine.get(this).snapshot().toJson());
        }
        if (intent.getBooleanExtra("hudDumpBounds", false)) {
            Intent boundsIntent = new Intent(this, HudOverlayService.class);
            boundsIntent.setAction(HudOverlayService.ACTION_DUMP_BOUNDS);
            try {
                startService(boundsIntent);
            } catch (Exception error) {
                android.util.Log.w("HUD_BOUNDS", "startService failed", error);
            }
        }
        String debugCommand = intent.getStringExtra("engineCmd");
        if (debugCommand != null && !debugCommand.isEmpty()) {
            org.json.JSONObject debugPayload = null;
            try {
                if (DeliveryEngine.ACTION_START.equals(debugCommand)) {
                    debugPayload = new org.json.JSONObject();
                    debugPayload.put("fee", intent.getDoubleExtra("fee", 110));
                    debugPayload.put("count", intent.getIntExtra("count", 1));
                    debugPayload.put("minutes", intent.getIntExtra("minutes", 20));
                    debugPayload.put("acceptOffsetSeconds", 30);
                    debugPayload.put("storePrefix", intent.getStringExtra("storePrefix") == null ? "" : intent.getStringExtra("storePrefix"));
                } else if (DeliveryEngine.ACTION_ADD.equals(debugCommand)) {
                    debugPayload = new org.json.JSONObject();
                    debugPayload.put("fee", intent.getDoubleExtra("fee", 45));
                    debugPayload.put("minutes", intent.getIntExtra("minutes", 11));
                    debugPayload.put("count", intent.getIntExtra("count", 1));
                    debugPayload.put("storePrefix", intent.getStringExtra("storePrefix") == null ? "" : intent.getStringExtra("storePrefix"));
                }
            } catch (org.json.JSONException error) {
                android.util.Log.w("DeliveryEngineDump", "payload failed", error);
            }
            DeliveryEngine.Result result = DeliveryEngine.get(this).execute(
                    java.util.UUID.randomUUID().toString(), debugCommand, debugPayload);
            android.util.Log.i("DeliveryEngineDump", "cmd=" + debugCommand + " ok=" + result.ok
                    + " reason=" + result.reason + " snapshot=" + result.snapshot.toJson());
        }
    }


    /**
     * 測試/除錯入口：`adb shell am start ... --ez hudOn true --ez hudDebug true`
     * 會以 query string 帶進 web 端，讓 HUD 覆蓋層與除錯面板在不需要手動點設定的情況下被驗證。
     * 正常啟動（無 extra）時網址不帶任何參數，行為與使用者端一致。
     */
    private String buildStartUrl() {
        StringBuilder url = new StringBuilder("https://").append(ASSET_DOMAIN).append("/index.html");
        Intent intent = getIntent();
        boolean hudOn = isDebuggable() && intent != null && intent.getBooleanExtra("hudOn", false);
        boolean hudDebug = isDebuggable() && intent != null && intent.getBooleanExtra("hudDebug", false);
        if (hudOn || hudDebug) {
            url.append("?hudOn=").append(hudOn ? "1" : "0").append("&hudDebug=").append(hudDebug ? "1" : "0");
        }
        return url.toString();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleDebugIntent(intent);
        if (webView != null && isDebuggable() && (intent.hasExtra("hudOn") || intent.hasExtra("hudDebug"))) {
            String script = "(()=>{const url=new URL(location.href);"
                    + (intent.hasExtra("hudOn") ? "url.searchParams.set('hudOn','" + (intent.getBooleanExtra("hudOn", false) ? "1" : "0") + "');" : "")
                    + (intent.hasExtra("hudDebug") ? "url.searchParams.set('hudDebug','" + (intent.getBooleanExtra("hudDebug", false) ? "1" : "0") + "');" : "")
                    + "history.replaceState(null,'',url);dispatchEvent(new Event('deliveryHudDebugChanged'));})()";
            webView.evaluateJavascript(script, null);
        }
        dispatchIntentAction(intent);
    }

    /**
     * 自動化入口：`--es dispatchAction "start_delivery:105|2"` 會把動作直接排進 HUD 佇列，
     * 效果等同使用者按下覆蓋層按鈕，供回歸測試使用（不需依賴座標）。
     */
    private void dispatchIntentAction(Intent intent) {
        if (!isDebuggable() || intent == null) return;
        String action = intent.getStringExtra("dispatchAction");
        if (action != null && !action.isEmpty()) {
            HudOverlayService.enqueueExternalAction(action, intent.getStringExtra("dispatchActionId"),
                    intent.getStringExtra("dispatchOrderId"));
        }
    }

    private boolean isDebuggable() {
        return (getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    }

    private void requestLocationPermission() {
        if (requestingLocation) return;
        requestingLocation = true;
        ActivityCompat.requestPermissions(this,
                new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION},
                REQ_LOCATION);
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || ContextCompat.checkSelfPermission(this, Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_LOCATION) {
            requestingLocation = false;
            boolean granted = hasLocationPermission();
            if (pendingGeoCallback != null) {
                pendingGeoCallback.invoke(pendingGeoOrigin, granted, false);
                pendingGeoCallback = null;
                pendingGeoOrigin = null;
            }
            for (String bridgeId : pendingLocationRequests) {
                resolveBridge(bridgeId, true, "{\"granted\":" + granted + "}");
            }
            pendingLocationRequests.clear();
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        emitNativeEvent("App", "appStateChange", "{\"isActive\":true}");
    }

    @Override
    protected void onPause() {
        super.onPause();
        emitNativeEvent("App", "appStateChange", "{\"isActive\":false}");
    }

    @Override
    protected void onDestroy() {
        // App 真的被關掉（不是單純轉背景）時，HUD 服務也要一起停，否則懸浮窗會留在桌面。
        if (isFinishing()) {
            try {
                stopService(new Intent(this, HudOverlayService.class));
            } catch (Exception ignored) {
            }
        }
        try {
            unregisterReceiver(hudReceiver);
        } catch (Exception ignored) {
        }
        if (webView != null) {
            webView.destroy();
        }
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (webView != null && webView.canGoBack()) {
            webView.goBack();
            return;
        }
        super.onBackPressed();
    }

    /* ------------------------------------------------------------------ */
    /* JS → 原生                                                           */
    /* ------------------------------------------------------------------ */

    private final class NativeBridge {

        @JavascriptInterface
        public void request(String id, String plugin, String method, String argsJson) {
            runOnUiThread(() -> handleRequest(id, plugin, method, argsJson));
        }
    }

    private void handleRequest(String id, String plugin, String method, String argsJson) {
        try {
            switch (plugin) {
                case "HudOverlay":
                    handleHudRequest(id, method, argsJson);
                    return;
                case "CsvExport":
                    if ("exportCsv".equals(method)) {
                        exportCsv(id, argsJson);
                    } else {
                        resolveBridge(id, true, "{\"success\":false,\"reason\":\"unsupported\"}");
                    }
                    return;
                case "LocationTracker":
                    if ("ensurePermissions".equals(method)) {
                        if (hasLocationPermission()) {
                            resolveBridge(id, true, "{\"granted\":true}");
                        } else {
                            pendingLocationRequests.add(id);
                            requestLocationPermission();
                        }
                    } else if ("openAppSettings".equals(method)) {
                        startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                                Uri.parse("package:" + getPackageName())));
                        resolveBridge(id, true, "null");
                    } else {
                        resolveBridge(id, false, "{\"reason\":\"location_tracking_owned_by_webview\"}");
                    }
                    return;
                case "App":
                    resolveBridge(id, true, "{}");
                    return;
                default:
                    resolveBridge(id, false, "{\"reason\":\"unknown_plugin\"}");
            }
        } catch (Exception error) {
            Log.e(TAG, "bridge error", error);
            resolveBridge(id, false, "{\"reason\":\"" + error.getClass().getSimpleName() + "\"}");
        }
    }

    private void handleHudRequest(String id, String method, String argsJson) throws org.json.JSONException {
        Intent intent = new Intent(this, HudOverlayService.class);
        switch (method) {
            case "showHud":
            case "updateHud":
                if (!canDrawOverlay()) {
                    resolveBridge(id, false, "{\"reason\":\"overlay_permission_denied\"}");
                    return;
                }
                // Android 13+ 沒給 POST_NOTIFICATIONS 時，前景服務通知不會顯示，
                // 使用者看不到也無法從通知列停掉 HUD；第一次叫用時順便請求。
                if (Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(android.Manifest.permission.POST_NOTIFICATIONS)
                        != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    requestPermissions(new String[]{android.Manifest.permission.POST_NOTIFICATIONS}, 9201);
                }
                intent.setAction("showHud".equals(method) ? HudOverlayService.ACTION_SHOW : HudOverlayService.ACTION_UPDATE);
                intent.putExtra(HudOverlayService.EXTRA_PAYLOAD, argsJson);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) startForegroundService(intent);
                else startService(intent);
                resolveBridge(id, true, "null");
                return;
            case "hideHud":
                // 只有服務真的進入前景後才 stopService，否則會踩到
                // ForegroundServiceDidNotStartInTimeException（整個 App 崩潰）。
                if (!HudOverlayService.running) {
                    resolveBridge(id, true, "null");
                    return;
                }
                stopService(intent);
                resolveBridge(id, true, "null");
                return;
            case "requestOverlayPermission":
                if (!canDrawOverlay()) {
                    startActivity(new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
                            Uri.parse("package:" + getPackageName())));
                }
                resolveBridge(id, true, "{\"granted\":" + canDrawOverlay() + "}");
                return;
            case "requestBatteryExemption": {
                // 請使用者把本 App 設為「電池不受限制」：Android 的 cached app freezer／三星休眠
                // 會凍結背景 WebView，HUD 就會看起來像當機；這是各家懸浮窗 App 的標準做法。
                boolean ignoring = false;
                try {
                    android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
                    ignoring = pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
                    if (!ignoring) {
                        startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                                Uri.parse("package:" + getPackageName())));
                    }
                } catch (Exception error) {
                    Log.w("MainActivity", "requestBatteryExemption failed", error);
                    try {
                        startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (Exception ignored) {
                    }
                }
                resolveBridge(id, true, "{\"ignoring\":" + ignoring + "}");
                return;
            }
            case "runEngineCommand": {
                // React 送命令進原生狀態機（HUD 按鈕也走同一條路），回應最新快照。
                String args = argsJson == null ? "{}" : argsJson;
                org.json.JSONObject payload = null;
                try {
                    org.json.JSONObject wrapper = new org.json.JSONObject(args);
                    String action = wrapper.optString("action", "");
                    String rawPayload = wrapper.optString("payload", "");
                    if (!rawPayload.isEmpty()) payload = new org.json.JSONObject(rawPayload);
                    DeliveryEngine.Result result = DeliveryEngine.get(this).execute(
                            wrapper.optString("commandId", ""), action, payload);
                    // 前端改動引擎（如算單頁／佇列頁先送第 2、3 單、切換焦點、編輯、刪除）後，
                    // 若 HUD 正在顯示，立即通知 HudOverlayService 重讀 SQLite 並同步重畫。
                    if (result.ok && result.snapshot != null && HudOverlayService.running) {
                        try {
                            Intent syncIntent = new Intent(this, HudOverlayService.class);
                            syncIntent.setAction(HudOverlayService.ACTION_ENGINE_SYNC);
                            startService(syncIntent);
                        } catch (Exception ignored) {
                        }
                    }
                    org.json.JSONObject response = new org.json.JSONObject();
                    response.put("ok", result.ok);
                    response.put("duplicate", result.duplicate);
                    response.put("reason", result.reason);
                    response.put("snapshot", result.snapshot == null ? null : result.snapshot.toJson());
                    resolveBridge(id, true, response.toString());
                } catch (org.json.JSONException error) {
                    resolveBridge(id, false, "{\"reason\":\"bad_args\"}");
                }
                return;
            }
            case "getEngineSnapshot": {
                // React 醒來時讀取原生狀態機快照（原生是唯一真相）。
                String json = DeliveryEngine.get(this).snapshot().toJson().toString();
                resolveBridge(id, true, json);
                return;
            }
            case "getEditorDraft": {
                JSONObject args = new JSONObject(argsJson == null ? "{}" : argsJson);
                JSONObject draft = HudOverlayService.getEditorDraft(this, args.optString("kind", ""));
                resolveBridge(id, true, draft.toString());
                return;
            }
            case "saveEditorDraft": {
                HudOverlayService.saveEditorDraft(this, new JSONObject(argsJson == null ? "{}" : argsJson));
                resolveBridge(id, true, "null");
                return;
            }
            case "listPendingRuns": {
                // 取出背景期間尚未被前端確認寫入 localStorage 的已完成趟次（outbox）。
                String json = DeliveryEngine.get(this).listPendingRuns().toString();
                resolveBridge(id, true, json);
                return;
            }
            case "ackPendingRun": {
                org.json.JSONObject ackArgs = new org.json.JSONObject(argsJson == null ? "{}" : argsJson);
                String runKey = ackArgs.optString("runKey", "");
                boolean removed = DeliveryEngine.get(this).ackPendingRun(runKey);
                resolveBridge(id, true, "{\"ok\":" + removed + "}");
                return;
            }
            case "resetEngine": {
                DeliveryEngine.get(this).reset(null);
                // 通知 HUD 把畫面打回待命（否則會留著舊的「完成配送」）。
                try {
                    Intent resetIntent = new Intent(this, HudOverlayService.class);
                    resetIntent.setAction(HudOverlayService.ACTION_ENGINE_RESET);
                    startService(resetIntent);
                } catch (Exception ignored) {
                }
                resolveBridge(id, true, DeliveryEngine.get(this).snapshot().toJson().toString());
                return;
            }
            case "reportEvent": {
                // 測試可觀測性：JS 把關鍵事件寫進 logcat（tag=JsEvent），
                // 讓自動化測試不必靠座標點擊就能判斷流程有沒有走到。
                String eventText = argsJson == null ? "" : argsJson;
                android.util.Log.i("JsEvent", eventText);
                resolveBridge(id, true, "{\"ok\":true}");
                return;
            }
            case "checkPermission":
                resolveBridge(id, true, "{\"granted\":" + canDrawOverlay() + "}");
                return;
            case "getHudDockSide":
                // HUD 靠邊側以原生為準（拖曳吸附時原生即時寫檔），前端啟動／回前景用來對帳。
                resolveBridge(id, true, "{\"side\":\"" + HudOverlayService.currentDockSide(this) + "\"}");
                return;
            case "consumeHudAction":
                JSONObject action = HudOverlayService.consumeAction();
                resolveBridge(id, true, action == null ? "{\"action\":\"\"}" : action.toString());
                return;
            case "getDiagnostics":
                JSONObject options = new JSONObject(argsJson == null ? "{}" : argsJson);
                resolveBridge(id, true, HudOverlayService.diagnosticsJson(options.optInt("limit", 10)));
                return;
            default:
                resolveBridge(id, true, "{}");
        }
    }

    private boolean canDrawOverlay() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        return Settings.canDrawOverlays(this);
    }

    private void exportCsv(String id, String argsJson) {
        try {
            JSONObject args = new JSONObject(argsJson == null ? "{}" : argsJson);
            String rawFileName = args.optString("filename", "接單輔助程式_戰績匯出.csv");
            String fileName = new File(rawFileName).getName();
            if (fileName.isEmpty() || ".".equals(fileName) || "..".equals(fileName)) {
                fileName = "接單輔助程式_戰績匯出.csv";
            }
            String content = args.optString("content", "");
            File dir = getExternalFilesDir(null);
            if (dir == null) {
                dir = getFilesDir();
            }
            File target = new File(dir, fileName);
            try (FileOutputStream stream = new FileOutputStream(target)) {
                stream.write(content.getBytes(StandardCharsets.UTF_8));
            }
            shareFile(target);
            JSONObject result = new JSONObject();
            result.put("success", true);
            result.put("path", target.getAbsolutePath());
            resolveBridge(id, true, result.toString());
        } catch (Exception error) {
            Log.e(TAG, "csv export failed", error);
            try {
                JSONObject result = new JSONObject();
                result.put("success", false);
                result.put("reason", String.valueOf(error.getMessage()));
                resolveBridge(id, true, result.toString());
            } catch (Exception ignored) {
            }
        }
    }

    private void shareFile(File file) {
        try {
            Uri uri = androidx.core.content.FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
            Intent share = new Intent(Intent.ACTION_SEND);
            share.setType("text/csv");
            share.putExtra(Intent.EXTRA_STREAM, uri);
            share.putExtra(Intent.EXTRA_SUBJECT, "熊貓跑單輔助 戰績匯出");
            share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            List<ResolveInfo> targets = getPackageManager().queryIntentActivities(share, 0);
            if (!targets.isEmpty()) {
                startActivity(Intent.createChooser(share, "匯出戰績"));
            } else {
                Toast.makeText(this, "已儲存到 " + file.getAbsolutePath(), Toast.LENGTH_LONG).show();
            }
        } catch (Exception error) {
            Toast.makeText(this, "已儲存到 " + file.getAbsolutePath(), Toast.LENGTH_LONG).show();
        }
    }

    private void resolveBridge(String id, boolean ok, String payload) {
        if (webView == null) {
            return;
        }
        String script = "window.__DSHResolve(" + JSONObject.quote(id) + "," + ok + "," + JSONObject.quote(payload == null ? "{}" : payload) + ");";
        webView.evaluateJavascript(script, null);
    }

    /** 頁面就緒前的事件暫存（WebView 冷啟動／重載時的第一批廣播很容易被吃掉）。 */
    private final java.util.ArrayDeque<String> pendingEvents = new java.util.ArrayDeque<>();
    private static final int PENDING_EVENT_LIMIT = 32;
    private boolean pageReady = false;

    private void emitNativeEvent(String plugin, String event, String payload) {
        if (webView == null) {
            return;
        }
        String script = "if (typeof window.__DSHEvent === 'function') { window.__DSHEvent("
                + JSONObject.quote(plugin) + ","
                + JSONObject.quote(event) + ","
                + JSONObject.quote(payload == null ? "{}" : payload) + "); }";
        if (!pageReady) {
            /*
             * 還沒 onPageFinished：先排隊，載入完成後一次補送。
             * 動作有 350ms 輪詢補位，但 hudTouch / heartbeat 沒有 → 會整批遺失。
             */
            synchronized (pendingEvents) {
                pendingEvents.addLast(script);
                while (pendingEvents.size() > PENDING_EVENT_LIMIT) {
                    pendingEvents.pollFirst();
                }
            }
            return;
        }
        webView.evaluateJavascript(script, null);
    }

    /** 頁面載入完成：標記就緒並補送暫存事件。 */
    private void flushPendingEvents() {
        pageReady = true;
        java.util.List<String> queued;
        synchronized (pendingEvents) {
            queued = new java.util.ArrayList<>(pendingEvents);
            pendingEvents.clear();
        }
        if (webView == null) {
            return;
        }
        for (String script : queued) {
            webView.evaluateJavascript(script, null);
        }
    }

    /**
     * 從 `assets/public/` 提供 web 資產。
     *
     * WebViewAssetLoader 內建的 AssetsPathHandler 會從 `assets/` 根目錄找檔案，
     * 但 Next.js 的輸出路徑是 `assets/public/...`（沿用原本 Capacitor 的佈局），
     * 所以必須自訂 handler，否則請求會變成 ERR_INVALID_RESPONSE。
     * 找不到檔案時回 index.html，交由前端路由處理（SPA fallback）。
     */
    private static final class PublicAssetsPathHandler implements WebViewAssetLoader.PathHandler {
        private final Context context;

        PublicAssetsPathHandler(Context context) {
            this.context = context;
        }

        @Override
        public WebResourceResponse handle(@NonNull String path) {
            String cleaned = path == null ? "" : path;
            if (cleaned.startsWith("/")) {
                cleaned = cleaned.substring(1);
            }
            if (cleaned.isEmpty() || cleaned.endsWith("/")) {
                cleaned = cleaned + "index.html";
            }
            try {
                java.io.InputStream stream = context.getAssets().open("public/" + cleaned);
                return new WebResourceResponse(mimeOf(cleaned), "utf-8", stream);
            } catch (Exception missing) {
                try {
                    java.io.InputStream stream = context.getAssets().open("public/index.html");
                    return new WebResourceResponse("text/html", "utf-8", stream);
                } catch (Exception ignored) {
                    return null;
                }
            }
        }

        private static String mimeOf(String path) {
            String lower = path.toLowerCase(java.util.Locale.US);
            if (lower.endsWith(".html")) return "text/html";
            if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript";
            if (lower.endsWith(".css")) return "text/css";
            if (lower.endsWith(".json")) return "application/json";
            if (lower.endsWith(".ico")) return "image/x-icon";
            if (lower.endsWith(".png")) return "image/png";
            if (lower.endsWith(".jpg") || lower.endsWith(".jpeg")) return "image/jpeg";
            if (lower.endsWith(".svg")) return "image/svg+xml";
            if (lower.endsWith(".woff2")) return "font/woff2";
            if (lower.endsWith(".txt")) return "text/plain";
            return "application/octet-stream";
        }
    }
}