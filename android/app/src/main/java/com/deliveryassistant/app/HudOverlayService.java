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
import android.os.SystemClock;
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
    private static final String HUD_DRAFT_PREFS = "hud_editor_drafts";
    private static final String PREF_X = "posX";
    private static final String PREF_Y = "posY";
    private static final String PREF_DOCK_SIDE = "dockSide";
    private static final int IDLE_HUD_SIZE_DP = 48;

    public static final String ACTION_SHOW = "com.deliveryassistant.app.HUD_SHOW";
    public static final String ACTION_UPDATE = "com.deliveryassistant.app.HUD_UPDATE";
    public static final String ACTION_HIDE = "com.deliveryassistant.app.HUD_HIDE";
    /** 除錯／自動化用：把 HUD 與按鈕的螢幕座標寫進 logcat（tag=HUD_BOUNDS）。 */
    public static final String ACTION_DUMP_BOUNDS = "com.deliveryassistant.app.HUD_DUMP_BOUNDS";
    /** 前端取消跑單時通知 HUD：原生狀態已歸零，畫面要回待命。 */
    public static final String ACTION_ENGINE_RESET = "com.deliveryassistant.app.HUD_ENGINE_RESET";
    /** 前端透過 sync_state 更新訂單狀態（如先送第 2、3 單或切換焦點）後，立即重讀 SQLite 刷新 HUD。 */
    public static final String ACTION_ENGINE_SYNC = "com.deliveryassistant.app.HUD_ENGINE_SYNC";
    public static final String EXTRA_PAYLOAD = "payload";
    public static final String BROADCAST_EVENT = "com.deliveryassistant.app.HUD_EVENT";

    private static final String CHANNEL_ID = "hud_overlay";
    private static final int NOTIFICATION_ID = 2201;

    private static final Deque<JSONObject> ACTIONS = new ArrayDeque<>();
    private static final Deque<String> RECENT_ACTIONS = new ArrayDeque<>();
    private static volatile int uiAppliedSeq = 0;
    private static volatile long lastPayloadAt = 0L;
    /**
     * 服務是否真的已經進入前景狀態。
     * startForegroundService() 之後、startForeground() 之前若呼叫 stopService()，
     * 系統會丟 ForegroundServiceDidNotStartInTimeException 讓整個 App 崩潰（實測）。
     */
    public static volatile boolean running = false;
    /**
     * 主程式（WebView）超過這個時間沒有送新 payload，就判定「App 被系統凍結／休眠」。
     * 實測：Android 會把背景 App（含 WebView 的 JS 計時器）凍結，HUD 按了會排隊但沒人處理，
     * 使用者看到的現象就是「HUD 當機、回主頁才恢復」。
     */
    private static final long STALE_PAYLOAD_MS = 20_000L;
    /** 拖曳放手後的收合寬限期：dock 側重送的陳舊 autoSimplified=true 在此窗口內不收合 drawer。 */
    private static final long DRAG_COLLAPSE_GRACE_MS = 5_000L;

    public static synchronized JSONObject consumeAction() {
        JSONObject action = ACTIONS.pollFirst();
        if (action != null) Log.i(TAG, "consumeHudAction -> [" + action.optString("action") + "]");
        return action;
    }

    public static JSONObject getEditorDraft(Context context, String kind) {
        String key = editorDraftKey(kind);
        if (key == null) return new JSONObject();
        String raw = context.getSharedPreferences(HUD_DRAFT_PREFS, MODE_PRIVATE).getString(key, "");
        try {
            return raw.isEmpty() ? new JSONObject() : new JSONObject(raw);
        } catch (org.json.JSONException error) {
            Log.w(TAG, "invalid saved editor draft", error);
            return new JSONObject();
        }
    }

    public static void saveEditorDraft(Context context, JSONObject draft) {
        if (draft == null) return;
        String key = editorDraftKey(draft.optString("kind", ""));
        if (key == null) return;
        context.getSharedPreferences(HUD_DRAFT_PREFS, MODE_PRIVATE)
                .edit()
                .putString(key, draft.toString())
                .apply();
    }

    public static void clearEditorDraft(Context context, String kind) {
        String key = editorDraftKey(kind);
        if (key != null) {
            context.getSharedPreferences(HUD_DRAFT_PREFS, MODE_PRIVATE).edit().remove(key).apply();
        }
    }

    private static String editorDraftKey(String kind) {
        if ("start_delivery".equals(kind)) return "start";
        if ("add_on".equals(kind)) return "add_on";
        return null;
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
            // 時戳：WebView 凍結時動作會積在佇列裡，太久才被取走就失去意義
            // （回前景時「自己跳一單」就是這個）。消費端會丟棄過期項目。
            item.put("at", System.currentTimeMillis());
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

    /** 完整版 HUD 右上角「首頁」：把主程式帶回前景（回前景後 JS 會自動收起 HUD）。 */
    private void openMainApp() {
        // 先收起編輯器：否則回主程式後再回到 HUD，畫面上會留著孤兒輸入框。
        removeEditor();
        try {
            Intent intent = new Intent(this, MainActivity.class);
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            startActivity(intent);
            Log.i(TAG, "openMainApp: MainActivity brought to front");
        } catch (Exception error) {
            Log.w(TAG, "openMainApp failed", error);
        }
    }
    /** 主程式是否已經很久沒送 payload（背景被凍結的判斷）。 */
    private boolean isPayloadStale() {
        return lastPayloadAt > 0 && System.currentTimeMillis() - lastPayloadAt > STALE_PAYLOAD_MS;
    }
    private final android.os.Handler heartbeatHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable heartbeat = new Runnable() {
        @Override
        public void run() {
            /*
             * 只有在退回舊雙軌（engineFirst=false）時才需要叫醒 JS。
             * engineFirst 時配送狀態由 DeliveryEngine 決定，WebView 睡著不影響 HUD。
             */
            if (!engineFirst) {
                Intent nudge = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
                nudge.putExtra("type", "heartbeat");
                sendBroadcast(nudge);
            }
            heartbeatHandler.postDelayed(this, 10_000L);
        }
    };
    /**
     * 把 HUD 與各顆按鈕的螢幕座標輸出成 JSON（tag=HUD_BOUNDS）。
     * 為什麼需要：TYPE_APPLICATION_OVERLAY 的視窗不會出現在 uiautomator dump 裡，
     * 自動化測試只能「由原生告訴測試程式按鈕在哪」，再用 adb input tap 去打。
     */
    private void dumpBounds() {
        try {
            org.json.JSONObject result = new org.json.JSONObject();
            if (overlayView != null) {
                int[] root = new int[2];
                overlayView.getLocationOnScreen(root);
                result.put("rootX", root[0]);
                result.put("rootY", root[1]);
                result.put("rootW", overlayView.getWidth());
                result.put("rootH", overlayView.getHeight());
                result.put("mode", currentMode);
                result.put("state", hudState);
                result.put("presentation", effectivePresentation());
                result.put("nextButton", rectOf(completeButton != null ? completeButton : miniActionBtn));
                result.put("addOnButton", rectOf(addOnButton != null ? addOnButton : miniAddBtn));
                result.put("startButton", rectOf(startButton));
                result.put("peekButton", rectOf(peekRootView != null ? peekRootView : miniPeekBtn));
                result.put("collapseButton", rectOf(drawerCollapseBtn));
                if (!drawerOrderDeliverBtns.isEmpty()) {
                    org.json.JSONArray deliverArr = new org.json.JSONArray();
                    for (int i = 0; i < drawerOrderDeliverBtns.size(); i += 1) {
                        TextView btn = drawerOrderDeliverBtns.get(i);
                        org.json.JSONObject r = rectOf(btn);
                        if (r != null) {
                            int ordIdx = btn.getTag() instanceof Integer ? (Integer) btn.getTag() : i;
                            r.put("index", ordIdx);
                            r.put("enabled", btn.isEnabled());
                            deliverArr.put(r);
                        }
                    }
                    result.put("orderDeliverButtons", deliverArr);
                }
            }
            if (editorView != null) {
                result.put("editorOpen", true);
                result.put("editorConfirm", rectOf(editorConfirmBtn));
                result.put("editorPrevPage", rectOf(editorPrevPageBtn));
                result.put("editorNextPage", rectOf(editorNextPageBtn));
                result.put("editorPage", editorPresetPage + 1);
                result.put("editorPageCount", editorPresetPageCount);
                if (!editorPresetButtons.isEmpty()) {
                    org.json.JSONArray presetArr = new org.json.JSONArray();
                    for (int i = 0; i < editorPresetButtons.size(); i += 1) {
                        org.json.JSONObject rect = rectOf(editorPresetButtons.get(i));
                        if (rect == null) continue;
                        rect.put("index", i);
                        rect.put("text", editorPresetButtons.get(i).getText().toString());
                        presetArr.put(rect);
                    }
                    result.put("editorPresets", presetArr);
                }
            }
            Log.i("HUD_BOUNDS", result.toString());
        } catch (Exception error) {
            Log.w(TAG, "dumpBounds failed", error);
        }
    }

    /** 取得某顆按鈕在螢幕上的矩形（x,y,w,h）；不存在回 null。 */
    private org.json.JSONObject rectOf(View view) {
        if (view == null || view.getVisibility() != View.VISIBLE) return null;
        try {
            int[] location = new int[2];
            view.getLocationOnScreen(location);
            org.json.JSONObject rect = new org.json.JSONObject();
            rect.put("x", location[0]);
            rect.put("y", location[1]);
            rect.put("w", view.getWidth());
            rect.put("h", view.getHeight());
            rect.put("cx", location[0] + view.getWidth() / 2);
            rect.put("cy", location[1] + view.getHeight() / 2);
            return rect;
        } catch (Exception error) {
            return null;
        }
    }

    /** 徹底清空顯示層與草稿欄位回待機狀態（完成配送與取消重置共用，杜絕舊數值殘留）。 */
    private void resetDisplayToIdle() {
        hudState = "idle";
        nativeLegText = "";
        nativeLegEstimateText = "";
        legEstMinutes = 0;
        legModelMinutes = 0;
        legP80Minutes = 0;
        legP90Minutes = 0;
        legEstSource = "history";
        legAcceptedAtMs = 0;
        runStartedAtMs = 0;
        activeOrderId = "";
        optimisticRunning = false;
        optimisticLeg = 0;
        optimisticTotal = 0;
        pendingSync = false;
        pendingActionAt = 0;
        lastLeg = false;
        activeLegZeroBased = 0;
        hudPresentation = "mini";
        lastEngineOrders.clear();
        editorPrefillAmount = "";
        editorPrefillMinutes = "";
        editorPrefillCount = 1;
        engineIdleSinceMs = System.currentTimeMillis();
        try {
            displayPayload.put("hudState", "idle");
            displayPayload.put("orderText", "待命");
            displayPayload.put("legText", "");
            displayPayload.put("legFeeText", "");
            displayPayload.put("legActualText", "");
            displayPayload.put("legElapsedText", "");
            displayPayload.put("legEstimateText", "");
            displayPayload.put("legEstSource", "history");
            displayPayload.put("feeText", "--");
            displayPayload.put("feeValue", 0d);
            displayPayload.put("projectedTotalSeconds", 0);
            displayPayload.put("runElapsedSeconds", 0L);
            displayPayload.put("runTime", "00:00");
            displayPayload.put("runTotalText", "");
            displayPayload.put("timeEfficiency", "--");
            displayPayload.put("distanceEfficiency", "--");
            displayPayload.put("isLastLeg", false);
        } catch (org.json.JSONException ignored) {
        }
    }

    /** 把引擎快照寫回顯示層（引擎是唯一真相，前端 payload 只補裝飾欄位）。 */
    private void applyEngineSnapshotToDisplay(DeliveryEngine.Snapshot snapshot) {
        if (snapshot == null) return;
        try {
            boolean running = "running".equals(snapshot.appState) && !snapshot.orders.isEmpty();
            if (!running) {
                resetDisplayToIdle();
                displayPayload.put("revision", snapshot.revision);
                return;
            }
            hudState = "running";
            idleExpanded = false;
            optimisticRunning = true;
            lastEngineOrders.clear();
            lastEngineOrders.addAll(snapshot.orders);
            optimisticTotal = Math.max(1, snapshot.orders.size());
            int remaining = snapshot.remainingCount();
            activeLegZeroBased = Math.max(0, Math.min(optimisticTotal - 1, snapshot.currentLeg));
            optimisticLeg = activeLegZeroBased + 1;
            lastLeg = remaining <= 1;
            DeliveryEngine.OrderSnapshot active = snapshot.activeOrder();
            if (active != null) {
                for (int i = 0; i < snapshot.orders.size(); i += 1) {
                    if (active.id != null && active.id.equals(snapshot.orders.get(i).id)) {
                        activeLegZeroBased = i;
                        optimisticLeg = i + 1;
                        break;
                    }
                }
            }
            runStartedAtMs = snapshot.runStartedAt > 0 ? snapshot.runStartedAt
                    : (active != null ? active.acceptedAt : runStartedAtMs);
            if (active != null) {
                activeOrderId = active.id == null ? "" : active.id;
                legAcceptedAtMs = active.acceptedAt;
                legEstMinutes = active.estMinutes;
                legEstSource = DeliveryEngine.normalizeEstimateSource(active.estTimeSource);
                nativeLegText = optimisticTotal > 1
                        ? "第 " + optimisticLeg + " / " + optimisticTotal + " 單（剩 " + remaining + " 單）"
                        : "第 " + optimisticLeg + " / " + optimisticTotal + " 單";
            }
            displayPayload.put("hudState", hudState);
            displayPayload.put("orderText", optimisticLeg + "/" + optimisticTotal);
            displayPayload.put("legText", nativeLegText);
            displayPayload.put("legEstSource", legEstSource);
            displayPayload.put("isLastLeg", lastLeg);
            displayPayload.put("feeValue", snapshot.totalFee);
            displayPayload.put("projectedTotalSeconds", snapshot.plannedMinutes * 60);
            displayPayload.put("revision", snapshot.revision);
            if (active != null) {
                displayPayload.put("legFeeText", String.format(Locale.US, "$%.2f", active.fee));
                displayPayload.put("legActualText", String.format(Locale.US, "$%.2f", active.legalMinimum));
            }
            engineIdleSinceMs = 0;
        } catch (org.json.JSONException error) {
            Log.w(TAG, "applyEngineSnapshot failed", error);
        }
    }

    /** 把引擎快照廣播給前端（React 只做顯示，不再自己記帳）。 */
    private void broadcastEngineSnapshot(DeliveryEngine.Snapshot snapshot) {
        if (snapshot == null) return;
        Intent event = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
        event.putExtra("type", "engineSnapshot");
        event.putExtra("payload", snapshot.toJson().toString());
        sendBroadcast(event);
    }

    /**
     * 執行一個配送命令並立刻刷新 HUD。
     * 這是「HUD 不依賴 WebView」的關鍵：即使 React 完全睡著，這裡照樣把狀態推進。
     */
    private boolean runEngineCommand(String action, org.json.JSONObject payload) {
        if (engine == null) engine = DeliveryEngine.get(this);
        String commandId = java.util.UUID.randomUUID().toString();
        DeliveryEngine.Result result = engine.execute(commandId, action, payload);
        Log.i(TAG, "engine " + action + " ok=" + result.ok + " duplicate=" + result.duplicate + " reason=" + result.reason);
        if (result.ok && result.snapshot != null) {
            applyEngineSnapshotToDisplay(result.snapshot);
            broadcastEngineSnapshot(result.snapshot);
            if ("summary".equals(result.snapshot.appState)) {
                mainHandler.postDelayed(this::resetCompletedRunForHud, 350L);
            }
            pendingSync = false;
            showOverlay();
            return true;
        } else {
            /*
             * 命令被拒（重複完成、狀態不符…）時一定要把按鈕還原。
             * 修正：DeliveryEngine.Result.reject 也會帶回非 null snapshot，必須檢查 result.ok。
             */
            Log.w(TAG, "engine " + action + " rejected: " + result.reason);
            if (completeButton != null) {
                completeButton.setEnabled(true);
                completeButton.setText(completeButtonLabel());
            }
            if (result.snapshot != null) {
                applyEngineSnapshotToDisplay(result.snapshot);
            }
            showOverlay();
            return false;
        }
    }

    private void resetCompletedRunForHud() {
        if (engine == null) engine = DeliveryEngine.get(this);
        DeliveryEngine.Snapshot current = engine.snapshot();
        if (!"summary".equals(current.appState)) return;

        DeliveryEngine.Result reset = engine.reset(null, current.runStartedAt);
        if (!reset.ok || reset.snapshot == null) {
            Log.e(TAG, "could not return completed HUD run to idle: " + reset.reason);
            return;
        }
        applyEngineSnapshotToDisplay(reset.snapshot);
        broadcastEngineSnapshot(reset.snapshot);
        showOverlay();
    }

    private void pushAction(String action) {
        // 診斷用：logcat 可直接看到 HUD 送出什麼、當時認為第幾單／共幾單、是不是最後一單。
        Log.i(TAG, "pushAction action=" + action + " leg=" + optimisticLeg + "/" + optimisticTotal
                + " lastLeg=" + lastLeg + " orderId=" + activeOrderId);
        /*
         * 不再因為「主程式休眠」就自己把 App 叫回前景。
         * 使用者明確反映：點精簡泡泡、按加單都會被拉回主程式（＝跳走），很干擾。
         * 現在只顯示「⚠ 主程式休眠 / 佇列 N 筆」提示，想回主程式請按右上「首頁」。
         */
        if (isPayloadStale()) {
            Log.i(TAG, "pushAction: payload stale, action stays queued (no auto-jump)");
        }
        String pushHead = action.split(":", 2)[0];
        long nowMs = System.currentTimeMillis();
        if ((pushHead.equals("next_leg") || pushHead.equals("complete_delivery"))
                && pushHead.equals(lastPushHead) && nowMs - lastPushAt < 400L) {
            Log.i(TAG, "pushAction: debounce " + action);
            return;
        }
        lastPushHead = pushHead;
        lastPushAt = nowMs;
        JSONObject item = enqueueAction(action, null, activeOrderId);
        if (item == null) return;
        // A2-lite：先在原生端把「按下去之後應該長什麼樣」畫出來（不等 WebView），
        // 並在畫面上標「待同步」；等主程式真的套用後再以它的 payload 覆蓋。
        applyOptimisticState(action);
        Intent event = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
        event.putExtra("type", "actionQueued");
        event.putExtra("payload", item.toString());
        sendBroadcast(event);
        // 「填入了卻沒寫入」的防線：送出後 4 秒內若主程式沒有回報新序號，就明確警告。
        pendingActionAt = System.currentTimeMillis();
        pendingActionSeq = uiAppliedSeq;
        // 只回報「會改資料」的動作；換站/展開這種有原生即時回饋的就不再跳 Toast，避免一直擋畫面。
        boolean quietAction = action.startsWith("next_leg") || action.startsWith("expand_full_hud");
        if (!quietAction) {
            android.widget.Toast.makeText(this, "已送出：" + friendlyActionLabel(action), android.widget.Toast.LENGTH_SHORT).show();
        }
        mainHandler.postDelayed(() -> {
            if (uiAppliedSeq <= pendingActionSeq && pendingActionAt > 0) {
                android.widget.Toast.makeText(this, "主程式尚未回應，請確認 App 在前景", android.widget.Toast.LENGTH_LONG).show();
            }
        }, 4000);
    }

    /**
     * A2-lite：HUD 按鈕按下後，先在原生端把畫面改成「按下去之後應該長的樣子」，
     * 不等 WebView（背景時 WebView 會被系統節流，動作可能延後才套用）。
     * 只改顯示狀態；真正的資料仍以主程式套用後的 payload 為準。
     */
    private void applyOptimisticState(String action) {
        if (action == null || action.isEmpty()) return;
        String head = action.split(":", 2)[0];
        String payload = action.contains(":") ? action.substring(action.indexOf(':') + 1) : "";
        String[] parts = payload.isEmpty() ? new String[0] : payload.split("\\|");
        switch (head) {
            case "start_delivery": {
                double fee = 0;
                if (parts.length > 0) {
                    try {
                        fee = Double.parseDouble(parts[0].split("\\+")[0]);
                    } catch (Exception ignored) {
                    }
                }
                int count = 1;
                if (parts.length > 1) {
                    try {
                        count = Math.max(1, Math.min(3, Integer.parseInt(parts[1].trim())));
                    } catch (Exception ignored) {
                    }
                }
                optimisticRunning = true;
                optimisticLeg = 1;
                optimisticTotal = count;
                pendingSync = true;
                try {
                    displayPayload.put("feeText", "$" + Math.round(fee));
                } catch (org.json.JSONException ignored) {
                }
                break;
            }
            case "add_on": {
                int count = 1;
                if (parts.length > 1) {
                    try {
                        count = Math.max(1, Math.min(3, Integer.parseInt(parts[1].trim())));
                    } catch (Exception ignored) {
                    }
                }
                optimisticTotal = Math.min(9, optimisticTotal + count);
                pendingSync = true;
                break;
            }
            case "next_leg": {
                optimisticLeg = Math.min(optimisticTotal, optimisticLeg + 1);
                pendingSync = true;
                break;
            }
            case "complete_delivery": {
                /*
                 * 完成後要「立刻回到待命」。
                 *
                 * 舊版只把 optimisticLeg 設成 optimisticTotal，optimisticRunning 仍是 true，
                 * 於是 hudState 還是 running、金額與計時都留在畫面上，
                 * 看起來就是「按了完成，數字沒有重置」（使用者 2026-11-26 回報）。
                 * 真正的重置原本要等 WebView 回 payload，但背景時 WebView 會被凍結 —— 等於永遠不重置。
                 */
                optimisticRunning = false;
                optimisticLeg = 0;
                pendingSync = false;
                break;
            }
            case "expand_full_hud": {
                // H4：精簡泡泡點一下要「立刻」展開，不能等 JS 回 payload；
                // 背景 WebView 被凍結時那一等就是永遠，還會跳「主程式尚未回應」。
                currentMode = "full";
                pendingSync = true;
                break;
            }
            default:
                return;
        }
        hudState = optimisticRunning ? "running" : "idle";
        if (!optimisticRunning) idleExpanded = false;
        lastLeg = optimisticRunning && optimisticLeg >= optimisticTotal;
        try {
            displayPayload.put("hudState", hudState);
            displayPayload.put("orderText", optimisticRunning ? optimisticLeg + "/" + optimisticTotal : "待命");
            displayPayload.put("isLastLeg", lastLeg);
            /*
             * 關鍵：完整版 HUD 的大字行讀的是 `legText`（不是 orderText）。
             * 原本只更新 orderText，畫面就永遠停在「第 1 / 2 單」——
             * 使用者看到的正是「按了下一站不會往前跳」。
             * 這裡同步改 legText，並把本單計時歸零（新的一單從 0 起算）。
             */
            if (optimisticRunning) {
                String legTextNow = "第 " + optimisticLeg + " / " + optimisticTotal + " 單";
                displayPayload.put("legText", legTextNow);
                displayPayload.put("legElapsedText", "00:00");
                /*
                 * H3：ticker 每秒用 legAcceptedAtMs 重算時間/金額；若這裡不同步，
                 * 1 秒後會把「剛跳到的第 2 單」蓋回上一單（時間與金額一起退），
                 * 使用者看到的就是「按了下一站不會往前跳」。
                 */
                if (head.equals("next_leg") || head.equals("start_delivery")) {
                    legAcceptedAtMs = System.currentTimeMillis();
                    nativeLegText = legTextNow;
                }
            } else {
                /*
                 * 回到待命時要把「上一單的數字」清乾淨。
                 * 舊版只改 orderText，legText / legFeeText / legElapsedText 都留著，
                 * 所以完成後 HUD 還顯示上一單的金額與趟次 —— 使用者說「數字沒有重置」。
                 */
                displayPayload.put("legText", "");
                displayPayload.put("legFeeText", "");
                displayPayload.put("legActualText", "");
                displayPayload.put("legElapsedText", "");
                nativeLegText = "";
                legAcceptedAtMs = 0;
            }
        } catch (org.json.JSONException ignored) {
        }
        showOverlay();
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
    /** 三顆指標丸：平台預估 / 模型預估 / 剩餘（用顏色區分來源，避免全部糊成一行）。 */
    /** 三張指標卡：上排小標籤（平台預估／模型預估／剩餘）、下排大數字，各自配色。 */
    private LinearLayout platformCard, modelCard, remainCard;
    private TextView platformLabel;
    private TextView platformValue, modelValue, remainValue;
    /** 待命時整列隱藏（顯示「平台 --／模型 --／剩 0 分」只會顯得粗糙）。 */
    private LinearLayout metricsRow;
    /** HUD v2 呈現模式：mini（44dp 超薄條）｜ drawer（展開多單整列清單）｜ peek（側邊半隱藏耳）。 */
    private String hudPresentation = "mini";
    /** 待機時使用者是否把側邊耳展開成超薄條（預設 false＝待機自動收邊）。 */
    private boolean idleExpanded = false;
    private String renderedPresentation = null;
    /** 靠邊側只有一個真相：hudDockSide（left／right）；側邊耳一律由它推導。 */
    private String hudDockSide = "right";
    /** 前端上一份 payload 帶來的 hudDockSide；只有值真的變了才接受，重送的舊值忽略。 */
    private String lastPayloadDockSide = null;
    /** 拖曳中（超過 6dp）不讓定時 payload 的對位把 HUD 拉回去。 */
    private boolean hudDragging = false;
    /** 拖曳放手時刻（SystemClock.elapsedRealtime，單調時鐘）；DRAG_COLLAPSE_GRACE_MS 內不讓 dock 重送的陳舊收合 payload 收掉 drawer。 */
    private long lastDragEndAtMs = 0;
    private TextView miniBadgeView;
    private TextView miniFeeView;
    private TextView miniSubView;
    private TextView miniActionBtn;
    private TextView miniAddBtn;
    private TextView miniPeekBtn;
    private TextView miniHomeBtn;
    private TextView drawerHeaderTitle;
    private TextView drawerCollapseBtn;
    private LinearLayout drawerOrderList;
    private final java.util.List<TextView> drawerOrderDeliverBtns = new java.util.ArrayList<>();
    private final java.util.List<TextView> drawerOrderActualViews = new java.util.ArrayList<>();
    private final java.util.List<TextView> drawerOrderClockViews = new java.util.ArrayList<>();
    private View peekRootView;
    private View peekDotView;
    private TextView peekCountView;
    /** 側邊耳時間行：第一單剩餘時間（updatePeekTime 每秒更新）。 */
    private TextView peekTimeView;
    private Button startButton;
    private Button completeButton;
    private Button addOnButton;

    private final java.util.List<DeliveryEngine.OrderSnapshot> lastEngineOrders = new java.util.ArrayList<>();
    private int activeLegZeroBased = 0;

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
    /*
     * 原生端自主計時（背景 WebView 被凍結時的唯一資料來源）。
     * JS 送來的 legAcceptedAt／legalPerMinute／legalFloor 讓服務自己算「本單已服務時間」
     * 與「本單法定金額」，這樣即使 JS 睡了，HUD 上的時間與金額仍會動。
     */
    private long legAcceptedAtMs = 0;
    private long runStartedAtMs = 0;
    private double legalPerMinuteRate = 4.0833d;
    private double legalFloorReward = 45d;
    /** HUD 加單面板的常用店與係數（由前端 payload 帶進來，跟主頁同一套）。 */
    private String[] commonStores = new String[0];
    private org.json.JSONObject storeRatios = new org.json.JSONObject();
    private org.json.JSONObject storeSamples = new org.json.JSONObject();
    /** 前端自學習常用金額（前 4 名，隨 payload 同步；HUD 開單編輯器快捷按鍵用）。 */
    private double[] feePresets = new double[0];
    /** WO-C-2：前 15 名金額統計（fee/avgMinutes/zone），隨 payload 同步；開單編輯器分色快捷鈕用（2026-12-21：前 10→前 15）。 */
    private org.json.JSONArray feePresetStats = new org.json.JSONArray();
    private double addOnStoreRatio = 1d;
    /** 程式化改寫文字（預填）時不要觸發遮罩，否則 45 → 0.45。 */
    private boolean feeLock = false;
    /** 目前加單面板選的店家前綴（沒有就空字串）。 */
    private String addOnStorePrefix = "";
    private String nativeLegText = "";
    private String nativeLegEstimateText = "";
    /** 本單預估分鐘與 P80 保守分鐘（HUD 顯示「還剩幾分鐘／八成幾分鐘」用）。 */
    private int legEstMinutes = 0;
    /** 本單預估分鐘來源：platform | history | manual。 */
    private String legEstSource = "history";
    /** 模型預估分鐘（P50，金額×費率反推）；要與「平台 ETA」分開顯示。 */
    private int legModelMinutes = 0;
    /** HUD 不透明度（0.4–1.0）。 */
    private float hudOpacity = 1f;
    private boolean hudLightTheme = false;
    private int legP80Minutes = 0;
    private int legP90Minutes = 0;
    private final android.os.Handler tickHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable ticker = new Runnable() {
        @Override
        public void run() {
            tickHudClock();
            tickHandler.postDelayed(this, 1000L);
        }
    };
    private JSONObject displayPayload = new JSONObject();
    private boolean foregroundStarted;
    /** 前端設定頁的「長按確認」是否套用到 HUD（避免騎車誤觸完成）。 */
    private boolean confirmLongPress = false;
    /** 最近一次送出的動作時間與當時的套用序號，用來偵測「送了卻沒被套用」。 */
    private long pendingActionAt = 0;
    private int pendingActionSeq = 0;
    /** A2-lite：原生先行顯示的狀態與「待同步」旗標（等主程式 payload 追上才清除）。 */
    private boolean pendingSync = false;
    /** H2：編輯器開著時延後的重建請求。 */
    private boolean pendingOverlayRefresh = false;
    /** 配送狀態機（唯一真相）：HUD 的操作直接送進這裡。 */
    private DeliveryEngine engine;
    /**
     * 引擎「回到待機」的時間點（0 = 正在跑單或從未跑過）。
     * 用來擋掉完成之後才姍姍來遲的舊 JS payload，避免把已重置的 HUD 拉回 running。
     */
    private long engineIdleSinceMs = 0;
    /** 原生優先：預設 true；出問題可用 prefs 關掉退回舊的雙軌流程。 */
    private boolean engineFirst = true;
    /** 同一種換站/完成動作的 400ms 去抖（防觸控彈跳造成連跳兩站）。 */
    private String lastPushHead = "";
    private long lastPushAt = 0L;
    private boolean optimisticRunning = false;
    private int optimisticLeg = 1;
    private int optimisticTotal = 1;
    /** 螢幕開啟/解鎖時把 HUD 重新掛回最上層，避免被其他懸浮窗壓住。 */
    private android.content.BroadcastReceiver screenReceiver;
    /** HUD 編輯器預填值（沿用主頁目前的金額／分鐘／單數）。 */
    private String editorPrefillAmount = "";
    private String editorPrefillMinutes = "";
    private int editorPrefillCount = 1;

    private View editorView;
    private Button editorConfirmBtn;
    private Button editorPrevPageBtn;
    private Button editorNextPageBtn;
    /** 快選金額目前頁面（0 起算）；每次開面板歸零。 */
    private int editorPresetPage = 0;
    private int editorPresetPageCount = 1;
    /** 目前頁面上的快選金額按鈕（dumpBounds 自動化用）。 */
    private final java.util.List<Button> editorPresetButtons = new java.util.ArrayList<>();
    private String pendingActionKind = "";

    @Override
    public void onCreate() {
        super.onCreate();
        windowManager = (WindowManager) getSystemService(Context.WINDOW_SERVICE);
        createNotificationChannel();
        registerScreenReceiver();
        engine = DeliveryEngine.get(this);
        android.content.SharedPreferences prefs = getSharedPreferences(HUD_PREFS, MODE_PRIVATE);
        engineFirst = prefs.getBoolean("engineFirst", true);
        hudDockSide = prefs.getString(PREF_DOCK_SIDE, "right");
        Log.i(TAG, "engineFirst=" + engineFirst);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Log.i(TAG, "onStartCommand action=" + (intent == null ? "null" : intent.getAction()) + " canDraw=" + canDrawOverlay());
        if (!foregroundStarted) {
            startForegroundCompat();
            foregroundStarted = true;
        }
        // running 一定要在 if 之外：它是 MainActivity 判斷「可否 stopService」的唯一依據。
        running = true;

        if (intent != null) {
            String action = intent.getAction();
            String payload = intent.getStringExtra(EXTRA_PAYLOAD);
            if (ACTION_SHOW.equals(action)) {
                applyPayload(payload);
                showOverlay();
            } else if (ACTION_UPDATE.equals(action)) {
                applyPayload(payload);
                showOverlay();
            } else if (ACTION_ENGINE_RESET.equals(action)) {
                /*
                 * 取消跑單：引擎已 reset，直接把顯示層與草稿徹底打回待命並重畫。
                 */
                if (engine == null) engine = DeliveryEngine.get(this);
                DeliveryEngine.Snapshot snapshot = engine.snapshot();
                if ("idle".equals(snapshot.appState)) {
                    resetDisplayToIdle();
                } else {
                    applyEngineSnapshotToDisplay(snapshot);
                }
                broadcastEngineSnapshot(snapshot);
                if (overlayView != null) {
                    showOverlay();
                }
            } else if (ACTION_ENGINE_SYNC.equals(action)) {
                /*
                 * 前端透過 sync_state 更新訂單（如算單頁／佇列頁先送第 2、3 單或切換目前單），
                 * 立即重讀 SQLite 快照刷新 HUD 顯示與多單快速列。
                 */
                if (engine == null) engine = DeliveryEngine.get(this);
                DeliveryEngine.Snapshot snap = engine.snapshot();
                applyEngineSnapshotToDisplay(snap);
                if (overlayView != null) {
                    showOverlay();
                }
            } else if (ACTION_DUMP_BOUNDS.equals(action)) {
                dumpBounds();
            } else if (ACTION_HIDE.equals(action)) {
                removeEditor();
                removeOverlay();
                stopSelf();
                return START_NOT_STICKY;
            }
        }
        return START_NOT_STICKY;
    }

    /**
     * 使用者把 App 從最近任務滑掉時，foreground service 不會自動停止，
     * 於是「主程式關了、懸浮窗還留在桌面」。這裡一併收掉 HUD。
     */
    @Override
    public void onTaskRemoved(Intent rootIntent) {
        Log.i(TAG, "onTaskRemoved: stopping HUD together with the app task");
        removeEditor();
        removeOverlay();
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onDestroy() {
        running = false;
        mainHandler.removeCallbacksAndMessages(null);
        unregisterScreenReceiver();
        removeEditor();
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
                "熊貓跑單輔助 HUD",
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
                .setContentTitle("熊貓跑單輔助 HUD")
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
            boolean nextAutoSimplified = json.optBoolean("autoSimplified", false);
            boolean shouldCollapse = nextAutoSimplified && !autoSimplified;
            autoSimplified = nextAutoSimplified;
            String nextDockSide = json.optString("hudDockSide", "");
            if ("left".equals(nextDockSide) || "right".equals(nextDockSide)) {
                /*
                 * 只有前端「真的改了設定」才接受。HUD 顯示時 WebView 多半在背景被凍結，
                 * 前端會持續重送拖曳前的舊側；若照單全收，原生剛吸附好的側邊立刻被拉回，
                 * 使用者看到的就是「收邊沒固定、忽然左邊右邊」。
                 */
                if (!nextDockSide.equals(lastPayloadDockSide)) {
                    lastPayloadDockSide = nextDockSide;
                    if (!nextDockSide.equals(hudDockSide)) {
                        hudDockSide = nextDockSide;
                        getSharedPreferences(HUD_PREFS, MODE_PRIVATE).edit()
                                .putString(PREF_DOCK_SIDE, hudDockSide)
                                .apply();
                    }
                }
            } else {
                hudDockSide = getSharedPreferences(HUD_PREFS, MODE_PRIVATE)
                        .getString(PREF_DOCK_SIDE, "right");
            }
            activeOrderId = json.optString("activeOrderId", "");
            // 同版型更新時不會重建按鈕，這裡主動改標籤；否則走到最後一單仍顯示「下一站」。
            if (completeButton != null) {
                completeButton.setText(completeButtonLabel());
            }
            // 原生自主計時所需的資料（JS 凍結時仍能算出時間與金額）。
            legAcceptedAtMs = json.optLong("legAcceptedAt", legAcceptedAtMs);
            legalPerMinuteRate = json.optDouble("legalPerMinute", legalPerMinuteRate);
            legalFloorReward = json.optDouble("legalFloor", legalFloorReward);
            org.json.JSONArray stores = json.optJSONArray("commonStores");
            if (stores != null) {
                String[] parsedStores = new String[stores.length()];
                for (int i = 0; i < stores.length(); i += 1) parsedStores[i] = stores.optString(i, "");
                commonStores = parsedStores;
            }
            org.json.JSONArray feePresetsArr = json.optJSONArray("feePresets");
            if (feePresetsArr != null) {
                double[] parsedFeePresets = new double[feePresetsArr.length()];
                for (int i = 0; i < feePresetsArr.length(); i += 1) {
                    parsedFeePresets[i] = feePresetsArr.optDouble(i, 0d);
                }
                feePresets = parsedFeePresets;
            }
            // WO-C-2：前 10 名金額＋平均分鐘＋near/mid/far 分區（Web 側 WO-C-1 已隨 payload 送出；
            // 舊 payload 無此欄位→空陣列→編輯器自動退回 feePresets 前 4 顆，向下相容）。
            org.json.JSONArray statsArr = json.optJSONArray("feePresetStats");
            feePresetStats = statsArr != null ? statsArr : new org.json.JSONArray();
            org.json.JSONObject ratios = json.optJSONObject("storeRatios");
            if (ratios != null) storeRatios = ratios;
            org.json.JSONObject samples = json.optJSONObject("storeSamples");
            if (samples != null) storeSamples = samples;
            nativeLegText = json.optString("legText", nativeLegText);
            nativeLegEstimateText = json.optString("legEstimateText", nativeLegEstimateText);
            legEstMinutes = json.optInt("legEstMinutes", legEstMinutes);
            if (json.has("legEstSource")) {
                legEstSource = DeliveryEngine.normalizeEstimateSource(json.optString("legEstSource", "history"));
            }
            legModelMinutes = json.optInt("legModelMinutes", legModelMinutes);
            int opacityPercent = json.optInt("hudOpacityPercent", Math.round(hudOpacity * 100f));
            hudOpacity = Math.max(0.4f, Math.min(1f, opacityPercent / 100f));
            hudLightTheme = json.optBoolean("hudLightTheme", false);
            legP80Minutes = json.optInt("legP80Minutes", legP80Minutes);
            legP90Minutes = json.optInt("legP90Minutes", legP90Minutes);
            currentMode = nextMode;
            String prevHudState = hudState;
        hudState = json.optString("hudState", hudState);
        if ("running".equals(prevHudState) && "idle".equals(hudState)) idleExpanded = false;
            if (shouldCollapse && !hudDragging && SystemClock.elapsedRealtime() - lastDragEndAtMs > DRAG_COLLAPSE_GRACE_MS && "running".equals(hudState) && "drawer".equals(hudPresentation)) {
                hudPresentation = "mini";
            }
            sizePercent = json.optInt("hudSizePercent", sizePercent);
            widthDp = json.optInt("hudWidthDp", widthDp);
            heightDp = json.optInt("hudHeightDp", heightDp);
            lastLeg = json.optBoolean("isLastLeg", lastLeg);
            confirmLongPress = json.optBoolean("confirmLongPress", confirmLongPress);
            // 雙向草稿：主頁目前的金額／預估分鐘／單數；缺少時視為空（不帶舊值）。
            editorPrefillAmount = json.optString("editorAmount", "");
            editorPrefillMinutes = json.optString("editorMinutes", "");
            editorPrefillCount = json.optInt("editorCount", 1);
            // WebView 重載時 hudSeqRef 會從 0 重來，這裡只准遞增。
            uiAppliedSeq = Math.max(uiAppliedSeq, json.optInt("hudPayloadSeq", uiAppliedSeq));
            /*
             * displayPayload 一定要在「套用引擎快照」之前就換成這份 payload。
             * 舊版把 displayPayload = json 放在函式最後，等於把 applyEngineSnapshotToDisplay
             * 剛寫進去的引擎狀態（待命、金額、第幾單）整份丟掉重來 ——
             * HUD 就會停在舊畫面，也就是使用者回報的「按完成後數字沒有重置」。
             */
            displayPayload = json;
            optimisticRunning = "running".equals(hudState);
            optimisticLeg = Math.max(1, json.optInt("currentLeg", optimisticLeg));
            optimisticTotal = Math.max(1, json.optInt("totalLegs", optimisticTotal));
            /*
             * engineFirst 時，配送狀態以 DeliveryEngine 為唯一真相：
             * WebView 來的 payload 只補「裝飾欄位」（效率文字、版面），不再決定第幾單/金額。
             * 這是把「兩個真相來源」收斂成一個的關鍵一步。
             */
            if (engineFirst) {
                if (engine == null) engine = DeliveryEngine.get(this);
                DeliveryEngine.Snapshot engineSnapshot = engine.snapshot();
                boolean engineRunning =
                        "running".equals(engineSnapshot.appState) && engineSnapshot.orders.size() > 0;
                /*
                 * 剛完成／剛重置的 5 秒內也強制以引擎為準。
                 * WebView 被凍結前送出的 payload 可能晚一步才到，若照單全收，
                 * 已經清乾淨的 HUD 會被拉回「跑單中」，數字又跳回來。
                 */
                boolean justWentIdle = engineIdleSinceMs > 0
                        && System.currentTimeMillis() - engineIdleSinceMs < 5000L;
                long payloadEngineRevision = json.optLong("engineRevision", -1L);
                boolean staleRunningPayload = !engineRunning
                        && "running".equals(hudState)
                        && engineSnapshot.revision > 0
                        && payloadEngineRevision < engineSnapshot.revision;
                if (engineRunning || justWentIdle || staleRunningPayload) {
                    applyEngineSnapshotToDisplay(engineSnapshot);
                }
            }
            lastPayloadAt = System.currentTimeMillis();
            // 主程式的序號追上「按下動作時的序號」→ 這批動作真的被套用了，清掉待同步。
            if (pendingActionAt > 0 && uiAppliedSeq > pendingActionSeq) {
                pendingSync = false;
                pendingActionAt = 0;
            }
        } catch (org.json.JSONException error) {
            Log.e(TAG, "bad payload", error);
        }
    }

    /** 專法法定金額原生即時計算（30 秒規則 + 45 元地板 + 0.1 進位，與前端完全同源）。 */
    private double calcLegalMinimumNative(long elapsedSec) {
        long wholeMinutes = Math.max(0L, elapsedSec) / 60L;
        long remainder = Math.max(0L, elapsedSec) % 60L;
        long minutes = wholeMinutes + (remainder >= 30 ? 1 : 0);
        long cents = (long) Math.floor(legalPerMinuteRate * 100d * minutes);
        return Math.max(legalFloorReward, Math.ceil(cents / 10d) / 10d);
    }

    /** 檢查目前未完成單中是否有任何一單實際金額已超過報價（用於超薄條與側邊耳亮燈提醒）。 */
    private boolean hasAnyOverQuoteOrder(long nowMs) {
        for (DeliveryEngine.OrderSnapshot ord : lastEngineOrders) {
            if ("completed".equals(ord.status)) continue;
            long sec = ord.acceptedAt > 0 ? Math.max(0L, (nowMs - ord.acceptedAt) / 1000L) : 0L;
            double actual = calcLegalMinimumNative(sec);
            if (ord.fee > 0 && actual > ord.fee + 0.05d) return true;
        }
        return false;
    }

    /** 切換 HUD v2 呈現模式（mini / drawer / peek）並立即重畫。 */
    private void switchPresentation(String next) {
        if (next == null || next.equals(hudPresentation)) return;
        if ("drawer".equals(next) && "running".equals(hudState)) {
            notifyHudExpanded();
        }
        hudPresentation = next;
        showOverlay();
    }

    private void notifyHudExpanded() {
        Intent event = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
        event.putExtra("type", "hudExpanded");
        sendBroadcast(event);
    }

    /**
     * 每 1 秒由原生自主更新「超薄條／展開多單清單各單即時專法金額／側邊耳燈號／三張指標卡」。
     * 不再要求前端每秒送 updateHud IPC（大幅降低背景耗電與 startForegroundService 喚醒）。
     */
    private void tickHudClock() {
        if (overlayView == null || !"running".equals(hudState)) return;
        if (legAcceptedAtMs <= 0) return;

        long nowMs = System.currentTimeMillis();
        long elapsedMs = Math.max(0L, nowMs - legAcceptedAtMs);
        long elapsedSec = elapsedMs / 1000L;
        String clock = String.format(Locale.US, "%02d:%02d", elapsedSec / 60L, elapsedSec % 60L);
        long runSec = runStartedAtMs > 0 ? Math.max(0L, (nowMs - runStartedAtMs) / 1000L) : elapsedSec;
        String runClock = String.format(Locale.US, "%02d:%02d", runSec / 60L, runSec % 60L);
        /*
         * 精簡版（圓圈）：原生直接更新「已跑時間 + 第幾單」，不靠 JS 每秒推送。
         */
        if ("simple".equals(currentMode)) {
            if (feeView != null) {
                String legs = optimisticRunning ? ("第" + optimisticLeg + "/" + optimisticTotal + "單") : "待命";
                feeView.setText(runClock + "\n" + legs);
            }
            return;
        }

        double payout = calcLegalMinimumNative(elapsedSec);
        boolean overQuote = hasAnyOverQuoteOrder(nowMs);
        int remainMin = remainingLegMinutes(elapsedSec);
        long servedMin = (elapsedSec / 60L) + ((elapsedSec % 60L) >= 30 ? 1 : 0);
        boolean risky = legP90Minutes > 0 && servedMin >= legP90Minutes;
        boolean behind = (legP80Minutes > 0 && servedMin >= legP80Minutes) || overQuote;

        // 1) 超薄條（mini）每秒更新
        if (miniFeeView != null) {
            miniFeeView.setText(String.format(Locale.US, "$%.0f", payout));
            miniFeeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, payout >= 100 ? 14 : 16);
        }
        if (miniSubView != null) {
            if (overQuote) {
                miniSubView.setText("⚠破預估");
                miniSubView.setTextColor(getColor(R.color.hud_warn));
            } else if (risky) {
                miniSubView.setText("超時");
                miniSubView.setTextColor(getColor(R.color.hud_destructive));
            } else {
                miniSubView.setText(remainMin > 0 ? ("剩" + remainMin + "分") : clock);
                miniSubView.setTextColor(getColor(behind ? R.color.hud_warn : R.color.hud_ok));
            }
        }

        // 2) 側邊耳（peek）燈號與下方時間色塊每秒隨狀態更新（2026-12-21 修正：色塊在下方分鐘數）
        applyPeekStatusColor();
        updatePeekTime();

        // 3) 展開態（drawer）焦點摘要與各單即時專法金額每秒更新
        if (feeView != null) {
            feeView.setText(String.format(Locale.US, "$%.2f", payout));
        }
        if (orderView != null) {
            String headText = displayPayload.optString("legText", nativeLegText.isEmpty() ? displayPayload.optString("orderText", "--") : nativeLegText);
            StringBuilder line = new StringBuilder(headText);
            line.append(" · 已服務 ").append(clock);
            updateMetricPills(elapsedSec);
            orderView.setText(line.toString());
        }
        for (int i = 0; i < drawerOrderActualViews.size(); i += 1) {
            TextView actView = drawerOrderActualViews.get(i);
            if (actView == null || !(actView.getTag() instanceof Integer)) continue;
            int ordIdx = (Integer) actView.getTag();
            if (ordIdx < 0 || ordIdx >= lastEngineOrders.size()) continue;
            DeliveryEngine.OrderSnapshot ord = lastEngineOrders.get(ordIdx);
            if ("completed".equals(ord.status)) continue;
            long ordSec = ord.acceptedAt > 0 ? Math.max(0L, (nowMs - ord.acceptedAt) / 1000L) : 0L;
            double ordActual = calcLegalMinimumNative(ordSec);
            boolean ordOver = ord.fee > 0 && ordActual > ord.fee + 0.05d;
            actView.setText(String.format(Locale.US, "實$%.0f", ordActual));
            actView.setTextColor(getColor(ordOver ? R.color.hud_warn : R.color.hud_highlight));
            TextView clkView = i < drawerOrderClockViews.size() ? drawerOrderClockViews.get(i) : null;
            if (clkView != null) {
                String ordClk = String.format(Locale.US, "%02d:%02d", ordSec / 60L, ordSec % 60L);
                clkView.setText(ordOver ? ("已接 " + ordClk + " · 補差") : ("已接 " + ordClk));
            }
        }
    }

    private void updateDisplayText() {
        JSONObject json = displayPayload;
        // 精簡泡泡只顯示「已跑時間＋第幾單」（規格 B1：精簡負責看，完整負責操作）。
        if ("simple".equals(currentMode)) {
            if (feeView != null) {
                String time = json.optString("runTime", "00:00");
                String legs = json.optString("orderText", "--");
                feeView.setText(time + "\n" + legs);
            }
            return;
        }
        // 完整版：以「眼前這一單」為主（2026-11-16 使用者指定）：
        // 大字＝實際金額（從 45 元起、隨服務時間往上加）；
        // 第二行＝第幾單／共幾單 + 本單已服務時間 + 預估金額；
        // 第三行才是整趟（時間、金額）與每分／每時效率。
        String legText = json.optString("legText", "");
        String legTime = json.optString("legElapsedText", "");
        String legActual = json.optString("legActualText", "");
        String legEstimate = json.optString("legEstimateText", "");
        String legFee = json.optString("legFeeText", "");
        String runTotal = json.optString("runTotalText", "");

        if (feeView != null) {
            String shown = !legActual.isEmpty() && !"--".equals(legActual) ? legActual
                    : !legFee.isEmpty() && !"--".equals(legFee) ? legFee
                    : json.optString("feeText", "--");
            feeView.setText(shown);
        }
        if (orderView != null) {
            String head = legText.isEmpty() ? json.optString("orderText", "--") : legText;
            StringBuilder line = new StringBuilder(head);
            if (!legTime.isEmpty() && !"--".equals(legTime)) {
                line.append(" · 已服務 ").append(legTime);
            }
            updateMetricPills(Math.max(0L, displayPayload.optLong("runElapsedSeconds", 0L)));
            orderView.setText(line.toString());
        }
        if (runTimeView != null) {
            runTimeView.setText(json.optString("runTime", "00:00"));
        }
        if (efficiencyView != null) {
            String time = json.optString("timeEfficiency", "--");
            String distance = json.optString("distanceEfficiency", "--");
            StringBuilder line = new StringBuilder();
            if (!runTotal.isEmpty()) {
                line.append(runTotal).append(" · ");
            }
            line.append("每時 $").append(distance);
            if (pendingSync) {
                line.append(" ｜ 待同步");
            }
            // 僅在退回舊雙軌模式（!engineFirst）時提示主程式休眠；engineFirst 下原生自主運作，不需每秒推送 payload。
            if (!engineFirst && isPayloadStale()) {
                line.append(" ｜ ⚠ 主程式休眠");
            }
            // 動作排隊卻沒人消費 → 直接告知「有 N 筆卡住」，而不是讓使用者以為按鍵壞了。
            if (!ACTIONS.isEmpty()) {
                line.append(" ｜ 佇列 ").append(ACTIONS.size()).append(" 筆待處理");
            }
            efficiencyView.setText(line.toString());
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
            completeButton.setEnabled(true);
            completeButton.setText(completeButtonLabel());
        }
        updateMiniBarDisplay();
        updateDrawerOrderList();
        updatePeekEarDisplay();
    }

    /** 剩餘未完成單數（供超薄條、展開標題與側邊耳共用）。 */
    private int countRemainingOrders() {
        if (lastEngineOrders.isEmpty()) return Math.max(0, optimisticTotal);
        int c = 0;
        for (DeliveryEngine.OrderSnapshot o : lastEngineOrders) {
            if (!"completed".equals(o.status)) c += 1;
        }
        return c;
    }

    /** 更新 44dp 超薄條文字與按鈕標籤。 */
    private void updateMiniBarDisplay() {
        if (miniBadgeView == null) return;
        if ("idle".equals(hudState)) {
            miniBadgeView.setText("待機");
            if (miniFeeView != null) miniFeeView.setText("$--");
            if (miniSubView != null) miniSubView.setText("點一下開單");
            if (miniHomeBtn != null) miniHomeBtn.setVisibility(View.VISIBLE);
            return;
        }
        if (miniHomeBtn != null) miniHomeBtn.setVisibility(View.GONE);
        int total = Math.max(1, lastEngineOrders.isEmpty() ? optimisticTotal : lastEngineOrders.size());
        int rem = countRemainingOrders();
        miniBadgeView.setText(total > 1 ? (rem + "/" + total + "單") : "1/1單");
        long nowMs = System.currentTimeMillis();
        long elapsedSec = legAcceptedAtMs > 0 ? Math.max(0L, (nowMs - legAcceptedAtMs) / 1000L) : 0L;
        double payout = calcLegalMinimumNative(elapsedSec);
        if (miniFeeView != null) {
            miniFeeView.setText(String.format(Locale.US, "$%.0f", payout));
            miniFeeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, payout >= 100 ? 14 : 16);
        }
        if (miniSubView != null) {
            boolean over = hasAnyOverQuoteOrder(nowMs);
            int remainMin = remainingLegMinutes(elapsedSec);
            if (over) {
                miniSubView.setText("⚠破預估");
                miniSubView.setTextColor(getColor(R.color.hud_warn));
            } else {
                miniSubView.setText(remainMin > 0 ? ("剩" + remainMin + "分") : String.format(Locale.US, "%02d:%02d", elapsedSec / 60L, elapsedSec % 60L));
                miniSubView.setTextColor(getColor(R.color.hud_ok));
            }
        }
        if (miniActionBtn != null) {
            miniActionBtn.setEnabled(true);
            miniActionBtn.setText(rem > 1 ? "送達▾" : "完成");
        }
    }

    /** 更新側邊半隱藏耳朵的剩餘單數與燈號。 */
    private void updatePeekEarDisplay() {
        if (peekCountView == null) return;
        if ("idle".equals(hudState)) {
            peekCountView.setText("--");
        } else {
            int rem = countRemainingOrders();
            peekCountView.setText(String.valueOf(Math.max(1, rem)));
        }
        applyPeekStatusColor();
        updatePeekTime();
    }

    /** 耳朵燈號／計數色塊的狀態色：紅＝超時風險、黃＝落後或破預估、綠＝正常。 */
    private int hudSurfaceColor() { return hudLightTheme ? 0xFFFFFFFF : getColor(R.color.hud_surface); }
    private int hudSecondaryColor() { return hudLightTheme ? 0xFFF2F2F2 : getColor(R.color.hud_secondary); }
    private int hudMutedColor() { return hudLightTheme ? 0xFF555555 : getColor(R.color.hud_text_muted); }
    private int hudPrimaryTextColor() { return hudLightTheme ? 0xFF1A1A1A : Color.WHITE; }

    private int peekStatusColor() {
        long nowMs = System.currentTimeMillis();
        long elapsedSec = legAcceptedAtMs > 0 ? Math.max(0L, (nowMs - legAcceptedAtMs) / 1000L) : 0L;
        long servedMin = (elapsedSec / 60L) + ((elapsedSec % 60L) >= 30 ? 1 : 0);
        boolean over = hasAnyOverQuoteOrder(nowMs);
        boolean risky = legP90Minutes > 0 && servedMin >= legP90Minutes;
        boolean behind = (legP80Minutes > 0 && servedMin >= legP80Minutes) || over;
        if (risky) return getColor(R.color.hud_destructive);
        if (behind) return getColor(R.color.hud_warn);
        return getColor(R.color.hud_ok);
    }

    /** 幫耳朵燈號＋下方分鐘色塊套狀態色：實色色塊、執行中深色字（2026-12-21 修正：色塊在下方時間，非上方單數）。 */
    private void applyPeekStatusColor() {
        boolean idle = "idle".equals(hudState);
        int color = idle ? getColor(R.color.hud_outline) : peekStatusColor();
        if (peekDotView != null) {
            peekDotView.setBackground(rounded(color, 99f, color));
        }
        if (peekTimeView != null) {
            peekTimeView.setBackground(rounded(color, 10f, color));
            peekTimeView.setTextColor(idle ? Color.WHITE : 0xFF171717);
        }
    }

    /** 側邊耳時間行：第一單剩餘時間（原生自主取數；無有效值顯示 --，不誤報超時）。 */
    private void updatePeekTime() {
        if (peekTimeView == null) return;
        if ("idle".equals(hudState)) {
            peekTimeView.setVisibility(View.GONE);
            return;
        }
        DeliveryEngine engineRef = engine != null ? engine : DeliveryEngine.get(this);
        DeliveryEngine.OrderSnapshot active = engineRef == null ? null : engineRef.snapshot().activeOrder();
        if (active == null) {
            peekTimeView.setVisibility(View.GONE);
            return;
        }
        if (active.estMinutes <= 0 || active.acceptedAt <= 0) {
            peekTimeView.setText("--");
            peekTimeView.setVisibility(View.VISIBLE);
            return;
        }
        int remaining = active.estMinutes - (int) ((System.currentTimeMillis() - active.acceptedAt) / 60000L);
        // 2026-12-21（修正）：文字色由 applyPeekStatusColor 依色塊狀態統一，這裡只更新數字與能見度。
        // 2026-12-21：負號拿掉——超時已由色塊顏色（黃/紅）表示，只顯示絕對值。
        peekTimeView.setText(String.valueOf(Math.abs(remaining)));
        peekTimeView.setVisibility(View.VISIBLE);
    }

    /** 主完成按鈕標籤：單單顯示「完成配送」，多單最後一單顯示「完成第 N 單（收工）」。 */
    private String completeButtonLabel() {
        if (lastEngineOrders.size() > 1) {
            int num = activeLegZeroBased + 1;
            return lastLeg ? ("完成第 " + num + " 單（收工）") : ("完成第 " + num + " 單");
        }
        return lastLeg ? "完成配送" : "下一站";
    }

    /** 重建展開抽屜（drawer）內的整列多單送達清單（支援 1～X 單，每單佔一整列好按不誤觸）。 */
    private void updateDrawerOrderList() {
        drawerOrderDeliverBtns.clear();
        drawerOrderActualViews.clear();
        drawerOrderClockViews.clear();
        if (drawerOrderList == null) return;
        drawerOrderList.removeAllViews();
        int total = lastEngineOrders.size();
        int rem = countRemainingOrders();
        if (drawerHeaderTitle != null) {
            drawerHeaderTitle.setText(total > 1
                    ? ("多單清單（剩 " + rem + "/" + total + " 單）")
                    : "配送詳情（1/1 單）");
        }
        if (!"running".equals(hudState) || total == 0) {
            return;
        }
        long nowMs = System.currentTimeMillis();
        // 實戰排序：未完成單一律置頂、已完成單自動沉底，避免已送完的單把還在跑的第 5 單擠出可視區！
        java.util.List<Integer> displayOrder = new java.util.ArrayList<>();
        for (int i = 0; i < total; i += 1) {
            if (!"completed".equals(lastEngineOrders.get(i).status)) displayOrder.add(i);
        }
        for (int i = 0; i < total; i += 1) {
            if ("completed".equals(lastEngineOrders.get(i).status)) displayOrder.add(i);
        }
        for (int pos = 0; pos < displayOrder.size(); pos += 1) {
            final int orderIndex = displayOrder.get(pos);
            final DeliveryEngine.OrderSnapshot ord = lastEngineOrders.get(orderIndex);
            final boolean done = "completed".equals(ord.status);
            final boolean selected = !done && orderIndex == activeLegZeroBased;
            long ordSec = done
                    ? Math.max(0L, ord.actualSeconds)
                    : (ord.acceptedAt > 0 ? Math.max(0L, (nowMs - ord.acceptedAt) / 1000L) : 0L);
            double ordActual = calcLegalMinimumNative(ordSec);
            boolean ordOver = !done && ord.fee > 0 && ordActual > ord.fee + 0.05d;

            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), dp(10), dp(6), dp(10));
            int bg = done ? hudSecondaryColor()
                    : ordOver ? getColor(R.color.hud_metric_warn)
                    : selected ? getColor(R.color.hud_metric_model)
                    : hudSecondaryColor();
            int stroke = done ? getColor(R.color.hud_outline)
                    : ordOver ? getColor(R.color.hud_warn)
                    : selected ? getColor(R.color.hud_action)
                    : getColor(R.color.hud_outline);
            row.setBackground(rounded(bg, 12f, stroke));
            if (done) row.setAlpha(0.55f);

            LinearLayout infoCol = new LinearLayout(this);
            infoCol.setOrientation(LinearLayout.VERTICAL);

            LinearLayout topLine = new LinearLayout(this);
            topLine.setOrientation(LinearLayout.HORIZONTAL);
            topLine.setGravity(Gravity.CENTER_VERTICAL);

            TextView nameView = new TextView(this);
            nameView.setText("第" + (orderIndex + 1) + "單  $" + Math.round(ord.fee));
            nameView.setTextColor(Color.WHITE);
            nameView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
            nameView.setTypeface(nameView.getTypeface(), android.graphics.Typeface.BOLD);
            topLine.addView(nameView);

            TextView actualView = new TextView(this);
            actualView.setTag(orderIndex);
            actualView.setText(String.format(Locale.US, "實$%.0f", ordActual));
            actualView.setTextColor(getColor(ordOver ? R.color.hud_warn : R.color.hud_highlight));
            actualView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            actualView.setTypeface(actualView.getTypeface(), android.graphics.Typeface.BOLD);
            actualView.setPadding(dp(6), 0, 0, 0);
            topLine.addView(actualView);
            drawerOrderActualViews.add(actualView);
            infoCol.addView(topLine);

            TextView clkView = new TextView(this);
            String ordClk = String.format(Locale.US, "%02d:%02d", ordSec / 60L, ordSec % 60L);
            clkView.setText(done ? ("✓ 已送達 · " + ordClk) : (ordOver ? ("已接 " + ordClk + " · 補差") : ("已接 " + ordClk)));
            clkView.setTextColor(hudMutedColor());
            clkView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            infoCol.addView(clkView);
            drawerOrderClockViews.add(clkView);

            if (!done) {
                infoCol.setOnClickListener(v -> {
                    v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
                    try {
                        org.json.JSONObject p = new org.json.JSONObject();
                        p.put("orderIndex", orderIndex);
                        runEngineCommand(DeliveryEngine.ACTION_SELECT_ORDER, p);
                    } catch (Exception ignored) {
                    }
                });
            }
            row.addView(infoCol, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

            TextView deliverBtn = new TextView(this);
            deliverBtn.setTag(orderIndex);
            deliverBtn.setText(done ? "已完成" : (rem <= 1 ? "收工" : "送達"));
            deliverBtn.setGravity(Gravity.CENTER);
            deliverBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            deliverBtn.setTypeface(deliverBtn.getTypeface(), android.graphics.Typeface.BOLD);
            deliverBtn.setTextColor(done ? hudMutedColor() : Color.WHITE);
            deliverBtn.setPadding(dp(12), dp(10), dp(12), dp(10));
            deliverBtn.setMinimumHeight(dp(48));
            deliverBtn.setBackground(rounded(
                    done ? hudSecondaryColor() : getColor(R.color.hud_action),
                    10f,
                    done ? getColor(R.color.hud_outline) : 0
            ));
            deliverBtn.setEnabled(!done);
            if (!done) {
                deliverBtn.setOnClickListener(v -> {
                    if (rem <= 1 && confirmLongPress) {
                        v.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
                        android.widget.Toast.makeText(this, "長按「收工」才會完成整趟", android.widget.Toast.LENGTH_SHORT).show();
                        return;
                    }
                    v.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
                    deliverSpecificOrderFromDrawer(orderIndex, rem);
                });
                deliverBtn.setOnLongClickListener(v -> {
                    v.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
                    deliverSpecificOrderFromDrawer(orderIndex, rem);
                    return true;
                });
            }
            drawerOrderDeliverBtns.add(deliverBtn);
            LinearLayout.LayoutParams btnLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.WRAP_CONTENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            btnLp.leftMargin = dp(6);
            row.addView(deliverBtn, btnLp);

            LinearLayout.LayoutParams rowLp = new LinearLayout.LayoutParams(
                    LinearLayout.LayoutParams.MATCH_PARENT,
                    LinearLayout.LayoutParams.WRAP_CONTENT
            );
            if (pos > 0) rowLp.topMargin = dp(5);
            drawerOrderList.addView(row, rowLp);
        }
    }

    /** 從展開多單清單完成指定第 N 單：非最後一單完成後自動收合回 44dp 超薄條不擋地圖。 */
    private void deliverSpecificOrderFromDrawer(int orderIndex, int remainingBefore) {
        if (remainingBefore > 1) {
            hudPresentation = "mini";
        }
        try {
            org.json.JSONObject p = new org.json.JSONObject();
            p.put("orderIndex", orderIndex);
            runEngineCommand(DeliveryEngine.ACTION_COMPLETE_ORDER, p);
            if (remainingBefore > 1) {
                android.widget.Toast.makeText(
                        this,
                        "已完成第 " + (orderIndex + 1) + " 單（剩 " + (remainingBefore - 1) + " 單）",
                        android.widget.Toast.LENGTH_SHORT
                ).show();
            }
        } catch (Exception ignored) {
        }
    }

    /** 完成目前選中的那一單（多單時指定 orderIndex，避免只能照陣列順序完成）。 */
    private void completeSelectedOrder() {
        if (lastEngineOrders.size() > 1 && activeLegZeroBased >= 0 && activeLegZeroBased < lastEngineOrders.size()) {
            try {
                org.json.JSONObject p = new org.json.JSONObject();
                p.put("orderIndex", activeLegZeroBased);
                runEngineCommand(DeliveryEngine.ACTION_COMPLETE_ORDER, p);
                return;
            } catch (Exception ignored) {
            }
        }
        runEngineCommand(lastLeg ? DeliveryEngine.ACTION_COMPLETE : DeliveryEngine.ACTION_NEXT, null);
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
        // #3 透明度：套在整個浮窗（含文字），由設定頁的「HUD 不透明度」控制。
        params.alpha = hudOpacity;
        android.content.SharedPreferences prefs = getSharedPreferences(HUD_PREFS, MODE_PRIVATE);
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        int maxX = Math.max(0, metrics.widthPixels - Math.max(1, widthPx));
        int maxY = Math.max(0, metrics.heightPixels - Math.max(1, heightPx));
        int rawX = prefs.getInt(PREF_X, "right".equals(hudDockSide)
                ? Math.max(0, metrics.widthPixels - Math.max(1, widthPx) - dp(12))
                : dp(12));
        int rawY = prefs.getInt(PREF_Y, dp(120));
        // H7：座標是絕對 px，旋轉／分割畫面後舊值可能在畫面外，而且 prefs 會一直保留 →
        // 「HUD 從此看不到」且不會自我修復。一律收斂並寫回。
        params.x = Math.max(0, Math.min(rawX, maxX));
        params.y = Math.max(0, Math.min(rawY, maxY));
        if ("idle".equals(hudState)) {
            params.x = "right".equals(hudDockSide) ? maxX : 0;
        }
        if (params.x != rawX || params.y != rawY) {
            prefs.edit().putInt(PREF_X, params.x).putInt(PREF_Y, params.y).apply();
        }
        return params;
    }

    private void showOverlay() {
        if (editorView != null) {
            // H2：使用者正在 HUD 裡輸入，先不要重建（否則輸入框會消失）。收掉編輯器時會補一次。
            pendingOverlayRefresh = true;
            return;
        }
        if (!canDrawOverlay()) {
            Log.w(TAG, "overlay permission missing");
            return;
        }
        // 完整版待機不再縮成圓球：改收成超薄條（圓球只屬於精簡版）。
        /*
         * 待機一律自動收邊成側邊耳（peek）；使用者在待機時點耳朵才展開成超薄條。
         * 之前 idle 強制 mini，所以按 ⇥ 收邊沒作用、待機也永遠不會收邊。
         */
        String effectivePresentation = effectivePresentation();
        // 重要：只有「版型」改變（full/simple、idle/running 或 mini/drawer/peek）才重建視窗。
        // 每次狀態更新都 remove+add 的話，重建瞬間的點擊會被吞掉，
        // 實機表現就是「HUD 按了有時沒反應」。
        boolean sameLayout = overlayView != null
                && currentMode.equals(renderedMode)
                && hudState.equals(renderedState)
                && effectivePresentation.equals(renderedPresentation);
        if (sameLayout) {
            WindowManager.LayoutParams params = (WindowManager.LayoutParams) overlayView.getLayoutParams();
            int desiredWidth = "idle".equals(effectivePresentation)
                    ? dp(IDLE_HUD_SIZE_DP)
                    : "simple".equals(currentMode)
                    ? dp(72)
                    : "peek".equals(effectivePresentation)
                            ? dp(48)
                            : Math.max(dp(236), dp(widthDp));
            int desiredHeight = "idle".equals(effectivePresentation)
                    ? dp(IDLE_HUD_SIZE_DP)
                    : "simple".equals(currentMode) ? dp(72) : ViewGroupHeightWrap();
            if (params.width != desiredWidth || params.height != desiredHeight) {
                params.width = desiredWidth;
                params.height = desiredHeight;
                windowManager.updateViewLayout(overlayView, params);
            }
            if ("idle".equals(hudState) && !hudDragging) {
                android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
                int dockX = "right".equals(hudDockSide)
                        ? Math.max(0, metrics.widthPixels - Math.max(1, params.width))
                        : 0;
                if (params.x != dockX) {
                    params.x = dockX;
                    windowManager.updateViewLayout(overlayView, params);
                    getSharedPreferences(HUD_PREFS, MODE_PRIVATE).edit().putInt(PREF_X, dockX).apply();
                }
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
        renderedPresentation = effectivePresentation;
        try {
            int desiredWidth = "idle".equals(effectivePresentation)
                    ? dp(IDLE_HUD_SIZE_DP)
                    : "simple".equals(currentMode)
                    ? dp(72)
                    : "peek".equals(effectivePresentation)
                            ? dp(48)
                            : Math.max(dp(236), dp(widthDp));
            int desiredHeight = "idle".equals(effectivePresentation)
                    ? dp(IDLE_HUD_SIZE_DP)
                    : "simple".equals(currentMode) ? dp(72) : ViewGroupHeightWrap();
            WindowManager.LayoutParams lp = baseParams(desiredWidth, desiredHeight);
            if ("peek".equals(effectivePresentation)) {
                android.util.DisplayMetrics dm = getResources().getDisplayMetrics();
                lp.x = "right".equals(hudDockSide) ? Math.max(0, dm.widthPixels - desiredWidth) : 0;
            }
            windowManager.addView(overlayView, lp);
            attachDrag(overlayView, "peek".equals(effectivePresentation) ? () -> {
                // 小耳朵雙擊（單點無動作）→ 展開 44dp 超薄條；超過 touchSlop 的拖曳不會觸發。
                if ("idle".equals(hudState)) {
                    idleExpanded = true;
                    showOverlay();
                    return;
                }
                switchPresentation("mini");
            } : null);
            mainHandler.removeCallbacks(overlayHealthCheck);
            mainHandler.postDelayed(overlayHealthCheck, 3000);
            // 浮窗顯示期間定期叫醒 JS：背景 WebView 的計時器會被節流，
            // 沒有這個心跳，payload 與動作就可能整個停住（使用者感受＝HUD 當機）。
            heartbeatHandler.removeCallbacks(heartbeat);
            if (!engineFirst) { heartbeatHandler.postDelayed(heartbeat, 10_000L); }
            // 原生自己每秒更新時間與金額：JS 被凍結時，HUD 仍會走動與計價。
            tickHandler.removeCallbacks(ticker);
            tickHandler.postDelayed(ticker, 1000L);
            // debug build：顯示後延遲輸出座標（addView 當下還沒有 layout，寬高會是 0）。
            if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
                mainHandler.postDelayed(() -> dumpBounds(), 700L);
            }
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
        renderedPresentation = null;
        heartbeatHandler.removeCallbacks(heartbeat);
        tickHandler.removeCallbacks(ticker);
        mainHandler.removeCallbacks(overlayHealthCheck);
        renderedState = null;
        /*
         * H2：這裡不再 removeEditor()。
         * 編輯器是獨立視窗，但生命週期原本綁在 removeOverlay()，所以「自動回精簡 / 版型變更 /
         * 旋轉」都會把使用者打到一半的輸入框拆掉，內容全失。
         * 真正要收 HUD 的路徑（ACTION_HIDE / onTaskRemoved / onDestroy）會自己呼叫 removeEditor()。
         */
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
        circle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        circle.setGravity(Gravity.CENTER);
        circle.setLines(2);
        GradientDrawable oval = new GradientDrawable();
        oval.setShape(GradientDrawable.OVAL);
        oval.setColor(getColor(R.color.hud_action));
        circle.setBackground(oval);
        circle.setTag("simple-hud");
        // 精簡泡泡＝計時＋單序（規格 B1）。手動/自動精簡點一下都展開，不再跳回主程式。
        circle.setOnClickListener(view -> pushAction("expand_full_hud"));
        feeView = circle;
        orderView = null;
        runTimeView = null;
        efficiencyView = null;
        distanceView = null;
        platformCard = null;
        modelCard = null;
        remainCard = null;
        platformLabel = null;
        platformValue = null;
        modelValue = null;
        remainValue = null;
        startButton = null;
        completeButton = null;
        addOnButton = null;
        return circle;
    }

    private void clearOverlayViewRefs() {
        feeView = null;
        orderView = null;
        runTimeView = null;
        efficiencyView = null;
        distanceView = null;
        platformCard = null;
        modelCard = null;
        remainCard = null;
        platformLabel = null;
        platformValue = null;
        modelValue = null;
        remainValue = null;
        metricsRow = null;
        miniBadgeView = null;
        miniFeeView = null;
        miniSubView = null;
        miniActionBtn = null;
        miniAddBtn = null;
        miniPeekBtn = null;
        drawerHeaderTitle = null;
        drawerCollapseBtn = null;
        drawerOrderList = null;
        drawerOrderDeliverBtns.clear();
        drawerOrderActualViews.clear();
        drawerOrderClockViews.clear();
        peekRootView = null;
        peekDotView = null;
        peekCountView = null;
        peekTimeView = null;
        startButton = null;
        completeButton = null;
        addOnButton = null;
    }

    /** 目前實際要畫的呈現模式：待機自動收邊（peek），除非使用者在待機時點耳朵展開（idleExpanded）。 */
    private String effectivePresentation() {
        if ("simple".equals(currentMode)) return "simple";
        if ("idle".equals(hudState)) return idleExpanded ? "mini" : "peek";
        return hudPresentation;
    }

    private View buildFullView() {
        // H11：先清掉上一輪的參考，避免對已 detach 的舊按鈕 setText（無效寫入、狀態錯亂）。
        clearOverlayViewRefs();
        if ("peek".equals(effectivePresentation())) {
            return buildPeekEarView();
        }
        if ("drawer".equals(hudPresentation)) {
            return buildDrawerView();
        }
        return buildMiniBarView();
    }

    /** 待命時以小圖示貼齊所選螢幕側邊，點擊後回到主程式。 */
    private View buildIdleView() {
        container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setGravity(Gravity.CENTER);
        container.setBackground(rounded(hudSurfaceColor(), IDLE_HUD_SIZE_DP / 2f, getColor(R.color.hud_outline)));
        container.setContentDescription("待命 HUD，點擊開啟熊貓跑單輔助");
        container.setOnClickListener(view -> openMainApp());

        android.widget.ImageView appIcon = new android.widget.ImageView(this);
        appIcon.setImageResource(R.mipmap.ic_launcher_round);
        appIcon.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
        container.addView(appIcon, new LinearLayout.LayoutParams(dp(36), dp(36)));
        attachDrag(container);
        return container;
    }

    /** HUD v2 方案 A（收合態）：44dp 超薄橫條，平時騎車幾乎不擋地圖導航。 */
    private View buildMiniBarView() {
        container = new LinearLayout(this);
        container.setOrientation(LinearLayout.HORIZONTAL);
        container.setGravity(Gravity.CENTER_VERTICAL);
        container.setPadding(dp(8), dp(6), dp(6), dp(6));
        container.setBackground(rounded(hudSurfaceColor(), 18f, getColor(R.color.hud_outline)));

        // 左側資訊區（點一下就原地展開多單整列清單／詳情）
        LinearLayout infoTap = new LinearLayout(this);
        infoTap.setOrientation(LinearLayout.HORIZONTAL);
        infoTap.setGravity(Gravity.CENTER_VERTICAL);
        infoTap.setOnClickListener(v -> {
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            if ("idle".equals(hudState)) {
                // idle 尚未開單 → 直接叫出金額編輯器（與「▶ 開始」同 mode：start），不跳回主程式。
                openEditor("start");
                return;
            }
            switchPresentation("drawer");
        });

        miniBadgeView = new TextView(this);
        miniBadgeView.setText("1/1單");
        miniBadgeView.setTextColor(Color.WHITE);
        miniBadgeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        miniBadgeView.setTypeface(miniBadgeView.getTypeface(), android.graphics.Typeface.BOLD);
        miniBadgeView.setPadding(dp(6), dp(3), dp(6), dp(3));
        miniBadgeView.setBackground(rounded(getColor(R.color.hud_action), 8f, 0));
        infoTap.addView(miniBadgeView);

        miniFeeView = new TextView(this);
        miniFeeView.setText("$45");
        miniFeeView.setTextColor(hudPrimaryTextColor());
        miniFeeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        miniFeeView.setTypeface(miniFeeView.getTypeface(), android.graphics.Typeface.BOLD);
        miniFeeView.setPadding(dp(6), 0, dp(4), 0);
        infoTap.addView(miniFeeView);

        miniSubView = new TextView(this);
        miniSubView.setText("剩--分");
        miniSubView.setTextColor(getColor(R.color.hud_ok));
        miniSubView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        miniSubView.setSingleLine(true);
        infoTap.addView(miniSubView);

        TextView dragHandle = new TextView(this);
        dragHandle.setText("⋮⋮");
        dragHandle.setTextColor(hudMutedColor());
        dragHandle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        dragHandle.setGravity(Gravity.CENTER);
        dragHandle.setContentDescription("拖曳 HUD");
        dragHandle.setBackground(rounded(hudSecondaryColor(), 10f, getColor(R.color.hud_outline)));
        LinearLayout.LayoutParams dragLp = new LinearLayout.LayoutParams(dp(48), dp(48));
        dragLp.rightMargin = dp(4);
        container.addView(dragHandle, 0, dragLp);
        attachDragHandle(dragHandle);

        container.addView(infoTap, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        // 主動作鈕：多單時顯示「送達▾」展開整列清單；剩 1 單時顯示「完成」（沿用長按防誤觸）
        miniActionBtn = new TextView(this);
        miniActionBtn.setText(countRemainingOrders() > 1 ? "送達▾" : "完成");
        miniActionBtn.setTextColor(Color.WHITE);
        miniActionBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        miniActionBtn.setTypeface(miniActionBtn.getTypeface(), android.graphics.Typeface.BOLD);
        miniActionBtn.setGravity(Gravity.CENTER);
        miniActionBtn.setPadding(dp(10), dp(10), dp(10), dp(10));
        miniActionBtn.setMinimumHeight(dp(48));
        miniActionBtn.setBackground(rounded(getColor(R.color.hud_action), 12f, 0));
        miniActionBtn.setOnClickListener(v -> {
            int rem = countRemainingOrders();
            if (rem > 1) {
                v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
                switchPresentation("drawer");
                return;
            }
            if (lastLeg && confirmLongPress) {
                v.performHapticFeedback(android.view.HapticFeedbackConstants.LONG_PRESS);
                android.widget.Toast.makeText(this, "長按「完成」才會收工", android.widget.Toast.LENGTH_SHORT).show();
                return;
            }
            if (!miniActionBtn.isEnabled()) return;
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
            miniActionBtn.setEnabled(false);
            miniActionBtn.setText("完成…");
            if (engineFirst) {
                completeSelectedOrder();
            } else {
                pushAction("complete_delivery");
            }
        });
        miniActionBtn.setOnLongClickListener(v -> {
            int rem = countRemainingOrders();
            if (rem > 1) {
                switchPresentation("drawer");
                return true;
            }
            if (!miniActionBtn.isEnabled()) return true;
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CONFIRM);
            miniActionBtn.setEnabled(false);
            miniActionBtn.setText("完成…");
            if (engineFirst) {
                completeSelectedOrder();
            } else {
                pushAction("complete_delivery");
            }
            return true;
        });
        LinearLayout.LayoutParams actLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        actLp.leftMargin = dp(4);
        container.addView(miniActionBtn, actLp);

        // 「+」1 秒快選夾單鈕
        miniAddBtn = new TextView(this);
        miniAddBtn.setText("+");
        miniAddBtn.setTextColor(Color.WHITE);
        miniAddBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        miniAddBtn.setTypeface(miniAddBtn.getTypeface(), android.graphics.Typeface.BOLD);
        miniAddBtn.setGravity(Gravity.CENTER);
        miniAddBtn.setBackground(rounded(hudSecondaryColor(), 12f, getColor(R.color.hud_outline_strong)));
        miniAddBtn.setOnClickListener(v -> {
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            openEditor("add_on");
        });
        LinearLayout.LayoutParams addLp = new LinearLayout.LayoutParams(dp(48), dp(48));
        addLp.leftMargin = dp(4);
        container.addView(miniAddBtn, addLp);

        // 2026-12-21（使用者要求）：待機（尚未輸入金額）時沒有「首頁」，這裡補一顆回首頁鈕。
        miniHomeBtn = new TextView(this);
        miniHomeBtn.setText("首頁");
        miniHomeBtn.setTextColor(Color.WHITE);
        miniHomeBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        miniHomeBtn.setTypeface(miniHomeBtn.getTypeface(), android.graphics.Typeface.BOLD);
        miniHomeBtn.setGravity(Gravity.CENTER);
        miniHomeBtn.setPadding(dp(8), 0, dp(8), 0);
        miniHomeBtn.setBackground(rounded(hudSecondaryColor(), 12f, getColor(R.color.hud_outline_strong)));
        miniHomeBtn.setOnClickListener(v -> {
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            openMainApp();
        });
        miniHomeBtn.setMinimumHeight(dp(48));
        miniHomeBtn.setVisibility("idle".equals(hudState) ? View.VISIBLE : View.GONE);
        LinearLayout.LayoutParams homeLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, dp(48));
        homeLp.leftMargin = dp(4);
        container.addView(miniHomeBtn, homeLp);

        // 「⇥」靠邊縮成半隱藏耳朵
        miniPeekBtn = new TextView(this);
        miniPeekBtn.setText("⇥");
        miniPeekBtn.setTextColor(Color.parseColor("#D1D5DB"));
        miniPeekBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        miniPeekBtn.setGravity(Gravity.CENTER);
        miniPeekBtn.setOnClickListener(v -> {
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            if ("idle".equals(hudState)) {
                idleExpanded = false;
                showOverlay();
                return;
            }
            switchPresentation("peek");
        });
        miniPeekBtn.setMinimumHeight(dp(48));
        LinearLayout.LayoutParams peekLp = new LinearLayout.LayoutParams(dp(48), dp(48));
        peekLp.leftMargin = dp(2);
        container.addView(miniPeekBtn, peekLp);

        if ("idle".equals(hudState)) {
            // 待機中的超薄條只當「開單入口」：不給完成/+，避免誤觸。
            miniActionBtn.setVisibility(View.GONE);
            miniAddBtn.setVisibility(View.GONE);
        }

        attachDrag(container);
        return container;
    }

    /** HUD v2 方案 B：靠邊半隱藏側邊耳朵（僅 48dp 寬，幾乎零遮擋地圖，單擊彈回超薄條）。 */
    private View buildPeekEarView() {
        LinearLayout ear = new LinearLayout(this);
        ear.setOrientation(LinearLayout.VERTICAL);
        ear.setGravity(Gravity.CENTER);
        ear.setPadding(dp(6), dp(14), dp(6), dp(14));
        ear.setMinimumHeight(dp(68));
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(hudSurfaceColor());
        bg.setStroke(dp(2), getColor(R.color.hud_action));
        float r = dp(18);
        if ("right".equals(hudDockSide)) {
            bg.setCornerRadii(new float[]{r, r, 0, 0, 0, 0, r, r});
        } else {
            bg.setCornerRadii(new float[]{0, 0, r, r, r, r, 0, 0});
        }
        ear.setBackground(bg);

        peekDotView = new View(this);
        peekDotView.setBackground(rounded(getColor(R.color.hud_ok), 99f, getColor(R.color.hud_ok)));
        LinearLayout.LayoutParams dotLp = new LinearLayout.LayoutParams(dp(10), dp(10));
        dotLp.bottomMargin = dp(6);
        ear.addView(peekDotView, dotLp);

        peekCountView = new TextView(this);
        peekCountView.setText(String.valueOf(Math.max(1, countRemainingOrders())));
        peekCountView.setTextColor(Color.WHITE);
        // 2026-12-21（修正）：上方單數還原一般顯示——變大＋色塊改套在下方分鐘數。
        peekCountView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        peekCountView.setTypeface(peekCountView.getTypeface(), android.graphics.Typeface.BOLD);
        peekCountView.setGravity(Gravity.CENTER);
        ear.addView(peekCountView);

        peekTimeView = new TextView(this);
        // 2026-12-21（修正3）：下方分鐘數＋滿寬色塊；autosize 12–26sp 保證任何位數不截斷，
        // <API26 回退固定 22sp。負號由 updatePeekTime 的 abs() 處理（色塊顏色代表超時狀態）。
        peekTimeView.setTextColor(0xFF171717);
        peekTimeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 22);
        peekTimeView.setTypeface(peekTimeView.getTypeface(), android.graphics.Typeface.BOLD);
        peekTimeView.setGravity(Gravity.CENTER);
        peekTimeView.setPadding(dp(2), dp(2), dp(2), dp(2));
        if (Build.VERSION.SDK_INT >= 26) {
            peekTimeView.setAutoSizeTextTypeUniformWithConfiguration(12, 26, 1, TypedValue.COMPLEX_UNIT_SP);
        }
        peekTimeView.setSingleLine(true);
        peekTimeView.setEllipsize(android.text.TextUtils.TruncateAt.END);
        peekTimeView.setVisibility(View.GONE);
        // 2026-12-21（修正3）：色塊滿寬，autosize 才有固定寬度可收縮字級。
        LinearLayout.LayoutParams timeLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT);
        timeLp.topMargin = dp(2);
        peekTimeView.setLayoutParams(timeLp);
        ear.addView(peekTimeView);
        if ("idle".equals(hudState)) {
            peekCountView.setText("--");
        }

        // 小耳朵單點不再有任何動作；雙擊才展開成 44dp 超薄條（雙擊由 attachDrag 的 GestureDetector 觸發）。
        peekRootView = ear;
        container = ear;
        return ear;
    }

    /** HUD v2 方案 A（展開態）：焦點指標卡 ＋ 可捲動整列多單送達清單（支援 1～X 單，各單即時專法金額）。 */
    private View buildDrawerView() {
        container = new LinearLayout(this);
        container.setOrientation(LinearLayout.VERTICAL);
        container.setPadding(dp(10), dp(8), dp(10), dp(8));
        container.setBackground(rounded(hudSurfaceColor(), 18f, getColor(R.color.hud_outline)));

        // 頂部標題列：左「多單清單」、右「首頁」＋「收合▴」
        LinearLayout header = new LinearLayout(this);
        header.setOrientation(LinearLayout.HORIZONTAL);
        header.setGravity(Gravity.CENTER_VERTICAL);

        drawerHeaderTitle = new TextView(this);
        drawerHeaderTitle.setText("多單清單");
        drawerHeaderTitle.setTextColor(Color.WHITE);
        drawerHeaderTitle.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        drawerHeaderTitle.setTypeface(drawerHeaderTitle.getTypeface(), android.graphics.Typeface.BOLD);
        header.addView(drawerHeaderTitle, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));

        TextView openApp = new TextView(this);
        openApp.setText("首頁");
        openApp.setTextColor(Color.WHITE);
        openApp.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        openApp.setTypeface(openApp.getTypeface(), android.graphics.Typeface.BOLD);
        openApp.setPadding(dp(10), dp(8), dp(10), dp(8));
        openApp.setMinimumHeight(dp(48));
        openApp.setBackground(rounded(hudSecondaryColor(), 10f, getColor(R.color.hud_outline)));
        openApp.setOnClickListener(view -> openMainApp());
        header.addView(openApp);

        drawerCollapseBtn = new TextView(this);
        drawerCollapseBtn.setText("收合▴");
        drawerCollapseBtn.setTextColor(Color.WHITE);
        drawerCollapseBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        drawerCollapseBtn.setTypeface(drawerCollapseBtn.getTypeface(), android.graphics.Typeface.BOLD);
        drawerCollapseBtn.setPadding(dp(10), dp(8), dp(10), dp(8));
        drawerCollapseBtn.setMinimumHeight(dp(48));
        drawerCollapseBtn.setBackground(rounded(getColor(R.color.hud_action), 10f, 0));
        drawerCollapseBtn.setOnClickListener(v -> {
            v.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK);
            switchPresentation("mini");
        });
        LinearLayout.LayoutParams colLp = new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT,
                LinearLayout.LayoutParams.WRAP_CONTENT
        );
        colLp.leftMargin = dp(6);
        header.addView(drawerCollapseBtn, colLp);
        container.addView(header);

        // 精簡焦點摘要列（大字即時專法金額 + 已服務計時）
        feeView = new TextView(this);
        feeView.setText("--");
        feeView.setTextColor(Color.WHITE);
        feeView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 24);
        feeView.setTypeface(feeView.getTypeface(), android.graphics.Typeface.BOLD);
        container.addView(feeView);

        orderView = new TextView(this);
        orderView.setText("--");
        orderView.setTextColor(hudMutedColor());
        orderView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        container.addView(orderView);

        // 三張指標卡（估時 / 模型預估 / 剩餘）
        metricsRow = new LinearLayout(this);
        metricsRow.setOrientation(LinearLayout.HORIZONTAL);
        metricsRow.setPadding(0, dp(4), 0, 0);
        platformCard = hudMetricCard("估時", getColor(R.color.hud_metric_platform), getColor(R.color.hud_metric_platform_label), getColor(R.color.hud_metric_platform_value));
        modelCard = hudMetricCard("模型預估", getColor(R.color.hud_metric_model), getColor(R.color.hud_metric_model_label), getColor(R.color.hud_metric_model_value));
        remainCard = hudMetricCard("剩餘", getColor(R.color.hud_metric_remain), getColor(R.color.hud_metric_remain_label), getColor(R.color.hud_metric_remain_value));
        platformLabel = (TextView) platformCard.getChildAt(0);
        platformValue = (TextView) platformCard.getChildAt(1);
        modelValue = (TextView) modelCard.getChildAt(1);
        remainValue = (TextView) remainCard.getChildAt(1);
        metricsRow.addView(platformCard, pillParams(0));
        metricsRow.addView(modelCard, pillParams(1));
        metricsRow.addView(remainCard, pillParams(1));
        container.addView(metricsRow);

        efficiencyView = new TextView(this);
        efficiencyView.setText("--");
        efficiencyView.setTextColor(hudMutedColor());
        efficiencyView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
        efficiencyView.setPadding(0, dp(3), 0, dp(4));
        container.addView(efficiencyView);

        // 可捲動整列多單送達清單（4 單、5 單…第 X 單皆整齊好按不爆框）
        android.widget.ScrollView listScroll = new android.widget.ScrollView(this);
        drawerOrderList = new LinearLayout(this);
        drawerOrderList.setOrientation(LinearLayout.VERTICAL);
        listScroll.addView(drawerOrderList);
        int maxListHeight = dp(268);
        int estimatedRows = Math.max(1, lastEngineOrders.size());
        int scrollHeight = estimatedRows > 5 ? maxListHeight : ViewGroupHeightWrap();
        container.addView(listScroll, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT,
                scrollHeight
        ));

        // 底部動作列：「+ 夾單」與「⇥ 靠邊藏起」
        LinearLayout actions = new LinearLayout(this);
        actions.setOrientation(LinearLayout.HORIZONTAL);
        actions.setPadding(0, dp(6), 0, 0);

        addOnButton = hudButton("+ 夾單", hudSecondaryColor());
        addOnButton.setOnClickListener(view -> openEditor("add_on"));
        actions.addView(addOnButton);

        Button startBtn = hudButton("▶ 開始", hudSecondaryColor());
        startBtn.setOnClickListener(view -> openEditor("start"));
        actions.addView(startBtn);

        Button peekBtn = hudButton("⇥ 收邊", hudSecondaryColor());
        peekBtn.setOnClickListener(view -> switchPresentation("peek"));
        actions.addView(peekBtn);

        container.addView(actions);
        attachDrag(container);
        return container;
    }
    /** 指標丸：圓角底色 + 單行粗體（HUD 用來區分「平台／模型／剩餘」三個來源）。 */
    /**
     * 指標卡：上排小標籤（平台預估／模型預估／剩餘）＋下排大數字，各自底色與字色，
     * 讓「數字是誰說的」一眼分辨（使用者 2026-11-23 要求：色塊對比鮮明、用不同顏色）。
     */
    private LinearLayout hudMetricCard(String label, int background, int labelColor, int valueColor) {
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setGravity(Gravity.CENTER);
        card.setPadding(dp(6), dp(5), dp(6), dp(5));
        card.setBackground(rounded(background, 12f, background));

        TextView labelView = new TextView(this);
        labelView.setText(label);
        labelView.setTextColor(labelColor);
        labelView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 10);
        labelView.setSingleLine(true);
        labelView.setGravity(Gravity.CENTER);
        card.addView(labelView);

        TextView valueView = new TextView(this);
        valueView.setText("--");
        valueView.setTextColor(valueColor);
        valueView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        valueView.setTypeface(valueView.getTypeface(), android.graphics.Typeface.BOLD);
        valueView.setSingleLine(true);
        valueView.setGravity(Gravity.CENTER);
        card.addView(valueView);
        return card;
    }

    /** 指標丸的排版參數：weight 1 均分，marginLeft 當間距。 */
    private LinearLayout.LayoutParams pillParams(int marginLeft) {
        LinearLayout.LayoutParams params = new LinearLayout.LayoutParams(0,
                LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        params.setMargins(dp(marginLeft == 0 ? 0 : 6), 0, 0, 0);
        return params;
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
        /*
         * H8：Android 事件先子後父，DOWN 落在按鈕上時父層的 OnTouchListener 完全收不到，
         * 所以「點按鈕」不會送出 hudTouch，JS 的「回精簡計時」就不會被重置。
         * 在每顆按鈕自己補一次通知（return false 不影響 click）。
         */
        button.setOnTouchListener((view, event) -> {
            if (event.getActionMasked() == MotionEvent.ACTION_DOWN) {
                notifyHudTouch();
            }
            return false;
        });
        return button;
    }

    /** 通知 JS：使用者碰了 HUD（用來重置「自動回精簡」計時）。 */
    private void notifyHudTouch() {
        Intent touchEvent = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
        touchEvent.putExtra("type", "hudTouch");
        sendBroadcast(touchEvent);
    }

    private void attachDrag(View view) {
        attachDrag(view, null);
    }

    /** 拖曳觸控＋選用雙擊回呼；拖曳超過 touchSlop 後放手絕不觸發點擊／雙擊。 */
    private void attachDrag(View view, final Runnable onDoubleTap) {
        view.setOnTouchListener(new View.OnTouchListener() {
            private int startX;
            private int startY;
            private float touchX;
            private float touchY;
            private boolean moved;
            private android.view.GestureDetector gestureDetector;

            private void ensureGestureDetector() {
                if (onDoubleTap == null || gestureDetector != null) return;
                gestureDetector = new android.view.GestureDetector(HudOverlayService.this,
                        new android.view.GestureDetector.SimpleOnGestureListener() {
                            @Override
                            public boolean onDoubleTap(MotionEvent e) {
                                return true; // 允許後續 onDoubleTapEvent
                            }

                            @Override
                            public boolean onDoubleTapEvent(MotionEvent e) {
                                // 第二下放開、且這串觸控沒拖曳過 → 才算雙擊（拖曳絕不觸發）。
                                if (e.getActionMasked() == MotionEvent.ACTION_UP && !moved) {
                                    onDoubleTap.run();
                                }
                                return true;
                            }
                        });
            }

            @Override
            public boolean onTouch(View v, MotionEvent event) {
                WindowManager.LayoutParams params = (WindowManager.LayoutParams) v.getLayoutParams();
                int action = event.getActionMasked();
                boolean isUpOrCancel = action == MotionEvent.ACTION_UP || action == MotionEvent.ACTION_CANCEL;
                if (onDoubleTap != null && !isUpOrCancel) {
                    ensureGestureDetector();
                    gestureDetector.onTouchEvent(event);
                }
                switch (action) {
                    case MotionEvent.ACTION_DOWN:
                        moved = false;
                        startX = params.x;
                        startY = params.y;
                        touchX = event.getRawX();
                        touchY = event.getRawY();
                        // 任何觸碰都算互動：通知 JS 重置「自動回精簡」計時。
                        // 否則使用者剛碰完 HUD、20 秒一到就被縮回（回報：點下去就變精簡版）。
                        Intent touchEvent = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
                        touchEvent.putExtra("type", "hudTouch");
                        sendBroadcast(touchEvent);
                        return false;
                    case MotionEvent.ACTION_MOVE:
                        int dx = (int) (event.getRawX() - touchX);
                        int dy = (int) (event.getRawY() - touchY);
                        if (Math.abs(dx) > dp(6) || Math.abs(dy) > dp(6)) {
                            moved = true;
                            hudDragging = true;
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
                        // #4：放開時若靠邊就吸附（像其他懸浮視窗一樣貼齊左右邊緣）。
                        hudDragging = false;
                        lastDragEndAtMs = SystemClock.elapsedRealtime();
                        notifyHudTouch();
                        snapToEdge(v, params);
                        getSharedPreferences(HUD_PREFS, MODE_PRIVATE).edit()
                                .putInt(PREF_X, params.x)
                                .putInt(PREF_Y, params.y)
                                .apply();
                        if (onDoubleTap != null) {
                            ensureGestureDetector();
                            gestureDetector.onTouchEvent(event);
                        }
                        // 拖曳過（>touchSlop）→ 吃掉 UP 擋掉 performClick；純點擊 → 放行。
                        return moved;
                    default:
                        return false;
                }
            }
        });
    }

    private void attachDragHandle(View handle) {
        handle.setOnTouchListener(new View.OnTouchListener() {
            private int startX;
            private int startY;
            private float touchX;
            private float touchY;
            private boolean moved;

            @Override
            public boolean onTouch(View view, MotionEvent event) {
                if (overlayView == null) return false;
                WindowManager.LayoutParams params = (WindowManager.LayoutParams) overlayView.getLayoutParams();
                switch (event.getActionMasked()) {
                    case MotionEvent.ACTION_DOWN:
                        startX = params.x;
                        startY = params.y;
                        touchX = event.getRawX();
                        touchY = event.getRawY();
                        moved = false;
                        hudDragging = false;
                        notifyHudTouch();
                        return true;
                    case MotionEvent.ACTION_MOVE:
                        int dx = Math.round(event.getRawX() - touchX);
                        int dy = Math.round(event.getRawY() - touchY);
                        if (!moved && Math.abs(dx) <= dp(6) && Math.abs(dy) <= dp(6)) return true;
                        moved = true;
                        hudDragging = true;
                        params.x = startX + dx;
                        params.y = startY + dy;
                        clampToScreen(overlayView, params);
                        try {
                            windowManager.updateViewLayout(overlayView, params);
                        } catch (Exception error) {
                            Log.w(TAG, "could not drag HUD using its handle", error);
                        }
                        return true;
                    case MotionEvent.ACTION_UP:
                    case MotionEvent.ACTION_CANCEL:
                        hudDragging = false;
                        lastDragEndAtMs = SystemClock.elapsedRealtime();
                        notifyHudTouch();
                        if (moved) {
                            snapToEdge(overlayView, params);
                            getSharedPreferences(HUD_PREFS, MODE_PRIVATE).edit()
                                    .putInt(PREF_X, params.x)
                                    .putInt(PREF_Y, params.y)
                                    .apply();
                        }
                        return true;
                    default:
                        return true;
                }
            }
        });
    }

    /* ---------------------------------------------------------------- */
    /* 輸入編輯器（開始配送 / 加單）                                      */
    /* ---------------------------------------------------------------- */

    /** HUD 只能待在螢幕內，避免被拖出去就再也點不到。 */
    /** #4：把浮窗吸附到最近的左右邊界（距離 < 28dp 才算），並記住靠左或靠右供側邊耳對齊。 */
    private void snapToEdge(View view, WindowManager.LayoutParams params) {
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        int width = view.getWidth() > 0 ? view.getWidth() : dp(200);
        boolean rightSide = (params.x + width / 2) >= (metrics.widthPixels / 2);
        int maxX = Math.max(0, metrics.widthPixels - width);
        int margin = dp(28);
        /*
         * 側邊一律取「放手時中心離哪邊近」：待機、跑單、側邊耳共用 hudDockSide 這一個真相。
         * 之前跑單拖到左邊只改側邊耳旗標、不改 hudDockSide，回待機時就跳回右邊（忽然左右）。
         */
        applyDockSide(rightSide ? "right" : "left");
        if ("idle".equals(hudState)) {
            params.x = rightSide ? maxX : 0;
            try {
                windowManager.updateViewLayout(view, params);
            } catch (Exception error) {
                Log.w(TAG, "could not dock idle HUD", error);
            }
            return;
        }
        // 使用者刻意推到「出界區」（只留一條邊看地圖）就尊重它，不要吸回全可見。
        if (params.x < 0 || params.x > maxX) {
            return;
        }
        if (params.x <= margin) {
            params.x = 0;
        } else if (params.x >= maxX - margin) {
            params.x = maxX;
        } else {
            return;
        }
        try {
            windowManager.updateViewLayout(view, params);
        } catch (Exception ignored) {
        }
    }

    /** 記住靠邊側；只有真的變了才寫檔＋廣播前端，避免左右來回。 */
    private void applyDockSide(String side) {
        if (side == null || side.equals(hudDockSide)) return;
        hudDockSide = side;
        getSharedPreferences(HUD_PREFS, MODE_PRIVATE).edit()
                .putString(PREF_DOCK_SIDE, side)
                .apply();
        Intent dockEvent = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
        dockEvent.putExtra("type", "hudDockSideChanged");
        dockEvent.putExtra("payload", "\"" + side + "\"");
        sendBroadcast(dockEvent);
    }

    /** 目前靠邊側（給前端啟動／回前景時對帳）。 */
    public static String currentDockSide(Context context) {
        String side = context.getSharedPreferences(HUD_PREFS, MODE_PRIVATE)
                .getString(PREF_DOCK_SIDE, "right");
        return "left".equals(side) ? "left" : "right";
    }
    /**
     * 允許把 HUD 拖到「部分出界」：只要還留 SLIVER dp 在畫面上就點得到。
     *
     * 為什麼改：使用者 2026-11-23 問「為什麼不能移到視窗外」——原本整塊被夾在螢幕內，
     * 想看地圖時只能拖到邊邊，還是擋住內容。現在可以推到只剩一條邊，
     * 兼顧「不擋畫面」與「不會叫不回來」。
     */
    private void clampToScreen(View view, WindowManager.LayoutParams params) {
        android.util.DisplayMetrics metrics = getResources().getDisplayMetrics();
        int width = view.getWidth() > 0 ? view.getWidth() : dp(200);
        int height = view.getHeight() > 0 ? view.getHeight() : dp(120);
        int keep = Math.min(dp(52), Math.max(dp(28), width / 4));
        int minX = -(width - keep);
        int maxX = metrics.widthPixels - keep;
        int minY = -(height - keep);
        int maxY = metrics.heightPixels - keep;
        params.x = Math.max(minX, Math.min(maxX, params.x));
        params.y = Math.max(minY, Math.min(maxY, params.y));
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
            // H1：re-attach 會呼叫 showOverlay()，它又排一份自己；removeCallbacks 清不掉本次 run 尾端那份 →
            // 每重建一次就多一個計時器，最後每幾秒重建懸浮窗（畫面閃、觸控被吞）＝「久了像當機」。
            mainHandler.removeCallbacks(this);
            if (overlayView != null) {
                // 螢幕關閉時 isShown() 一定是 false，此時 reattach 沒有意義又耗電。
                android.os.PowerManager power = (android.os.PowerManager) getSystemService(POWER_SERVICE);
                boolean screenOn = power == null || power.isInteractive();
                if (!screenOn) {
                    mainHandler.postDelayed(this, 3000);
                    return;
                }
                boolean shown = overlayView.isShown();
                boolean cooledDown = System.currentTimeMillis() - lastReattachAt > 10000;
                if (!shown && cooledDown) {
                    Log.w(TAG, "overlay not visible -> reattach to top");
                    lastReattachAt = System.currentTimeMillis();
                    reattachOverlay();
                    // 重建後由 showOverlay() 負責下一次排程，這裡不要再補一份（否則計時器會疊加）。
                    return;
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

    /* ------------------------------------------------------------------ */
    /* 加單建議（使用者指定：目標 4.1 元/分、稀釋容許 15%、預設順路）        */
    /* ------------------------------------------------------------------ */
    private static final double ADDON_TARGET_CPM_DEFAULT = 4.1d;
    private static final double ADDON_DILUTION_TOLERANCE = 0.15d;

    /** 加單建議的計算結果。 */
    private static final class AddOnAdvice {
        String text = "";
        int color = 0;
        double cpm = 0d;
        double dilution = 0d;
    }

    /**
     * 依「目前整趟」+「新單金額/時間」+「順路或繞路」算出加單後的每分鐘產值與建議。
     * 順路＝時間重疊（整趟 = 已跑 + max(剩餘, 新單時間)）；繞路＝整趟 = 已跑 + 剩餘 + 新單時間。
     */
    /** 本單還剩幾分鐘（用預計分鐘 - 已服務，最少 0）。 */
    private int remainingLegMinutes(long elapsedSeconds) {
        // 剩餘以「模型預估（P80）」為基準；沒有模型值時才退回平台 ETA。
        int basisMinutes = legModelMinutes > 0 ? legModelMinutes : legEstMinutes;
        if (basisMinutes <= 0) return 0;
        long whole = elapsedSeconds / 60L;
        long remainder = elapsedSeconds % 60L;
        long minutesServed = whole + (remainder >= 30 ? 1 : 0);
        return (int) Math.max(0L, basisMinutes - minutesServed);
    }

    /**
     * 第二行：預估金額 ｜ 剩 X 分（八成 Y 分內完成）
     *
     * 顏色規則（騎車時要能掃一眼判斷）：
     * - 已服務 < P80：正常色
     * - 已服務 ≥ P80：黃色（超過「八成」時間，開始落後）
     * - 已服務 ≥ P90：紅色並加「⚠ 超時風險」
     */
    /**
     * 更新三顆指標丸：平台預估（灰）／模型預估（品牌粉）／剩餘（白→黃→紅）。
     *
     * 為什麼要分開：使用者 2026-11-23 回饋「八成幾分內完成」不專業且來源不明；
     * 模型預估是我們用 816 筆明細＋店家係數算出來的，應該跟平台說的分開、用顏色標示。
     */
    private void updateMetricPills(long elapsedSeconds) {
        if (metricsRow != null) {
            metricsRow.setVisibility(legEstMinutes > 0 || legModelMinutes > 0 ? View.VISIBLE : View.GONE);
        }
        int remaining = remainingLegMinutes(elapsedSeconds);
        long whole = elapsedSeconds / 60L;
        long served = whole + (elapsedSeconds % 60L >= 30 ? 1 : 0);

        if (platformLabel != null) {
            String srcLabel = "platform".equals(legEstSource) ? "平台預估"
                    : "manual".equals(legEstSource) ? "手動估時" : "歷史參考";
            platformLabel.setText(srcLabel);
        }
        if (platformValue != null) {
            platformValue.setText(legEstMinutes > 0 ? legEstMinutes + " 分" : "--");
        }
        if (modelValue != null) {
            modelValue.setText(legModelMinutes > 0 ? legModelMinutes + " 分" : "--");
        }
        if (remainValue != null) {
            boolean risky = legP90Minutes > 0 && served >= legP90Minutes;
            boolean behind = legP80Minutes > 0 && served >= legP80Minutes;
            int background = getColor(risky ? R.color.hud_metric_danger
                    : behind ? R.color.hud_metric_warn : R.color.hud_metric_remain);
            int valueColor = getColor(risky ? R.color.hud_metric_danger_value
                    : behind ? R.color.hud_metric_warn_value : R.color.hud_metric_remain_value);
            remainValue.setText(remaining > 0 ? remaining + " 分" : (risky ? "超時" : "0 分"));
            remainValue.setTextColor(valueColor);
            if (remainCard != null) remainCard.setBackground(rounded(background, 12f, background));
        }
    }

    /**
     * 合併係數：明細種子（payload 帶來的 ratio/樣本數）＋ 本地戰績回灌，再收縮。
     * 這是「戰績回灌」真正生效的地方：跑越多次，越接近你自己的實際速度。
     */
    private double mergedRatioOf(String prefix) {
        if (prefix == null || prefix.isEmpty()) return 1d;
        double seedRatio = storeRatioOf(prefix);
        int seedSamples = storeSamples.optInt(prefix, 0);
        try {
            if (engine == null) engine = DeliveryEngine.get(this);
            return engine.mergedStoreRatio(prefix, seedSamples, seedRatio);
        } catch (Exception error) {
            Log.w(TAG, "mergedRatioOf failed", error);
            return seedRatio;
        }
    }

    /**
     * 解析 HUD 輸入的金額（與前端 parseFeeInput 同一條規則）。
     * 無論是否有小數點，都取數字字串並將末兩位視為「分」。
     */
    private double parseFeeText(String text) {
        String digits = text == null ? "" : text.replaceAll("[^0-9]", "").replaceFirst("^0+(?=\\d)", "");
        return digits.isEmpty() ? 0d : parseDoubleSafe(digits) / 100d;
    }

    /** 依金額推估分鐘（與前端 estimateMinutesFromFee 同一條公式）。 */
    private int estimateMinutesNative(double fee) {
        if (fee <= 0) return 0;
        double rate = legalPerMinuteRate > 0 ? legalPerMinuteRate : 4.0833d;
        double floor = legalFloorReward > 0 ? legalFloorReward : 45d;
        int floorMinutes = Math.max(1, (int) Math.floor(floor / rate));
        if (fee <= floor) return floorMinutes;
        return Math.max(floorMinutes + 1, (int) Math.round(fee / rate));
    }

    /** 常用店的時間係數（沒有資料回 1）。 */
    private double storeRatioOf(String prefix) {
        if (prefix == null || prefix.isEmpty()) return 1d;
        double value = storeRatios.optDouble(prefix, 1d);
        if (!Double.isFinite(value) || value <= 0) return 1d;
        return Math.max(0.6d, Math.min(2.0d, value));
    }

    /** 安全解析數字（HUD 自帶鍵盤只會產生數字與小數點）。 */
    private static double parseDoubleSafe(String text) {
        try {
            return Double.parseDouble(text == null ? "" : text.trim());
        } catch (Exception ignored) {
            return 0d;
        }
    }

    private AddOnAdvice computeAddOnAdvice(double amount, double newMinutes, boolean detour) {
        AddOnAdvice result = new AddOnAdvice();
        if (amount <= 0 || newMinutes <= 0) {
            result.text = "填入金額與時間後會顯示建議";
            result.color = hudMutedColor();
            return result;
        }
        double baseFee = displayPayload.optDouble("feeValue", 0d);
        double plannedMinutes = displayPayload.optDouble("projectedTotalSeconds", 0d) / 60d;
        if (plannedMinutes <= 0) plannedMinutes = newMinutes;
        double elapsedMinutes = Math.max(0d, displayPayload.optLong("runElapsedSeconds", 0L) / 60d);
        double remainingMinutes = Math.max(0d, plannedMinutes - elapsedMinutes);
        double newTotalMinutes = detour
                ? elapsedMinutes + remainingMinutes + newMinutes
                : elapsedMinutes + Math.max(remainingMinutes, newMinutes);
        double newFee = baseFee + amount;
        double cpm = newFee / Math.max(0.1d, newTotalMinutes);
        double originalCpm = baseFee > 0 && plannedMinutes > 0 ? baseFee / plannedMinutes : 0d;
        double dilution = originalCpm > 0 ? (originalCpm - cpm) / originalCpm : 0d;
        // 加單建議的目標與稀釋容許都可由前端設定（預設 4.1 元/分、15%）。
        double target = displayPayload.optDouble("addOnTargetPerMinute",
                displayPayload.optDouble("targetPerMinute", ADDON_TARGET_CPM_DEFAULT));
        double tolerance = displayPayload.optDouble("dilutionTolerance", ADDON_DILUTION_TOLERANCE);
        if (tolerance <= 0d) tolerance = ADDON_DILUTION_TOLERANCE;
        if (target <= 0) target = ADDON_TARGET_CPM_DEFAULT;

        String verdict;
        int color;
        if (amount < legalFloorReward) {
            verdict = String.format(Locale.US, "不建議　單筆 $%.0f 低於 $%.0f 地板", amount, legalFloorReward);
            color = getColor(R.color.hud_destructive);
        } else if (cpm >= target && dilution <= 0d) {
            verdict = String.format(Locale.US, "建議接　多 $%.0f、時間沒被拖長", amount);
            color = getColor(R.color.hud_ok);
        } else if (cpm >= target && dilution <= tolerance) {
            verdict = String.format(Locale.US, "可接　會稀釋 %.0f%%（仍在 %.0f%% 內）", dilution * 100d, tolerance * 100d);
            color = getColor(R.color.hud_warn);
        } else {
            verdict = String.format(Locale.US, "不建議　$%.2f/分 低於目標 $%.1f/分", cpm, target);
            color = getColor(R.color.hud_destructive);
        }
        result.text = String.format(Locale.US, "加單後 $%.0f / %.0f 分 → $%.2f/分（目標 $%.1f）\n%s",
                newFee, (double) Math.round(newTotalMinutes), cpm, target, verdict);
        result.color = color;
        result.cpm = cpm;
        result.dilution = dilution;
        return result;
    }

    private void openEditor(String kind) {
        if ("running".equals(hudState)) notifyHudExpanded();
        pendingActionKind = kind;
        removeEditor();
        JSONObject savedDraft = getEditorDraft(this, kind);
        boolean hasSavedDraft = savedDraft.has("amount");

        LinearLayout panel = new LinearLayout(this);
        panel.setOrientation(LinearLayout.VERTICAL);
        panel.setPadding(dp(12), dp(12), dp(12), dp(12));
        panel.setBackground(rounded(hudSurfaceColor(), 18f, getColor(R.color.hud_outline)));

        boolean isAddOn = "add_on".equals(kind);
        TextView label = new TextView(this);
        label.setText(isAddOn ? "選夾單金額（常用快選）" : "選新單總金額（常用快選）");
        label.setTextColor(Color.WHITE);
        label.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        panel.addView(label);

        EditText fee = new EditText(this);
        fee.setHint("金額");
        /*
         * 夾單預設值（使用者指定）：1 單、45 元、11 分。
         * 45 元正好是專法地板（11 分內都是 45），所以預設 11 分＝不低估也不高估。
         */
        String defaultFee = "";
        String defaultMinutes = "";
        String prefillFee = hasSavedDraft
                ? savedDraft.optString("amount", "")
                : (isAddOn ? defaultFee : (editorPrefillAmount.isEmpty() ? defaultFee : editorPrefillAmount));
        String prefillMinutes = hasSavedDraft
                ? savedDraft.optString("minutes", "")
                : (isAddOn ? defaultMinutes : (editorPrefillMinutes.isEmpty() ? defaultMinutes : editorPrefillMinutes));
        if (!prefillFee.isEmpty() && !prefillFee.contains(".")) {
            prefillFee = String.format(java.util.Locale.US, "%.2f", parseDoubleSafe(prefillFee));
        }
        feeLock = true;
        fee.setText(prefillFee);
        feeLock = false;
        fee.setInputType(InputType.TYPE_CLASS_NUMBER | InputType.TYPE_NUMBER_FLAG_DECIMAL);
        fee.setTextColor(Color.WHITE);
        fee.setHintTextColor(hudMutedColor());
        int highlight = getColor(R.color.hud_highlight);
        fee.setBackgroundTintList(new android.content.res.ColorStateList(
                new int[][]{new int[]{android.R.attr.state_focused}, new int[]{}},
                new int[]{highlight, getColor(R.color.hud_outline)}));
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && fee.getTextCursorDrawable() != null) {
            android.graphics.drawable.Drawable cursor = fee.getTextCursorDrawable().mutate();
            cursor.setTint(highlight);
            fee.setTextCursorDrawable(cursor);
        }

        EditText minutes = new EditText(this);
        minutes.setHint("預估分鐘");
        minutes.setText(prefillMinutes);
        minutes.setInputType(InputType.TYPE_CLASS_NUMBER);
        minutes.setTextColor(Color.WHITE);
        minutes.setHintTextColor(hudMutedColor());
        minutes.setBackgroundTintList(new android.content.res.ColorStateList(
                new int[][]{new int[]{android.R.attr.state_focused}, new int[]{}},
                new int[]{highlight, getColor(R.color.hud_outline)}));

        // 金額快選面板：金額／分鐘欄只做顯示，不再接受手動輸入（數字鍵盤已移除）。
        fee.setKeyListener(null);
        minutes.setKeyListener(null);
        fee.setFocusable(false);
        minutes.setFocusable(false);
        fee.setLongClickable(false);
        minutes.setLongClickable(false);

        // 追蹤上一次自動帶出的分鐘與使用者是否手動覆寫（點快選金額後由 fee 的 TextWatcher 自動重算）。
        final String[] lastAutoMinutes = {""};
        final boolean[] minutesManual = {!minutes.getText().toString().trim().isEmpty()
                && (hasSavedDraft
                ? "manual".equals(savedDraft.optString("minutesSource", ""))
                : !isAddOn && "manual".equals(displayPayload.optString("editorMinutesSource", "")))};
        LinearLayout fieldRow = new LinearLayout(this);
        fieldRow.setOrientation(LinearLayout.HORIZONTAL);
        LinearLayout.LayoutParams feeParams = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 3f);
        LinearLayout.LayoutParams minuteParams = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 2f);
        minuteParams.setMargins(dp(8), 0, 0, 0);
        fieldRow.addView(fee, feeParams);
        // 分鐘步進器（2026-12-25 大翻修）：分鐘欄只做顯示、無鍵盤；改用 −/+ 大鍵手動調整，
        // 48dp 寬 × 56dp 高，防水殼戴手套也按得準；點步進即標記手動覆寫，不再被金額自動重算覆蓋。
        Button minutesMinus = hudButton("−", hudSecondaryColor());
        minutesMinus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        minutesMinus.setContentDescription("分鐘減一");
        minutesMinus.setLayoutParams(new LinearLayout.LayoutParams(dp(48), dp(56)));
        minutesMinus.setOnClickListener(view -> {
            int cur = (int) Math.round(parseDoubleSafe(minutes.getText().toString()));
            minutes.setText(String.valueOf(Math.max(1, cur - 1)));
            minutesManual[0] = true;
        });
        fieldRow.addView(minutesMinus);
        fieldRow.addView(minutes, minuteParams);
        Button minutesPlus = hudButton("+", hudSecondaryColor());
        minutesPlus.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18);
        minutesPlus.setContentDescription("分鐘加一");
        minutesPlus.setLayoutParams(new LinearLayout.LayoutParams(dp(48), dp(56)));
        minutesPlus.setOnClickListener(view -> {
            int cur = (int) Math.round(parseDoubleSafe(minutes.getText().toString()));
            minutes.setText(String.valueOf(cur + 1));
            minutesManual[0] = true;
        });
        fieldRow.addView(minutesPlus);
        panel.addView(fieldRow);



        /*
         * 金額快選（2026-12-17 改版）：移除數字鍵盤與「近單／遠單」，
         * 改吃 feePresetStats（Web 側 computeFeePresetStats 已依加權使用次數由多到少排序；
         * 若欄位帶 count／score 也再做一次明確降冪，最多的排最前）。
         * 每頁 9 顆（3 排 × 3 顆）純金額按鈕（2026-12-21：刪「約 N 分」第二行、整數不顯示小數、
         * 16sp、高 50dp；Web 端統計上限前 10→前 15），底部「⌂回首頁／◀／頁碼／▶」切換次常用金額。
         * feePresetStats 為空（舊 payload）時退回 feePresets 清單，行為不變。
         */
        java.util.List<org.json.JSONObject> presetStats = new java.util.ArrayList<>();
        for (int i = 0; i < feePresetStats.length(); i += 1) {
            org.json.JSONObject stat = feePresetStats.optJSONObject(i);
            if (stat == null || stat.optDouble("fee", 0d) <= 0) continue;
            presetStats.add(stat);
        }
        if (presetStats.size() > 1 && (presetStats.get(0).has("count") || presetStats.get(0).has("score"))) {
            java.util.Collections.sort(presetStats, (a, b) -> {
                String key = a.has("count") && b.has("count") ? "count" : "score";
                return Double.compare(b.optDouble(key, 0d), a.optDouble(key, 0d));
            });
        }
        if (presetStats.isEmpty()) {
            for (double preset : feePresets) {
                if (preset <= 0) continue;
                org.json.JSONObject fallbackStat = new org.json.JSONObject();
                try {
                    fallbackStat.put("fee", preset);
                } catch (org.json.JSONException ignored) {
                }
                presetStats.add(fallbackStat);
            }
        }

        final int presetPageSize = 9; // 2026-12-21：2 排 × 3 → 3 排 × 3，一頁放更多常用金額
        editorPresetPage = 0;
        editorPresetPageCount = Math.max(1, (presetStats.size() + presetPageSize - 1) / presetPageSize);

        LinearLayout presetGrid = new LinearLayout(this);
        presetGrid.setOrientation(LinearLayout.VERTICAL);
        panel.addView(presetGrid);

        LinearLayout pagerRow = new LinearLayout(this);
        pagerRow.setOrientation(LinearLayout.HORIZONTAL);
        pagerRow.setPadding(0, dp(4), 0, 0);
        // 2026-12-21：分頁列最左加深色回首頁鍵——多頁時一鍵回第 1 頁，不用連按 ◀。
        final Button editorFirstPageBtn = hudButton("⌂", hudSecondaryColor());
        editorFirstPageBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        editorFirstPageBtn.setContentDescription("回首頁（第 1 頁）常用金額");
        editorPrevPageBtn = hudButton("◀", hudSecondaryColor());
        editorNextPageBtn = hudButton("▶", hudSecondaryColor());
        editorPrevPageBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        editorNextPageBtn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        editorPrevPageBtn.setContentDescription("上一頁常用金額");
        editorNextPageBtn.setContentDescription("下一頁常用金額");
        TextView pageIndicator = new TextView(this);
        pageIndicator.setTextColor(Color.WHITE);
        pageIndicator.setTextSize(TypedValue.COMPLEX_UNIT_SP, 13);
        pageIndicator.setGravity(Gravity.CENTER);
        pagerRow.addView(editorFirstPageBtn);
        pagerRow.addView(editorPrevPageBtn);
        pagerRow.addView(pageIndicator, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f));
        pagerRow.addView(editorNextPageBtn);
        panel.addView(pagerRow);

        final Runnable renderPresetPage = () -> {
            presetGrid.removeAllViews();
            editorPresetButtons.clear();
            int pageStart = editorPresetPage * presetPageSize;
            int pageEnd = Math.min(pageStart + presetPageSize, presetStats.size());
            int index = pageStart;
            while (index < pageEnd) {
                LinearLayout presetRow = new LinearLayout(this);
                presetRow.setOrientation(LinearLayout.HORIZONTAL);
                presetRow.setPadding(0, dp(4), 0, 0);
                for (int col = 0; col < 3 && index < pageEnd; col += 1, index += 1) {
                    org.json.JSONObject stat = presetStats.get(index);
                    final double presetFee = stat.optDouble("fee", 0d);
                    double avgMinutes = stat.optDouble("avgMinutes", 0d);
                    // 2026-12-21（還原）：金額永遠顯示兩位小數（$45.00），撤掉「整數去小數」，
                    // 地板價 45.00 不該被截成 45。
                    String presetText = String.format(java.util.Locale.US, "$%.2f", presetFee);
                    Button presetButton = hudButton(presetText, hudSecondaryColor());
                    // 三位數字（如 $100.00）太長會被 3 欄截掉 → 稍微縮小（16→14sp），兩位數字維持 16sp。
                    presetButton.setTextSize(TypedValue.COMPLEX_UNIT_SP, presetFee >= 100 ? 14 : 16);
                    LinearLayout.LayoutParams presetParams = (LinearLayout.LayoutParams) presetButton.getLayoutParams();
                    presetParams.height = dp(50);
                    presetParams.setMargins(dp(3), dp(4), dp(3), dp(4));
                    presetButton.setLayoutParams(presetParams);
                    presetButton.setOnClickListener(view -> {
                        fee.setText(String.format(java.util.Locale.US, "%.2f", presetFee));
                        fee.setSelection(fee.getText().length());
                        minutesManual[0] = false; // 分鐘依選定金額自動重算
                    });
                    editorPresetButtons.add(presetButton);
                    presetRow.addView(presetButton);
                }
                for (int pad = presetRow.getChildCount(); pad < 3; pad += 1) {
                    android.view.View spacer = new android.view.View(this);
                    LinearLayout.LayoutParams spacerParams = new LinearLayout.LayoutParams(0, 1, 1f);
                    spacerParams.setMargins(dp(3), 0, dp(3), 0);
                    presetRow.addView(spacer, spacerParams);
                }
                presetGrid.addView(presetRow);
            }
            if (editorPresetButtons.isEmpty()) {
                TextView emptyHint = new TextView(this);
                emptyHint.setText("目前沒有常用金額紀錄，請先在主程式完成一筆");
                emptyHint.setTextColor(hudMutedColor());
                emptyHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 11);
                emptyHint.setPadding(0, dp(6), 0, dp(6));
                presetGrid.addView(emptyHint);
            }
            pageIndicator.setText(String.format(java.util.Locale.US, "%d/%d", editorPresetPage + 1, editorPresetPageCount));
            // 2026-12-21 v39：⌂ 只做「回第 1 頁」（與取消鍵重複的關閉行為已移除）；只有一頁時直接隱藏。
            editorFirstPageBtn.setVisibility(editorPresetPageCount > 1 ? View.VISIBLE : View.GONE);
            editorFirstPageBtn.setEnabled(editorPresetPage > 0);
            editorFirstPageBtn.setAlpha(editorPresetPage > 0 ? 1f : 0.35f);
            editorPrevPageBtn.setEnabled(editorPresetPage > 0);
            editorPrevPageBtn.setAlpha(editorPresetPage > 0 ? 1f : 0.35f);
            editorNextPageBtn.setEnabled(editorPresetPage < editorPresetPageCount - 1);
            editorNextPageBtn.setAlpha(editorPresetPage < editorPresetPageCount - 1 ? 1f : 0.35f);
        };
        editorPrevPageBtn.setOnClickListener(view -> {
            if (editorPresetPage > 0) {
                editorPresetPage -= 1;
                renderPresetPage.run();
            }
        });
        editorFirstPageBtn.setOnClickListener(view -> {
            if (editorPresetPage != 0) {
                editorPresetPage = 0;
                renderPresetPage.run();
            }
        });
        editorNextPageBtn.setOnClickListener(view -> {
            if (editorPresetPage < editorPresetPageCount - 1) {
                editorPresetPage += 1;
                renderPresetPage.run();
            }
        });
        renderPresetPage.run();

        TextView fieldHint = new TextView(this);
        fieldHint.setText("點金額直接選用；下方可自打金額（末兩位為分）；分鐘自動帶入，◀ ▶ 換頁");
        fieldHint.setTextColor(hudMutedColor());
        fieldHint.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
        panel.addView(fieldHint);
        // 2026-12-21（使用者要求，v39 修正）：快捷鍵下方「其他金額」輸入格——
        // 與金額欄同一條「末兩位為分」規則（打 9667 → 96.67），即時同步金額欄並自動重算分鐘；
        // 不放「帶入」鈕（與確認鍵重複），打完直接按「確認」。
        EditText customFee = new EditText(this);
        customFee.setHint("其他金額（末兩位為分，例 9667＝96.67）");
        customFee.setSingleLine(true);
        customFee.setInputType(InputType.TYPE_CLASS_NUMBER);
        customFee.setTextColor(Color.WHITE);
        customFee.setHintTextColor(hudMutedColor());
        customFee.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
        customFee.setMinimumHeight(dp(56));
        customFee.setBackgroundTintList(new android.content.res.ColorStateList(
                new int[][]{new int[]{android.R.attr.state_focused}, new int[]{}},
                new int[]{highlight, getColor(R.color.hud_outline)}));
        customFee.addTextChangedListener(new android.text.TextWatcher() {
            private boolean formatting = false;
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(android.text.Editable s) {
                if (formatting) return;
                String text = s == null ? "" : s.toString();
                String digits = text.replaceAll("[^0-9]", "").replaceFirst("^0+(?=\\d)", "");
                String formatted = digits.isEmpty()
                        ? ""
                        : String.format(java.util.Locale.US, "%.2f", parseDoubleSafe(digits) / 100d);
                if (!formatted.equals(text)) {
                    formatting = true;
                    s.replace(0, s.length(), formatted);
                    customFee.setSelection(s.length());
                    formatting = false;
                }
                if (formatted.isEmpty()) return;
                // 同步金額欄：內容已是兩位小數 → fee 的遮罩 watcher 不會再改字，但會自動重算預估分鐘。
                minutesManual[0] = false;
                if (!formatted.equals(fee.getText().toString())) {
                    fee.setText(formatted);
                    fee.setSelection(fee.getText().length());
                }
            }
        });
        panel.addView(customFee, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(56)));
        /* 遮罩要在任何輸入來源都成立，末兩位固定視為分。 */
        fee.addTextChangedListener(new android.text.TextWatcher() {
            private boolean formatting = false;
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) {}
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) {}
            @Override public void afterTextChanged(android.text.Editable s) {
                if (formatting || feeLock) return;
                String text = s == null ? "" : s.toString();
                String digits = text.replaceAll("[^0-9]", "").replaceFirst("^0+(?=\\d)", "");
                String formatted = digits.isEmpty()
                        ? ""
                        : String.format(java.util.Locale.US, "%.2f", parseDoubleSafe(digits) / 100d);
                if (!formatted.equals(text)) {
                    formatting = true;
                    s.replace(0, s.length(), formatted);
                    fee.setSelection(s.length());
                    formatting = false;
                }
                // 只要分鐘欄為空或仍為上次自動值（且未手動覆寫），就跟著金額即時更新預估分鐘。
                if (!minutesManual[0]) {
                    String curMin = minutes.getText().toString().trim();
                    boolean wasAuto = curMin.isEmpty() || curMin.equals(lastAutoMinutes[0]);
                    if (wasAuto) {
                        double feeValue = parseFeeText(s == null ? "" : s.toString());
                        int estimated = estimateMinutesNative(feeValue);
                        if (estimated > 0) {
                            String nextAuto = String.valueOf(estimated);
                            lastAutoMinutes[0] = nextAuto;
                            if (!nextAuto.equals(curMin)) {
                                minutes.setText(nextAuto);
                            }
                        }
                    }
                }
            }
        });
        TextView adviceView = null;
        if (isAddOn) {
            // 店家 chip 與順路/繞路介面已於 2026-11-23 依使用者要求移除（實際用不到，只是擠版面）。
            // 建議固定以「順路」計算：對使用者最保守（不會把新單時間整段加上去）。
            adviceView = new TextView(this);
            adviceView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 12);
            adviceView.setPadding(0, dp(6), 0, 0);
            panel.addView(adviceView);

            final TextView adviceRef = adviceView;
            final Runnable refreshAdvice = () -> {
                if (adviceRef == null) return;
                try {
                    AddOnAdvice advice = computeAddOnAdvice(
                            parseFeeText(fee.getText().toString()),
                            parseDoubleSafe(minutes.getText().toString()),
                            false);
                    adviceRef.setText(advice.text);
                    adviceRef.setTextColor(advice.color);
                } catch (Exception error) {
                    // 建議只是輔助，算錯也絕不能讓 HUD 服務崩潰。
                    Log.w(TAG, "computeAddOnAdvice failed", error);
                    adviceRef.setText("建議暫時無法計算");
                }
            };
            android.text.TextWatcher watcher = new android.text.TextWatcher() {
                @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
                @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
                @Override public void afterTextChanged(android.text.Editable s) { refreshAdvice.run(); }
            };
            fee.addTextChangedListener(watcher);
            minutes.addTextChangedListener(watcher);
            refreshAdvice.run();
        }

        // 加單預設 1 單（使用者指定）；開始配送才沿用上次的單數。
        final int[] count = {isAddOn ? 1 : Math.max(1, Math.min(3, editorPrefillCount))};
        if (hasSavedDraft) {
            count[0] = Math.max(1, Math.min(3, savedDraft.optInt("count", count[0])));
        }
        final Runnable saveDraft = () -> {
            try {
                JSONObject draft = new JSONObject();
                draft.put("kind", kind);
                draft.put("amount", fee.getText().toString());
                draft.put("minutes", minutes.getText().toString());
                draft.put("minutesSource", minutesManual[0] ? "manual" : "history");
                draft.put("count", count[0]);
                draft.put("updatedAt", System.currentTimeMillis());
                saveEditorDraft(this, draft);
                Intent event = new Intent(BROADCAST_EVENT).setPackage(getPackageName());
                event.putExtra("type", "editorDraftChanged");
                event.putExtra("payload", draft.toString());
                sendBroadcast(event);
            } catch (org.json.JSONException error) {
                Log.w(TAG, "could not save editor draft", error);
            }
        };
        android.text.TextWatcher draftWatcher = new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
            @Override public void afterTextChanged(android.text.Editable s) { saveDraft.run(); }
        };
        fee.addTextChangedListener(draftWatcher);
        minutes.addTextChangedListener(draftWatcher);
        saveDraft.run();
        Button[] countButtons = new Button[3];
        LinearLayout countRow = new LinearLayout(this);
        countRow.setOrientation(LinearLayout.HORIZONTAL);
        for (int index = 1; index <= 3; index++) {
            final int value = index;
            Button countButton = hudButton(value + " 單", hudSecondaryColor());
            countButton.setSelected(value == count[0]);
            countButtons[value - 1] = countButton;
            countButton.setOnClickListener(view -> {
                countButtons[count[0] - 1].setSelected(false);
                count[0] = value;
                countButton.setSelected(true);
                saveDraft.run();
            });
            countRow.addView(countButton);
        }
        panel.addView(countRow);
        LinearLayout confirmRow = new LinearLayout(this);
        confirmRow.setOrientation(LinearLayout.HORIZONTAL);
        confirmRow.setPadding(0, dp(6), 0, 0);
        Button confirm = hudButton("確認", getColor(R.color.hud_action));
        editorConfirmBtn = confirm;
        // 金額過大要按第二次確認（實機曾把 4553.09 直接寫進戰績，整份統計失真）
        final boolean[] largeAmountConfirmed = {false};
        // 金額一改就重新要求二次確認（避免「先打 600 警告、改成 700 卻直接送出」）
        fee.addTextChangedListener(new android.text.TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int start, int count, int after) { }
            @Override public void onTextChanged(CharSequence s, int start, int before, int count) { }
            @Override public void afterTextChanged(android.text.Editable s) { largeAmountConfirmed[0] = false; }
        });
        confirm.setOnClickListener(view -> {
            String amount = fee.getText().toString().trim();
            double parsedAmount = parseFeeText(amount);
            if (amount.isEmpty() || parsedAmount <= 0) {
                // 未填金額就不送出（避免「按了卻沒寫入」）。
                label.setText("請先輸入大於 0 的金額");
                label.setTextColor(getColor(R.color.hud_highlight));
                fee.requestFocus();
                return;
            }
            if (parsedAmount > 500 && !largeAmountConfirmed[0]) {
                largeAmountConfirmed[0] = true;
                label.setText(String.format(Locale.US, "金額 $%.0f 看起來過大，請再按一次「確認」", parsedAmount));
                label.setTextColor(getColor(R.color.hud_destructive));
                return;
            }
            String minutesText = minutes.getText().toString().trim();
            int minutesValue = 0;
            try {
                minutesValue = Integer.parseInt(minutesText);
            } catch (Exception ignored) {
            }
            if (minutesValue < 0) minutesValue = 0;
            String estSourceValue = minutesManual[0] ? "manual" : "history";
            Log.i(TAG, "editor confirm kind=" + kind + " amount=" + parsedAmount + " count=" + count[0]
                    + " minutes=" + minutesValue + " source=" + estSourceValue);
            // 第 3 段固定 0（接單偏移，HUD 不再提供，主程式仍預設往前 30 秒）；
            // 第 4 段是整趟預估分鐘，主程式會優先採用（不再沿用主頁殘留的時間）。
            if (engineFirst) {
                // 原生優先：開始配送／加單都直接寫進狀態機；React 之後只讀快照。
                try {
                    org.json.JSONObject payload = new org.json.JSONObject();
                    payload.put("fee", parsedAmount);
                    payload.put("count", count[0]);
                    payload.put("minutes", Math.max(1, minutesValue > 0 ? minutesValue : 20));
                    payload.put("acceptOffsetSeconds", displayPayload.optInt("acceptOffsetSeconds", 30));
                    payload.put("estTimeSource", estSourceValue);
                    if (!runEngineCommand("add_on".equals(kind) ? DeliveryEngine.ACTION_ADD : DeliveryEngine.ACTION_START, payload)) {
                        return;
                    }
                    clearEditorDraft(this, kind);
                } catch (org.json.JSONException error) {
                    Log.w(TAG, "engine payload failed", error);
                    return;
                }
            } else {
                pushAction(kind + ":" + formatDecimal(parsedAmount) + "|" + count[0] + "|0|" + minutesValue);
            }
            // H10：先收鍵盤再拆掉編輯器，否則 hideIme() 取不到 windowToken 等於 no-op。
            hideIme();
            removeEditor();
        });
        Button cancel = hudButton("取消", hudSecondaryColor());
        cancel.setOnClickListener(view -> {
            // H10：先收鍵盤再拆掉編輯器，否則 hideIme() 取不到 windowToken 等於 no-op。
            hideIme();
            removeEditor();
        });
        confirmRow.addView(cancel);
        confirmRow.addView(confirm);
        panel.addView(confirmRow);

        editorView = panel;
        WindowManager.LayoutParams params = new WindowManager.LayoutParams(
                Math.max(dp(320), dp(widthDp)),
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
            if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) {
                mainHandler.postDelayed(() -> dumpBounds(), 500L);
            }
        } catch (Exception error) {
            Log.e(TAG, "editor addView failed", error);
        }
    }

    private void removeEditor() {
        boolean wasOpen = editorView != null;
        if (editorView != null) {
            try {
                windowManager.removeView(editorView);
            } catch (Exception ignored) {
            }
            editorView = null;
        }
        editorConfirmBtn = null;
        editorPrevPageBtn = null;
        editorNextPageBtn = null;
        editorPresetButtons.clear();
        if (wasOpen && overlayView != null && "running".equals(hudState)) {
            notifyHudExpanded();
        }
        // H2：編輯器開著時被延後的重建，現在補做一次。
        if (pendingOverlayRefresh) {
            pendingOverlayRefresh = false;
            showOverlay();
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