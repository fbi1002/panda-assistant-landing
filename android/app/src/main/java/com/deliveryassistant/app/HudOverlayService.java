package com.deliveryassistant.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.PixelFormat;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.IBinder;
import android.provider.Settings;
import android.text.InputType;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.view.inputmethod.InputMethodManager;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.TextView;

import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Deque;
import java.util.Locale;

/**
 * 懸浮 HUD（HUB）服務。
 *
 * 設計要點（針對本專案歷史上反覆出現的 HUD bug）：
 *  1. 服務只做「顯示 + 產生動作字串」，所有商業邏輯留在 web 端 → 不會有兩套真值來源。
 *  2. 動作先進佇列（{@link #consumeAction()}），由 JS 輪詢取用；JS 端另有 3 秒去重窗，
 *     即使原生重送也不會重複完成一單。
 *  3. 完整版與精簡版是兩套獨立版面：精簡版固定 72dp 正圓、只顯示數字，
 *     不吃使用者的「完整 HUD 大小」設定。
 *  4. 自動精簡（完整→精簡）後點精簡版 → 送 expand_full_hud 展開回完整版，
 *     而不是把使用者丟回主程式；手動選精簡則維持開啟主程式。
 */
public class HudOverlayService extends Service {

    private static final String TAG = "HudOverlayService";
    private static final String HUD_PREFS = "hud_overlay";
    private static final String PREF_X = "posX";
    private static final String PREF_Y = "posY";

    public static final String ACTION_SHOW = "com.deliveryassistant.app.HUD_SHOW";
    public static final String ACTION_UPDATE = "com.deliveryassistant.app.HUD_UPDATE";
    public static final String ACTION_HIDE = "com.deliveryassistant.app.HUD_HIDE";
    public static final String EXTRA_PAYLOAD = "payload";
    public static final String BROADCAST_EVENT = "com.deliveryassistant.app.HUD_EVENT";

    private static final String CHANNEL_ID = "hud_overlay";
    private static final int NOTIFICATION_ID = 2201;

    private static final Deque<JSONObject> ACTIONS = new ArrayDeque<>();
    private static final Deque<String> RECENT_ACTIONS = new ArrayDeque<>();
    private static volatile int uiAppliedSeq = 0;
    private static volatile long lastPayloadAt = 0L;

    public static synchronized JSONObject consumeAction() {
        JSONObject action = ACTIONS.pollFirst();
        if (action != null) Log.i(TAG, "consumeHudAction -> [" + action.optString("action") + "]");
        return action;
    }

    public static void enqueueExternalAction(String action, String actionId, String orderId) {
        enqueueAction(action, actionId, orderId);
    }

    private static synchronized JSONObject enqueueAction(String action, String id, String orderId) {
        if (action == null || action.isEmpty()) return null;
        JSONObject item = new JSONObject();
        try {
            item.put("action", action);
            item.put("id", id == null || id.isEmpty() ? java.util.UUID.randomUUID().toString() : id);
            if (orderId != null && !orderId.isEmpty()) item.put("orderId", orderId);
        } catch (org.json.JSONException error) {
            Log.e(TAG, "Could not queue HUD action", error);
            return null;
        }
        ACTIONS.addLast(item);
        RECENT_ACTIONS.addLast(action.split(":", 2)[0]);
        if (ACTIONS.size() > 32) ACTIONS.pollFirst();
        if (RECENT_ACTIONS.size() > 32) RECENT_ACTIONS.pollFirst();
        return item;
    }

