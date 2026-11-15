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

    public static final String ACTION_SHOW = "com.deliveryassistant.app.HUD_SHOW";
    public static final String ACTION_UPDATE = "com.deliveryassistant.app.HUD_UPDATE";
    public static final String ACTION_HIDE = "com.deliveryassistant.app.HUD_HIDE";
    public static final String EXTRA_PAYLOAD = "payload";
    public static final String BROADCAST_EVENT = "com.deliveryassistant.app.HUD_EVENT";

    private static final String CHANNEL_ID = "hud_overlay";
    private static final int NOTIFICATION_ID = 2201;

    private static final Deque<String> ACTIONS = new ArrayDeque<>();
    private static volatile int uiAppliedSeq = 0;
    private static volatile long lastPayloadAt = 0L;

    public static synchronized String consumeAction() {
        String action = ACTIONS.pollFirst();
        return action == null ? "" : action;
    }

    /**
     * 測試/自動化入口：把動作直接放進佇列（等價於使用者按了 HUD 按鈕）。
     * 用法：`adb shell am start -n com.deliveryassistant.app/.MainActivity --es dispatchAction "start_delivery:105|2"`
     * 目的是讓回歸測試不必依賴覆蓋層的像素座標；正常使用不會用到。
     */
    public static void enqueueExternalAction(String action) {
        Log.i(TAG, "enqueueExternalAction " + action);
        pushAction(action);
    }

    private static synchronized void pushAction(String action) {
        if (action == null || action.isEmpty()) {
            return;
        }
        Log.i(TAG, "pushAction " + action + " queueBefore=" + ACTIONS.size());
        ACTIONS.addLast(action);
        // 避免 JS 長時間沒輪詢時無限成長。
        while (ACTIONS.size() > 32) {
            ACTIONS.pollFirst();
        }
    }

    public static String diagnosticsJson() {
        JSONObject json = new JSONObject();
        try {
            json.put("nativeAppliedSeq", uiAppliedSeq);
            json.put("queuedActions", ACTIONS.size());
            json.put("lastPayloadAt", lastPayloadAt);
        } catch (Exception ignored) {
        }
        return json.toString();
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
    private Button nextButton;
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

    private View editorView;
    private String pendingActionKind = "";

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        createNotificationChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.i(TAG, "onStartCommand action=" + (intent == null ? "null" : intent.getAction()) + " canDraw=" + canDrawOverlay());
        startForegroundCompat();

        if (intent != null) {
            String action = intent.getAction();
            String payload = intent.getStringExtra(EXTRA_PAYLOAD);
            if (ACTION_SHOW.equals(action)) {
                applyPayload(payload);
                showOverlay();
            } else if (ACTION_UPDATE.equals(action)) {
                applyPayload(payload);
                if (overlayView == null) {
                    showOverlay();
                } else {
                    renderPayload();
                }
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
            // 自動精簡判定：從完整被切成精簡才算「自動」，使用者手動選精簡不算。
            if ("simple".equals(nextMode) && "full".equals(currentMode)) {
                autoSimplified = true;
            }
            if ("full".equals(nextMode)) {
                autoSimplified = false;
            }
            currentMode = nextMode;
            hudState = json.optString("hudState", hudState);
            sizePercent = json.optInt("hudSizePercent", sizePercent);
            widthDp = json.optInt("hudWidthDp", widthDp);
            heightDp = json.optInt("hudHeightDp", heightDp);
            lastLeg = json.optBoolean("isLastLeg", lastLeg);
            uiAppliedSeq = json.optInt("hudPayloadSeq", uiAppliedSeq);
            lastPayloadAt = System.currentTimeMillis();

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
                efficiencyView.setText("每分 $" + time + " ｜ 每km $" + distance);
            }
            if (distanceView != null) {
                String km = json.optString("distanceKm", "0.0");
                String est = json.optString("estimatedKmText", "--");
                distanceView.setText("里程 " + km + "km ｜ 預估 " + est + "km");
            }
            if (completeButton != null) {
                completeButton.setText(lastLeg ? "完成" : "下一站");
            }
        } catch (Exception error) {
            Log.e(TAG, "bad payload", error);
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
        params.x = dp(12);
        params.y = dp(120);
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
            renderPayload();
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
        } catch (Exception error) {
            Log.e(TAG, "addView failed", error);
        }
        renderPayload();
    }

    private int ViewGroupHeightWrap() {
        return android.view.ViewGroup.LayoutParams.WRAP_CONTENT;
    }

    private void renderPayload() {
        if (overlayView == null) {
            return;
        }
        if ("simple".equals(currentMode) && !(overlayView instanceof TextView)) {
            showOverlay();
        } else if ("full".equals(currentMode) && overlayView instanceof TextView) {
            showOverlay();
        }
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
        oval.setColor(Color.parseColor("#DE0063"));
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
        nextButton = null;
        completeButton = null;
        addOnButton = null;
        return circle;
    }

    private View buildFullView() {
        container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(12), dp(10), dp(12), dp(10));
        container.setBackground(rounded(Color.parseColor("#CC191C21"), 18f, Color.parseColor("#33FFFFFF")));

        TextView title = new TextView(this);
        title.setText("接單輔助程式 HUD");
        title.setTextColor(Color.parseColor("#B3FFFFFF"));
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
        orderView.setTextColor(Color.parseColor("#FF4D94"));
        orderView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        container.addView(orderView);

        distanceView = new TextView(this);
        distanceView.setText("里程 --");
        distanceView.setTextColor(Color.parseColor("#CCFFFFFF"));
        distanceView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        container.addView(distanceView);

        efficiencyView = new TextView(this);
        efficiencyView.setText("--");
        efficiencyView.setTextColor(Color.parseColor("#CCFFFFFF"));
        efficiencyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        container.addView(efficiencyView);

        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(8), 0, 0);

        if ("idle".equals(hudState)) {
            startButton = hudButton("開始配送", Color.parseColor("#DE0063"));
            startButton.setOnClickListener(view -> openEditor("start_delivery"));
            actions.addView(startButton);
        } else {
            nextButton = hudButton("下一站", Color.parseColor("#3B82F6"));
            nextButton.setOnClickListener(view -> pushAction("next_leg"));
            actions.addView(nextButton);

            completeButton = hudButton(lastLeg ? "完成" : "下一站", Color.parseColor("#10B981"));
            completeButton.setOnClickListener(view -> pushAction("complete_delivery"));
            actions.addView(completeButton);

            addOnButton = hudButton("加單", Color.parseColor("#F59E0B"));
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
        button.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        button.setTextColor(Color.WHITE);
        button.setBackground(rounded(color, 12f, 0));
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0, dp(38), 1f);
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
                            try {
                                windowManager.updateViewLayout(v, params);
                            } catch (Exception ignored) {
                            }
                            return true;
                        }
                        return false;
                    default:
                        return false;
                }
            }
        });
    }

    /* ---------------------------------------------------------------- */
    /* 輸入編輯器（開始配送 / 加單）                                      */
    /* ---------------------------------------------------------------- */

    private void openEditor(String kind) {
        pendingActionKind = kind;
        removeEditor();

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(12), dp(12), dp(12), dp(12));
        panel.setBackground(rounded(Color.parseColor("#F2191C21"), 18f, Color.parseColor("#55FFFFFF")));

        TextView label = new TextView(this);
        label.setText("start_delivery".equals(kind) ? "輸入總金額與單數" : "輸入夾單金額與單數");
        label.setTextColor(Color.WHITE);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        panel.addView(label);

        EditText fee = new EditText(this);
        fee.setHint("金額");
        fee.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        fee.setTextColor(Color.WHITE);
        fee.setHintTextColor(Color.parseColor("#80FFFFFF"));
        panel.addView(fee);

        final int[] count = {1};
        LinearLayout countRow = new LinearLayout(this);
        countRow.setOrientation(LinearLayout.HORIZONTAL);
        for (int index = 1; index <= 3; index++) {
            final int value = index;
            Button countButton = hudButton(value + " 單", Color.parseColor("#334155"));
            countButton.setOnClickListener(view -> count[0] = value);
            countRow.addView(countButton);
        }
        panel.addView(countRow);

        LinearLayout confirmRow = new LinearLayout(this);
        confirmRow.setOrientation(LinearLayout.HORIZONTAL);
        Button confirm = hudButton("確認", Color.parseColor("#10B981"));
        confirm.setOnClickListener(view -> {
            String amount = fee.getText().toString().trim();
            if (amount.isEmpty()) {
                amount = "0";
            }
            Log.i(TAG, "editor confirm kind=" + kind + " amount=" + amount + " count=" + count[0]);
            pushAction(kind + ":" + amount + "|" + count[0]);
            removeEditor();
            hideIme();
        });
        Button cancel = hudButton("取消", Color.parseColor("#475569"));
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