    private void pushAction(String action) {
        JSONObject item = enqueueAction(action, null, activeOrderId);
        if (item == null) return;
        Intent event = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
        event.putExtra("type", "actionQueued");
        event.putExtra("payload", item.toString());
        sendBroadcast(event);
        // 「填入了卻沒寫入」的防線：送出後 4 秒內若主程式沒有回報新序號，就明確警告。
        pendingActionAt = System.currentTimeMillis();
        pendingActionSeq = uiAppliedSeq;
        android.widget.Toast.makeText(this, "已送出：" + friendlyActionLabel(action), android.widget.Toast.LENGTH_SHORT).show();
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (uiAppliedSeq <= pendingActionSeq && pendingActionAt > 0) {
                android.widget.Toast.makeText(this, "主程式尚未回應，請確認 App 在前景", android.widget.Toast.LENGTH_LONG).show();
            }
        }, 4000);
    }

    public static synchronized String diagnosticsJson(int limit) {
        JSONObject result = new JSONObject();
        JSONObject overlay = new JSONObject();
        try {
            overlay.put("nativeAppliedSeq", uiAppliedSeq);
            overlay.put("queuedActions", ACTIONS.size());
            overlay.put("lastPayloadAt", lastPayloadAt);
            org.json.JSONArray logs = new org.json.JSONArray();
            int skip = RECENT_ACTIONS.size() - Math.max(0, Math.min(32, limit));
            for (String action : RECENT_ACTIONS) if (skip-- <= 0) logs.put(action);
            overlay.put("logs", logs);
            result.put("overlay", overlay);
        } catch (org.json.JSONException error) {
            Log.e(TAG, "Could not read HUD diagnostics", error);
        }
        return result.toString();
    }

    private WindowManager windowManager;
    private View overlayView;
    private LinearLayout container;

    private TextView feeView;
    private TextView orderView;
    private TextView runTimeView;
    private TextView efficiencyView;
    private TextView distanceView;
    private Button startButton;
    private Button completeButton;
    private Button addOnButton;

    private String currentMode = "full";
    private String hudState = "idle";
    private String renderedMode = null;
    private String renderedState = null;
    private boolean autoSimplified = false;
    private int sizePercent = 100;
    private int widthDp = 300;
    private int heightDp = 220;
    private boolean lastLeg = false;
    private String activeOrderId = "";
    private JSONObject displayPayload = new JSONObject();
    private boolean foregroundStarted;
    /** 前端設定頁的「長按確認」是否套用到 HUD（避免騎車誤觸完成）。 */
    private boolean confirmLongPress = false;
    /** 最近一次送出的動作時間與當時的套用序號，用來偵測「送了卻沒被套用」。 */
    private long pendingActionAt = 0;
    private int pendingActionSeq = 0;
    /** 螢幕開啟/解鎖時把 HUD 重新掛回最上層，避免被其他懸浮窗壓住。 */
    private android.content.BroadcastReceiver screenReceiver;
    /** HUD 編輯器預填值（沿用上一次輸入的金額與單數）。 */
    private String editorPrefillAmount = "";
    private int editorPrefillCount = 1;

    private View editorView;
    private String pendingActionKind = "";

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        createNotificationChannel();
        registerScreenReceiver();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.i(TAG, "onStartCommand action=" + (intent == null ? "null" : intent.getAction()) + " canDraw=" + canDrawOverlay());
        if (!foregroundStarted) {
            startForegroundCompat();
            foregroundStarted = true;
        }

        if (intent != null) {
            String action = intent.getAction();
            String payload = intent.getStringExtra(EXTRA_PAYLOAD);
            if (ACTION_SHOW.equals(action)) {
                applyPayload(payload);
                showOverlay();
            } else if (ACTION_UPDATE.equals(action)) {
                applyPayload(payload);
                showOverlay();
            } else if (ACTION_HIDE.equals(action)) {
                removeOverlay();
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        return START_STICKY;
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        unregisterScreenReceiver();
        removeOverlay();
        super.onDestroy();
    }

    /* ---------------------------------------------------------------- */
    /* 通知                                                              */
    /* ---------------------------------------------------------------- */

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) {
            return;
        }
        NotificationManager manager = getSystemService(NotificationManager.class);
        if (manager == null) {
            return;
        }
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "接單輔助程式 HUD",
                NotificationManager.IMPORTANCE_LOW
        );
        channel.setDescription("懸浮 HUD 與定位服務的必要通知");
        manager.createNotificationChannel(channel);
    }

    private void startForegroundCompat() {
        PendingIntent contentIntent = PendingIntent.getActivity(
                this,
                0,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP),
                PendingIntent.FLAG_IMMUTABLE
        );
        Notification.Builder builder = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O)
                ? new Notification.Builder(this, CHANNEL_ID)
                : new Notification.Builder(this);
        Notification notification = builder
                .setContentTitle("接單輔助程式 HUD")
                .setContentText("懸浮資訊顯示中")
                .setSmallIcon(android.R.drawable.ic_menu_compass)
                .setOngoing(true)
                .setContentIntent(contentIntent)
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
            startForeground(NOTIFICATION_ID, notification, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }
    }

    /* ---------------------------------------------------------------- */
    /* payload                                                           */
    /* ---------------------------------------------------------------- */

    private void applyPayload(String payload) {
        if (payload == null || payload.isEmpty()) {
            return;
        }
        try {
            JSONObject json = new JSONObject(payload);
            String nextMode = json.optString("mode", currentMode);
            autoSimplified = json.optBoolean("autoSimplified", false);
            activeOrderId = json.optString("activeOrderId", "");
            currentMode = nextMode;
            hudState = json.optString("hudState", hudState);
            sizePercent = json.optInt("hudSizePercent", sizePercent);
            widthDp = json.optInt("hudWidthDp", widthDp);
            heightDp = json.optInt("hudHeightDp", heightDp);
            lastLeg = json.optBoolean("isLastLeg", lastLeg);
            confirmLongPress = json.optBoolean("confirmLongPress", confirmLongPress);
            editorPrefillAmount = json.optString("editorAmount", editorPrefillAmount);
            editorPrefillCount = json.optInt("editorCount", editorPrefillCount);
            uiAppliedSeq = json.optInt("hudPayloadSeq", uiAppliedSeq);
            lastPayloadAt = System.currentTimeMillis();

            displayPayload = json;
        } catch (org.json.JSONException error) {
            Log.e(TAG, "bad payload", error);
        }
    }

    private void updateDisplayText() {
        JSONObject json = displayPayload;
        if (feeView != null) {
            feeView.setText(json.optString("feeText", "--"));
        }
        if (orderView != null) {
            orderView.setText(json.optString("orderText", "--"));
        }
        if (runTimeView != null) {
            runTimeView.setText(json.optString("runTime", "00:00"));
        }
        if (efficiencyView != null) {
            String time = json.optString("timeEfficiency", "--");
            String distance = json.optString("distanceEfficiency", "--");
            efficiencyView.setText("每分 $" + time + " ｜ 每時 $" + distance);
        }
        if (distanceView != null) {
            String km = json.optString("distanceKm", "0.0");
            String est = json.optString("estimatedKmText", "--");
            // 專法只看時間，沒有預估里程時不再顯示「預估 --km」。
            if ("--".equals(est) || "-".equals(est)) {
                distanceView.setText("里程 " + km + "km");
            } else {
                distanceView.setText("里程 " + km + "km ｜ 預估 " + est + "km");
            }
        }
        if (completeButton != null) {
            completeButton.setText(lastLeg ? "完成配送" : "下一站");
        }
    }

    /* ---------------------------------------------------------------- */
    /* 顯示                                                              */
    /* ---------------------------------------------------------------- */

    private boolean canDrawOverlay() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) {
            return true;
        }
        return Settings.canDrawOverlays(this);
    }

    private int dp(float value) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, value, getResources().getDisplayMetrics()));
    }

    private WindowManager.LayoutParams baseParams(int widthPx, int heightPx) {
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                widthPx,
                heightPx,
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                        : WindowManager.LayoutParams.TYPE_PHONE,
                WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE
                        | WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
                        | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
                PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.TOP | Gravity.START;
        android.content.SharedPreferences prefs = getSharedPreferences(HUD_PREFS, MODE_PRIVATE);
        params.x = prefs.getInt(PREF_X, dp(12));
        params.y = prefs.getInt(PREF_Y, dp(120));
        return params;
    }

    private void showOverlay() {
        if (!canDrawOverlay()) {
            Log.w(TAG, "overlay permission missing");
            return;
        }
        // 重要：只有「版型」改變（full/simple 或 idle/running）才重建視窗。
        // 每次狀態更新都 remove+add 的話，重建瞬間的點擊會被吞掉，
        // 實機表現就是「HUD 按了有時沒反應」。
        boolean sameLayout = overlayView != null
                && currentMode.equals(renderedMode)
                && hudState.equals(renderedState);
        if (sameLayout) {
            WindowManager.LayoutParams params = (WindowManager.LayoutParams) overlayView.getLayoutParams();
            int desiredWidth = "simple".equals(currentMode) ? dp(72) : Math.max(dp(220), dp(widthDp));
            if (params.width != desiredWidth) {
                params.width = desiredWidth;
                windowManager.updateViewLayout(overlayView, params);
            }
            updateDisplayText();
            return;
        }
        removeOverlay();
        if ("simple".equals(currentMode)) {
            overlayView = buildSimpleView();
        } else {
            overlayView = buildFullView();
        }
        renderedMode = currentMode;
        renderedState = hudState;
        try {
            windowManager.addView(overlayView, baseParams(
                    "simple".equals(currentMode) ? dp(72) : Math.max(dp(220), dp(widthDp)),
                    "simple".equals(currentMode) ? dp(72) : ViewGroupHeightWrap()
            ));
            attachDrag(overlayView);
            mainHandler.removeCallbacks(overlayHealthCheck);
            mainHandler.postDelayed(overlayHealthCheck, 3000);
        } catch (Exception error) {
            Log.e(TAG, "addView failed", error);
            removeOverlay();
            return;
        }
        updateDisplayText();
    }

    private int ViewGroupHeightWrap() {
        return android.view.ViewGroup.LayoutParams.WRAP_CONTENT;
    }

    private void removeOverlay() {
        if (overlayView != null) {
            try {
                windowManager.removeView(overlayView);
            } catch (Exception ignored) {
            }
            overlayView = null;
        }
        renderedMode = null;
        mainHandler.removeCallbacks(overlayHealthCheck);
        renderedState = null;
        removeEditor();
    }

    private GradientDrawable rounded(int color, float radiusDp, int strokeColor) {
        GradientDrawable drawable = new GradientDrawable();
        drawable.setColor(color);
        drawable.setCornerRadius(dp(radiusDp));
        if (strokeColor != 0) {
            drawable.setStroke(dp(1), strokeColor);
        }
        return drawable;
    }

    private TextView buildSimpleView() {
        TextView circle = new TextView(this);
        circle.setText("--");
        circle.setTextColor(Color.WHITE);
        circle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        circle.setGravity(Gravity.CENTER);
        GradientDrawable oval = new GradientDrawable();
        oval.setShape(GradientDrawable.OVAL);
        oval.setColor(getColor(R.color.hud_action));
        circle.setBackground(oval);
        circle.setTag("simple-hud");
        circle.setOnClickListener(view -> {
            if (autoSimplified) {
                // 自動精簡 → 展開回完整版，而不是跳回主程式。
                pushAction("expand_full_hud");
            } else {
                bringAppToFront();
            }
        });
        feeView = circle;
        orderView = null;
        runTimeView = null;
        efficiencyView = null;
        distanceView = null;
        startButton = null;
        completeButton = null;
        addOnButton = null;
        return circle;
    }

    private View buildFullView() {
        container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(12), dp(10), dp(12), dp(10));
        container.setBackground(rounded(getColor(R.color.hud_surface), 18f, getColor(R.color.hud_outline)));

        TextView title = new TextView(this);
        title.setText("接單輔助程式 HUD");
        title.setTextColor(getColor(R.color.hud_text_muted));
        title.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        container.addView(title);

        feeView = new TextView(this);
        feeView.setText("--");
        feeView.setTextColor(Color.WHITE);
        feeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        feeView.setTypeface(feeView.getTypeface(), android.graphics.Typeface.BOLD);
        container.addView(feeView);

        orderView = new TextView(this);
        orderView.setText("--");
        orderView.setTextColor(getColor(R.color.hud_highlight));
        orderView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        container.addView(orderView);

        distanceView = new TextView(this);
        distanceView.setText("里程 --");
        distanceView.setTextColor(getColor(R.color.hud_text_muted));
        distanceView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        container.addView(distanceView);

        efficiencyView = new TextView(this);
        efficiencyView.setText("--");
        efficiencyView.setTextColor(getColor(R.color.hud_text_muted));
        efficiencyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        container.addView(efficiencyView);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(8), 0, 0);

        if ("idle".equals(hudState)) {
            startButton = hudButton("開始配送", getColor(R.color.hud_action));
            startButton.setOnClickListener(view -> openEditor("start_delivery"));
            actions.addView(startButton);
        } else {
            completeButton = hudButton(lastLeg ? "完成配送" : "下一站", getColor(R.color.hud_action));
            completeButton.setOnClickListener(view -> {
                if (lastLeg && confirmLongPress) {
                    // 設定頁的「長按確認」要對 HUD 生效，否則騎車時單擊就把單完成。
                    view.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
                    android.widget.Toast.makeText(this, "長按「完成配送」才會完成", android.widget.Toast.LENGTH_SHORT).show();
                    return;
                }
                view.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
                pushAction(lastLeg ? "complete_delivery" : "next_leg");
            });
            completeButton.setOnLongClickListener(view -> {
                if (!lastLeg) {
                    return false;
                }
                view.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
                pushAction("complete_delivery");
                return true;
            });
            actions.addView(completeButton);

            addOnButton = hudButton("加單", getColor(R.color.hud_secondary));
            addOnButton.setOnClickListener(view -> openEditor("add_on"));
            actions.addView(addOnButton);
        }

        container.addView(actions);
        attachDrag(container);
        return container;
    }

    private Button hudButton(String text, int color) {
        Button button = new Button(this);
        button.setText(text);
        button.setAllCaps(false);
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        button.setTextColor(Color.WHITE);
        button.setTypeface(button.getTypeface(), android.graphics.Typeface.BOLD);
        int actionColor = getColor(R.color.hud_action);
        int pressedColor = getColor(color == actionColor ? R.color.hud_action_pressed : R.color.hud_secondary_pressed);
        android.graphics.drawable.StateListDrawable background = new android.graphics.drawable.StateListDrawable();
        background.addState(new int[]{android.R.attr.state_pressed, android.R.attr.state_selected},
                rounded(getColor(R.color.hud_action_pressed), 12f, 0));
        background.addState(new int[]{android.R.attr.state_pressed}, rounded(pressedColor, 12f, 0));
        background.addState(new int[]{android.R.attr.state_selected}, rounded(actionColor, 12f, 0));
        boolean isSecondary = color != getColor(R.color.hud_action);
        background.addState(new int[]{}, rounded(color, 12f, isSecondary ? getColor(R.color.hud_outline_strong) : 0));
        button.setBackground(background);
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(48), 1f);
        params.setMargins(dp(3), 0, dp(3), 0);
        button.setLayoutParams(params);
        return button;
    }

    private void attachDrag(View view) {
        view.setOnTouchListener(new View.OnTouchListener() {
            private int startX;
            private int startY;
            private float touchX;
            private float touchY;

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                WindowManager.LayoutParams params = (WindowManager.LayoutParams) v.getLayoutParams();
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = params.x;
                        startY = params.y;
                        touchX = event.getRawX();
                        touchY = event.getRawY();
                        return false;
                    case MotionEvent.ACTION_MOVE:
                        int dx = (int) (event.getRawX() - touchX);
                        int dy = (int) (event.getRawY() - touchY);
                        if (Math.abs(dx) > dp(6) || Math.abs(dy) > dp(6)) {
                            params.x = startX + dx;
                            params.y = startY + dy;
                            clampToScreen(v, params);
                            try {
                                windowManager.updateViewLayout(v, params);
                            } catch (Exception ignored) {
                            }
                            return true;
                        }
                        return false;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        getSharedPreferences(HUD_PREFS, MODE_PRIVATE).edit()
                                .putInt(PREF_X, params.x)
                                .putInt(PREF_Y, params.y)
                                .apply();
                    default:
                        return false;
                }
            }
        });
    }

    /* ---------------------------------------------------------------- */
    /* 輸入編輯器（開始配送 / 加單）                                      */
    /* ---------------------------------------------------------------- */

    /** HUD 只能待在螢幕內，避免被拖出去就再也點不到。 */
    private void clampToScreen(View view, WindowManager.LayoutParams params) {
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        int width = view.getWidth() > 0 ? view.getWidth() : dp(200);
        int height = view.getHeight() > 0 ? view.getHeight() : dp(120);
        int maxX = Math.max(0, metrics.widthPixels - width);
        int maxY = Math.max(0, metrics.heightPixels - height);
        params.x = Math.max(0, Math.min(maxX, params.x));
        params.y = Math.max(0, Math.min(maxY, params.y));
    }

    /** 螢幕開啟 / 解鎖 / 旋轉後把 HUD 重新掛回最上層（避免被其他懸浮窗或系統 UI 壓住）。 */
    private void registerScreenReceiver() {
        if (screenReceiver != null) {
            return;
        }
        screenReceiver = new android.content.BroadcastReceiver() {
            @Override
            public void onReceive(android.content.Context context, Intent intent) {
                String actionName = intent == null ? null : intent.getAction();
                if (Intent.ACTION_SCREEN_ON.equals(actionName)
                        || Intent.ACTION_USER_PRESENT.equals(actionName)
                        || Intent.ACTION_CONFIGURATION_CHANGED.equals(actionName)) {
                    reattachOverlay();
                }
            }
        };
        android.content.IntentFilter filter = new android.content.IntentFilter();
        filter.addAction(Intent.ACTION_SCREEN_ON);
        filter.addAction(Intent.ACTION_USER_PRESENT);
        filter.addAction(Intent.ACTION_CONFIGURATION_CHANGED);
        try {
            registerReceiver(screenReceiver, filter);
        } catch (Exception error) {
            Log.w(TAG, "could not register screen receiver", error);
            screenReceiver = null;
        }
    }

    private void unregisterScreenReceiver() {
        if (screenReceiver == null) {
            return;
        }
        try {
            unregisterReceiver(screenReceiver);
        } catch (Exception ignored) {
        }
        screenReceiver = null;
    }

    private void reattachOverlay() {
        if (overlayView == null) {
            return;
        }
        try {
            windowManager.removeView(overlayView);
        } catch (Exception ignored) {
        }
        overlayView = null;
        renderedMode = null;
        renderedState = null;
        showOverlay();
    }

    /** HUD 被其他 App 或系統視窗壓住時，自我修復（重新掛回最上層）。 */
    private final android.os.Handler mainHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private long lastReattachAt = 0;
    private final Runnable overlayHealthCheck = new Runnable() {
        @Override
        public void run() {
            if (overlayView != null) {
                boolean shown = overlayView.isShown();
                boolean cooledDown = System.currentTimeMillis() - lastReattachAt > 10000;
                if (!shown && cooledDown) {
                    Log.w(TAG, "overlay not visible -> reattach to top");
                    lastReattachAt = System.currentTimeMillis();
                    reattachOverlay();
                }
            }
            mainHandler.postDelayed(this, 3000);
        }
    };

    private String friendlyActionLabel(String action) {
        if (action == null) {
            return "動作";
        }
        if (action.startsWith("start_delivery")) {
            return "開始配送";
        }
        if (action.startsWith("add_on")) {
            return "加單";
        }
        if (action.startsWith("next_leg")) {
            return "下一站";
        }
        if (action.startsWith("complete_delivery")) {
            return "完成配送";
        }
        return action;
    }

    private void openEditor(String kind) {
        pendingActionKind = kind;
        removeEditor();

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(12), dp(12), dp(12), dp(12));
        panel.setBackground(rounded(getColor(R.color.hud_surface), 18f, getColor(R.color.hud_outline)));

        TextView label = new TextView(this);
        label.setText("start_delivery".equals(kind) ? "輸入總金額與單數" : "輸入夾單金額與單數");
        label.setTextColor(Color.WHITE);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        panel.addView(label);

        EditText fee = new EditText(this);
        fee.setHint("金額");
        fee.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        fee.setTextColor(Color.WHITE);
        fee.setHintTextColor(getColor(R.color.hud_text_muted));
        int highlight = getColor(R.color.hud_highlight);
        fee.setBackgroundTintList(new android.content.res.ColorStateList(
                new int[][]{new int[]{android.R.attr.state_focused}, new int[]{}},
                new int[]{highlight, getColor(R.color.hud_outline)}));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && fee.getTextCursorDrawable() != null) {
            android.graphics.drawable.Drawable cursor = fee.getTextCursorDrawable().mutate();
            cursor.setTint(highlight);
            fee.setTextCursorDrawable(cursor);
        }

        panel.addView(fee);

        final int[] count = {1};
        // 逐單金額：夾單／疊單常是不同金額（53.09、61.26），所以要能一單一單輸入。
        final String[] orderAmounts = {"", "", ""};
        final int[] editingIndex = {0};
        TextView targetLabel = new TextView(this);
        targetLabel.setTextColor(getColor(R.color.hud_highlight));
        targetLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        targetLabel.setPadding(0, dp(6), 0, 0);
        targetLabel.setText("正在輸入：第 1 單");

        Button[] countButtons = new Button[3];
        LinearLayout countRow = new LinearLayout(this);
        countRow.setOrientation(LinearLayout.HORIZONTAL);

        // 切換正在編輯的單（會先存回目前這單的金額）。
        Runnable[] switchTo = new Runnable[1];
        LinearLayout[] slotsRowRef = new LinearLayout[1];
        Runnable[] refreshSlots = new Runnable[1];
        refreshSlots[0] = () -> {
            if (slotsRowRef[0] != null) {
                for (int i = 0; i < orderAmounts.length; i++) {
                    View child = slotsRowRef[0].getChildAt(i);
                    if (child instanceof Button) {
                        Button slotButton = (Button) child;
                        String shown = orderAmounts[i] == null || orderAmounts[i].isEmpty() ? "--" : orderAmounts[i];
                        slotButton.setText("第" + (i + 1) + "單 " + shown);
                        slotButton.setSelected(i == editingIndex[0] && i < count[0]);
                        slotButton.setVisibility(i < count[0] ? View.VISIBLE : View.GONE);
                    }
                }
            }
            targetLabel.setText("正在輸入：第 " + (editingIndex[0] + 1) + " 單");
        };

        for (int index = 1; index <= 3; index++) {
            final int value = index;
            Button countButton = hudButton(value + " 單", getColor(R.color.hud_secondary));
            countButton.setSelected(value == count[0]);
            countButtons[value - 1] = countButton;
            countButton.setOnClickListener(view -> {
                orderAmounts[editingIndex[0]] = fee.getText().toString().trim();
                countButtons[count[0] - 1].setSelected(false);
                count[0] = value;
                countButton.setSelected(true);
                if (editingIndex[0] >= count[0]) {
                    editingIndex[0] = 0;
                }
                fee.setText(orderAmounts[editingIndex[0]] == null ? "" : orderAmounts[editingIndex[0]]);
                refreshSlots[0].run();
            });
            countRow.addView(countButton);
        }
        panel.addView(countRow);

        LinearLayout slotsRow = new LinearLayout(this);
        slotsRow.setOrientation(LinearLayout.HORIZONTAL);
        slotsRow.setPadding(0, dp(4), 0, 0);
        slotsRowRef[0] = slotsRow;
        for (int index = 0; index < 3; index++) {
            final int slot = index;
            Button slotButton = hudButton("第" + (index + 1) + "單 --", getColor(R.color.hud_secondary));
            LinearLayout.LayoutParams slotParams = (LinearLayout.LayoutParams) slotButton.getLayoutParams();
            slotParams.height = dp(40);
            slotButton.setLayoutParams(slotParams);
            slotButton.setOnClickListener(view -> {
                orderAmounts[editingIndex[0]] = fee.getText().toString().trim();
                editingIndex[0] = Math.min(slot, count[0] - 1);
                fee.setText(orderAmounts[editingIndex[0]] == null ? "" : orderAmounts[editingIndex[0]]);
                fee.setSelection(fee.getText().length());
                refreshSlots[0].run();
            });
            slotsRow.addView(slotButton);
        }
        refreshSlots[0].run();
        panel.addView(targetLabel);
        panel.addView(slotsRow);

        // 懸浮窗叫不出系統鍵盤（實測 mInputShown=false），所以輸入只能靠這組最小數字鍵。
        String[][] keypad = {{"1", "2", "3"}, {"4", "5", "6"}, {"7", "8", "9"}, {".", "0", "⌫"}};
        for (String[] rowKeys : keypad) {
            LinearLayout keyRow = new LinearLayout(this);
            keyRow.setOrientation(LinearLayout.HORIZONTAL);
            keyRow.setPadding(0, dp(4), 0, 0);
            for (String keyText : rowKeys) {
                Button keyButton = hudButton(keyText, getColor(R.color.hud_secondary));
                LinearLayout.LayoutParams keyParams = (LinearLayout.LayoutParams) keyButton.getLayoutParams();
                keyParams.height = dp(44);
                keyButton.setLayoutParams(keyParams);
                keyButton.setOnClickListener(v -> {
                    String current = fee.getText().toString();
                    if ("⌫".equals(keyText)) {
                        if (!current.isEmpty()) {
                            fee.setText(current.substring(0, current.length() - 1));
                        }
                    } else if (".".equals(keyText)) {
                        if (!current.contains(".")) {
                            fee.setText(current + ".");
                        }
                    } else {
                        fee.setText(current + keyText);
                    }
                    fee.setSelection(fee.getText().length());
                });
                keyRow.addView(keyButton);
            }
            panel.addView(keyRow);
        }


        LinearLayout confirmRow = new LinearLayout(this);
        confirmRow.setOrientation(LinearLayout.HORIZONTAL);
        confirmRow.setPadding(0, dp(6), 0, 0);
        Button confirm = hudButton("確認", getColor(R.color.hud_action));
        confirm.setOnClickListener(view -> {
            orderAmounts[editingIndex[0]] = fee.getText().toString().trim();
            StringBuilder amountsBuilder = new StringBuilder();
            for (int slot = 0; slot < count[0]; slot++) {
                String part = orderAmounts[slot] == null ? "" : orderAmounts[slot].trim();
                double parsed = 0;
                try {
                    parsed = Double.parseDouble(part);
                } catch (Exception ignored) {
                }
                if (part.isEmpty() || parsed <= 0) {
                    // 逐單金額沒填完就不送出，避免「按了卻沒寫入」。
                    label.setText("請輸入第 " + (slot + 1) + " 單的金額");
                    label.setTextColor(getColor(R.color.hud_highlight));
                    editingIndex[0] = slot;
                    fee.setText(part);
                    fee.requestFocus();
                    refreshSlots[0].run();
                    return;
                }
                if (amountsBuilder.length() > 0) {
                    amountsBuilder.append("+");
                }
                amountsBuilder.append(part);
            }
            String amount = amountsBuilder.toString();
            Log.i(TAG, "editor confirm kind=" + kind + " amounts=" + amount + " count=" + count[0]);
            pushAction(kind + ":" + amount + "|" + count[0]);
            removeEditor();
            hideIme();
        });
        Button cancel = hudButton("取消", getColor(R.color.hud_secondary));
        cancel.setOnClickListener(view -> {
            removeEditor();
            hideIme();
        });
        confirmRow.addView(cancel);
        confirmRow.addView(confirm);
        panel.addView(confirmRow);

        editorView = panel;
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                Math.max(dp(240), dp(widthDp)),
                android.view.ViewGroup.LayoutParams.WRAP_CONTENT,
                Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                        ? WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
                        : WindowManager.LayoutParams.TYPE_PHONE,
                WindowManager.LayoutParams.FLAG_NOT_TOUCH_MODAL,
                PixelFormat.TRANSLUCENT
        );
        params.gravity = Gravity.CENTER;
        try {
            windowManager.addView(editorView, params);
            fee.requestFocus();
            showIme(fee);
        } catch (Exception error) {
            Log.e(TAG, "editor addView failed", error);
        }
    }

    private void removeEditor() {
        if (editorView != null) {
            try {
                windowManager.removeView(editorView);
            } catch (Exception ignored) {
            }
            editorView = null;
        }
    }

    private void showIme(View view) {
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null) {
            manager.showSoftInput(view, InputMethodManager.SHOW_IMPLICIT);
        }
    }

    private void hideIme() {
        InputMethodManager manager = (InputMethodManager) getSystemService(Context.INPUT_METHOD_SERVICE);
        if (manager != null && editorView != null) {
            manager.hideSoftInputFromWindow(editorView.getWindowToken(), 0);
        }
    }

    private void bringAppToFront() {
        Intent intent = new Intent(this, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
        try {
            startActivity(intent);
        } catch (Exception error) {
            Log.e(TAG, "bringAppToFront failed", error);
        }
    }

    private String formatDecimal(double value) {
        return String.format(Locale.US, "%.2f", value);
    }
}