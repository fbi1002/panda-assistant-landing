package com.deliveryassistant.app;

import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.UUID;

/**
 * 配送狀態機的唯一權威（native-first）。
 *
 * 為什麼要有這個類別：
 * 之前配送狀態同時存在兩邊 —— WebView（React）與 HUD 的樂觀顯示 —— 彼此對帳，
 * 於是出現「按了下一站不會跳」「HUD 久了像當機」「回前景自己跳一單」。
 * 現在規則很簡單：**只有 DeliveryEngine 能改配送狀態**，
 * HUD 與 React 都只是顯示端（React 送命令、讀快照）。
 *
 * 保證：
 * - 冪等：同一個 commandId 重複送出，只會生效一次（commands 表主鍵）。
 * - 可回溯：每次變更 revision +1，快照帶著 revision，前端可判斷誰比較新。
 * - 可恢復：狀態存在 SQLite（delivery.db），程序被殺或 WebView 睡著都不影響。
 * - 交易：命令結果與狀態變更在同一個 SQLite 交易內完成。
 *
 * 設計取捨（刻意不用 Room）：
 * 這個模組只需要「一張狀態表 + 訂單表 + 命令表」與交易，
 * 用 SQLiteOpenHelper 就能達成，避免為單人專案導入 annotation processor 的建置風險。
 */
public final class DeliveryEngine {

    private static final String TAG = "DeliveryEngine";
    private static final String DB_NAME = "delivery.db";
    private static final int DB_VERSION = 3;

    public static final String ACTION_START = "start_delivery";
    public static final String ACTION_ADD = "add_order";
    public static final String ACTION_NEXT = "next_leg";
    /** 指定切換焦點到某一單（不限順序，供多單／夾單在 HUD 或主畫面點選）。 */
    public static final String ACTION_SELECT_ORDER = "select_order";
    /** 指定直接完成某一單（不限順序，供多單／夾單先送第 2、3 單）。 */
    public static final String ACTION_COMPLETE_ORDER = "complete_order";
    public static final String ACTION_COMPLETE = "complete_delivery";
    /** 以外部（React）為真：一次覆蓋整份配送狀態。 */
    public static final String ACTION_SYNC = "sync_state";

    /** 專法：每單地板 45 元、每分鐘 4.0833 元、進位到 0.1 元、30 秒進位規則。 */
    public static final double LEGAL_FLOOR = 45d;
    public static final double LEGAL_PER_MINUTE = 4.0833d;

    private static volatile DeliveryEngine instance;

    private final DbHelper helper;

    private DeliveryEngine(Context context) {
        this.helper = new DbHelper(context.getApplicationContext(), DB_NAME);
    }

    private DeliveryEngine(Context context, String dbName) {
        this.helper = new DbHelper(context.getApplicationContext(), dbName);
    }

    /** 僅供裝置自測：使用獨立 DB（delivery-selftest.db），絕不碰使用者 delivery.db。 */
    public static DeliveryEngine getTestInstance(Context context) {
        return new DeliveryEngine(context, "delivery-selftest.db");
    }

    public static DeliveryEngine get(Context context) {
        if (instance == null) {
            synchronized (DeliveryEngine.class) {
                if (instance == null) {
                    instance = new DeliveryEngine(context);
                }
            }
        }
        return instance;
    }

    /** 一筆訂單的快照。 */
    public static final class OrderSnapshot {
        public String id;
        public int position;
        public double fee;
        public int estMinutes;
        public long acceptedAt;
        public String status;       // pending | active | completed
        public long completedAt;
        public long actualSeconds;
        /** 店家前綴（訂單編號前 4 碼；沒有就空字串）。 */
        public String storePrefix = "";
        /** 預估時間來源：platform | history | manual。 */
        public String estTimeSource = "history";
        /** 依專法算出的法定最低報酬（元）。 */
        public double legalMinimum;
    }

    /** 整個配送狀態的快照。 */
    public static final class Snapshot {
        public long revision;
        public String appState = "idle";   // idle | running | summary
        public int currentLeg;             // 0-based
        public long runStartedAt;
        public double totalFee;
        public int plannedMinutes;
        public final java.util.List<OrderSnapshot> orders = new java.util.ArrayList<>();

        public int totalLegs() {
            return orders.size();
        }

        /** 尚未完成的單數（多單亂序時判斷是否為最後一單的唯一依據）。 */
        public int remainingCount() {
            int count = 0;
            for (OrderSnapshot order : orders) {
                if (!"completed".equals(order.status)) count += 1;
            }
            return count;
        }

        /** 優先回傳 currentLeg 指向的未完成單；若該單已完成則退回第一個未完成單，全完成才回最後一筆。 */
        public OrderSnapshot activeOrder() {
            if (orders.isEmpty()) return null;
            if (currentLeg >= 0 && currentLeg < orders.size()) {
                OrderSnapshot focused = orders.get(currentLeg);
                if (!"completed".equals(focused.status)) return focused;
            }
            for (OrderSnapshot order : orders) {
                if (!"completed".equals(order.status)) return order;
            }
            return orders.get(orders.size() - 1);
        }

        public JSONObject toJson() {
            JSONObject json = new JSONObject();
            try {
                json.put("revision", revision);
                json.put("appState", appState);
                json.put("currentLeg", currentLeg);
                json.put("runStartedAt", runStartedAt);
                json.put("totalFee", totalFee);
                json.put("plannedMinutes", plannedMinutes);
                json.put("totalLegs", orders.size());
                int remaining = remainingCount();
                json.put("remainingCount", remaining);
                json.put("isLastLeg", !orders.isEmpty() && remaining <= 1);
                JSONArray array = new JSONArray();
                for (OrderSnapshot order : orders) {
                    JSONObject item = new JSONObject();
                    item.put("id", order.id);
                    item.put("position", order.position);
                    item.put("fee", order.fee);
                    item.put("estMinutes", order.estMinutes);
                    item.put("acceptedAt", order.acceptedAt);
                    item.put("status", order.status);
                    item.put("completedAt", order.completedAt);
                    item.put("actualSeconds", order.actualSeconds);
                    item.put("storePrefix", order.storePrefix == null ? "" : order.storePrefix);
                    item.put("estTimeSource", normalizeEstimateSource(order.estTimeSource));
                    item.put("legalMinimum", order.legalMinimum);
                    array.put(item);
                }
                json.put("orders", array);
            } catch (JSONException error) {
                Log.w(TAG, "toJson failed", error);
            }
            return json;
        }
    }

    /** 命令執行結果。 */
    public static final class Result {
        public boolean ok;
        public boolean duplicate;
        public String reason = "";
        public Snapshot snapshot;

        static Result ok(Snapshot snapshot) {
            Result result = new Result();
            result.ok = true;
            result.snapshot = snapshot;
            return result;
        }

        static Result duplicate(Snapshot snapshot) {
            Result result = ok(snapshot);
            result.duplicate = true;
            return result;
        }

        static Result reject(String reason, Snapshot snapshot) {
            Result result = new Result();
            result.ok = false;
            result.reason = reason;
            result.snapshot = snapshot;
            return result;
        }
    }

    // ---------------------------------------------------------------- 查詢

    public synchronized Snapshot snapshot() {
        SQLiteDatabase db = helper.getReadableDatabase();
        Snapshot snapshot = new Snapshot();
        try (Cursor cursor = db.rawQuery(
                "SELECT revision, app_state, current_leg, run_started_at FROM state WHERE id = 1", null)) {
            if (cursor.moveToFirst()) {
                snapshot.revision = cursor.getLong(0);
                snapshot.appState = cursor.getString(1);
                snapshot.currentLeg = cursor.getInt(2);
                snapshot.runStartedAt = cursor.getLong(3);
            } else {
                seedState(db);
            }
        }
        try (Cursor cursor = db.rawQuery(
                "SELECT id, position, fee, est_minutes, accepted_at, status, completed_at, actual_seconds, store_prefix, est_time_source "
                        + "FROM orders ORDER BY position ASC", null)) {
            while (cursor.moveToNext()) {
                OrderSnapshot order = new OrderSnapshot();
                order.id = cursor.getString(0);
                order.position = cursor.getInt(1);
                order.fee = cursor.getDouble(2);
                order.estMinutes = cursor.getInt(3);
                order.acceptedAt = cursor.getLong(4);
                order.status = cursor.getString(5);
                order.completedAt = cursor.getLong(6);
                order.actualSeconds = cursor.getLong(7);
                order.storePrefix = cursor.isNull(8) ? "" : cursor.getString(8);
                order.estTimeSource = normalizeEstimateSource(cursor.isNull(9) ? "history" : cursor.getString(9));
                order.legalMinimum = legalMinimum(order.actualSeconds > 0 ? order.actualSeconds
                        : Math.max(0L, (System.currentTimeMillis() - order.acceptedAt) / 1000L));
                snapshot.orders.add(order);
                snapshot.totalFee += order.fee;
                snapshot.plannedMinutes += order.estMinutes;
            }
        }
        // current_leg 一律夾在 0..max(0, size-1)，避免前端拿到越界值。
        int maxLeg = Math.max(0, snapshot.orders.size() - 1);
        if (snapshot.currentLeg < 0) snapshot.currentLeg = 0;
        if (snapshot.currentLeg > maxLeg) snapshot.currentLeg = maxLeg;
        return snapshot;
    }

    // ---------------------------------------------------------------- 命令

    /**
     * 執行一個配送命令（冪等）。
     *
     * @param commandId 呼叫端產生的唯一 id；重送同一個 id 不會重複執行
     * @param action    ACTION_START / ACTION_ADD / ACTION_NEXT / ACTION_COMPLETE
     * @param payload   start: fee,count,minutes,acceptOffsetSeconds；add: fee,minutes
     */
    public synchronized Result execute(String commandId, String action, JSONObject payload) {
        String id = (commandId == null || commandId.isEmpty()) ? UUID.randomUUID().toString() : commandId;
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            if (commandExists(db, id)) {
                db.setTransactionSuccessful();
                return Result.duplicate(snapshot());
            }
            Snapshot current = snapshot();
            Result validation = validate(action, payload, current);
            if (validation != null) {
                // 被拒絕的命令也要留痕，避免同一個 id 之後又被當成新命令。
                recordCommand(db, id, action, "rejected:" + validation.reason);
                db.setTransactionSuccessful();
                return validation;
            }

            long now = System.currentTimeMillis();
            long revision = current.revision + 1;
            boolean completedRun = false;
            switch (action) {
                case ACTION_START:
                    applyStart(db, payload, now);
                    break;
                case ACTION_ADD:
                    applyAdd(db, payload, current, now);
                    break;
                case ACTION_NEXT:
                    completedRun = applyNext(db, current, now);
                    break;
                case ACTION_SELECT_ORDER:
                    applySelectOrder(db, payload, current);
                    break;
                case ACTION_COMPLETE_ORDER:
                    completedRun = applyCompleteOrder(db, payload, current, now);
                    break;
                case ACTION_COMPLETE:
                    applyComplete(db, payload, current, now);
                    completedRun = true;
                    break;
                case ACTION_SYNC:
                    applySync(db, payload, current, now);
                    break;
                default:
                    recordCommand(db, id, action, "rejected:unknown_action");
                    db.setTransactionSuccessful();
                    return Result.reject("unknown_action", current);
            }
            updateState(db, revision, now);
            if (completedRun) {
                enqueueCompletedRunOutbox(db, revision, now);
            }
            recordCommand(db, id, action, "committed");
            db.setTransactionSuccessful();
            Log.i(TAG, "command " + action + " committed revision=" + revision + " id=" + id);
            return Result.ok(snapshot());
        } catch (Exception error) {
            Log.e(TAG, "command failed: " + action, error);
            return Result.reject("exception", snapshot());
        } finally {
            try {
                db.endTransaction();
            } catch (Exception ignored) {
            }
        }
    }

    private Result validate(String action, JSONObject payload, Snapshot current) {
        switch (action) {
            case ACTION_START:
                if ("running".equals(current.appState)) return Result.reject("already_running", current);
                if (payload == null || payload.optDouble("fee", 0) <= 0) return Result.reject("missing_fee", current);
                return null;
            case ACTION_ADD:
                if (!"running".equals(current.appState)) return Result.reject("not_running", current);
                if (payload == null || payload.optDouble("fee", 0) <= 0) return Result.reject("missing_fee", current);
                return null;
            case ACTION_NEXT:
            case ACTION_COMPLETE:
                if (!"running".equals(current.appState)) return Result.reject("not_running", current);
                if (current.orders.isEmpty()) return Result.reject("no_orders", current);
                return null;
            case ACTION_SELECT_ORDER:
            case ACTION_COMPLETE_ORDER: {
                if (!"running".equals(current.appState)) return Result.reject("not_running", current);
                if (current.orders.isEmpty()) return Result.reject("no_orders", current);
                int idx = resolveOrderIndex(payload, current);
                if (idx < 0 || idx >= current.orders.size()) return Result.reject("order_not_found", current);
                if ("completed".equals(current.orders.get(idx).status)) return Result.reject("already_completed", current);
                return null;
            }
            case ACTION_SYNC:
                // state 不限；orders 必須存在且是 JSONArray（可空）。
                if (payload == null || payload.optJSONArray("orders") == null) {
                    return Result.reject("missing_orders", current);
                }
                return null;
            default:
                return Result.reject("unknown_action", current);
        }
    }

    private void applyStart(SQLiteDatabase db, JSONObject payload, long now) {
        db.delete("orders", null, null);
        clearState(db);
        double fee = payload.optDouble("fee", 0);
        int count = Math.max(1, Math.min(9, payload.optInt("count", 1)));
        int minutes = Math.max(1, payload.optInt("minutes", 20));
        int offsetSeconds = Math.max(0, payload.optInt("acceptOffsetSeconds", 30));
        long acceptedAt = now - offsetSeconds * 1000L;
        JSONArray fees = payload.optJSONArray("fees");
        String estTimeSource = normalizeEstimateSource(payload.optString("estTimeSource", "history"));
        long runStart = acceptedAt;
        for (int index = 0; index < count; index += 1) {
            double orderFee = fee;
            if (fees != null && fees.length() == count) {
                orderFee = fees.optDouble(index, fee);
            } else if (count > 1) {
                orderFee = Math.round((fee / count) * 100d) / 100d;
            }
            insertOrder(db, index, orderFee, minutes, acceptedAt, payload.optString("storePrefix", ""), estTimeSource);
        }
        ContentValues values = new ContentValues();
        values.put("app_state", "running");
        values.put("current_leg", 0);
        values.put("run_started_at", runStart);
        db.update("state", values, "id = 1", null);
        markActive(db, 0);
    }

    private void applyAdd(SQLiteDatabase db, JSONObject payload, Snapshot current, long now) {
        double fee = payload.optDouble("fee", 0);
        int minutes = Math.max(1, payload.optInt("minutes", 20));
        int count = Math.max(1, Math.min(3, payload.optInt("count", 1)));
        String estTimeSource = normalizeEstimateSource(payload.optString("estTimeSource", "history"));
        int position = current.orders.size();
        for (int i = 0; i < count; i += 1) {
            insertOrder(db, position + i, count > 1 ? Math.round((fee / count) * 100d) / 100d : fee, minutes, now,
                    payload.optString("storePrefix", ""), estTimeSource);
        }
    }

    private int resolveOrderIndex(JSONObject payload, Snapshot current) {
        if (payload == null) return -1;
        String orderId = payload.optString("orderId", "");
        if (!orderId.isEmpty()) {
            for (int i = 0; i < current.orders.size(); i += 1) {
                if (orderId.equals(current.orders.get(i).id)) return i;
            }
        }
        if (payload.has("orderIndex")) {
            int idx = payload.optInt("orderIndex", -1);
            if (idx >= 0 && idx < current.orders.size()) return idx;
        }
        return -1;
    }

    /** 找下一個未完成單（先往 target 後找，找不到再循環從 0 找，跳過 skipIndex）。全部完成回 -1。 */
    private int findNextUnfinished(Snapshot current, int fromIndex, int skipIndex) {
        int size = current.orders.size();
        for (int i = fromIndex + 1; i < size; i += 1) {
            if (i != skipIndex && !"completed".equals(current.orders.get(i).status)) return i;
        }
        for (int i = 0; i < fromIndex; i += 1) {
            if (i != skipIndex && !"completed".equals(current.orders.get(i).status)) return i;
        }
        return -1;
    }

    private void applySelectOrder(SQLiteDatabase db, JSONObject payload, Snapshot current) {
        int idx = resolveOrderIndex(payload, current);
        if (idx < 0 || idx >= current.orders.size()) return;
        OrderSnapshot target = current.orders.get(idx);
        if ("completed".equals(target.status)) return;
        markSingleActive(db, target.id);
        ContentValues values = new ContentValues();
        values.put("current_leg", idx);
        db.update("state", values, "id = 1", null);
    }

    /** 指定完成任意一筆未完成單（支援夾單先送第 2、3 單）。若全部完成則轉 summary 並回傳 true。 */
    private boolean applyCompleteOrder(SQLiteDatabase db, JSONObject payload, Snapshot current, long now) {
        int target = resolveOrderIndex(payload, current);
        if (target < 0 || target >= current.orders.size()) return false;
        return completeOrderAtIndex(db, current, target, now);
    }

    private boolean completeOrderAtIndex(SQLiteDatabase db, Snapshot current, int target, long now) {
        int size = current.orders.size();
        OrderSnapshot order = current.orders.get(target);
        long seconds = Math.max(0L, (now - order.acceptedAt) / 1000L);
        ContentValues completed = new ContentValues();
        completed.put("status", "completed");
        completed.put("completed_at", now);
        completed.put("actual_seconds", seconds);
        db.update("orders", completed, "id = ?", new String[]{order.id});
        recordStoreStat(db, order, seconds);

        // 先檢查原本的 currentLeg 若不是剛剛完成的這單、且仍未完成，則保留原本焦點；
        // 否則找下一個未完成單（支援循環往前找，不遺漏前面未送的第 1 單）。
        int next = -1;
        if (current.currentLeg != target
                && current.currentLeg >= 0
                && current.currentLeg < size
                && !"completed".equals(current.orders.get(current.currentLeg).status)) {
            next = current.currentLeg;
        } else {
            next = findNextUnfinished(current, target, target);
        }

        if (next < 0) {
            ContentValues values = new ContentValues();
            values.put("app_state", "summary");
            values.put("current_leg", target);
            db.update("state", values, "id = 1", null);
            return true;
        } else {
            ContentValues values = new ContentValues();
            values.put("current_leg", next);
            db.update("state", values, "id = 1", null);
            markSingleActive(db, current.orders.get(next).id);
            return false;
        }
    }

    private boolean applyNext(SQLiteDatabase db, Snapshot current, long now) {
        int size = current.orders.size();
        if (size == 0) return false;
        int leg = Math.max(0, Math.min(current.currentLeg, size - 1));
        int target = -1;
        if (!"completed".equals(current.orders.get(leg).status)) {
            target = leg;
        } else {
            target = findNextUnfinished(current, leg, -1);
        }
        if (target < 0) {
            ContentValues values = new ContentValues();
            values.put("app_state", "summary");
            values.put("current_leg", size - 1);
            db.update("state", values, "id = 1", null);
            return true;
        }
        return completeOrderAtIndex(db, current, target, now);
    }

    private void applyComplete(SQLiteDatabase db, JSONObject payload, Snapshot current, long now) {
        for (OrderSnapshot order : current.orders) {
            if ("completed".equals(order.status)) continue;
            long seconds = Math.max(0L, (now - order.acceptedAt) / 1000L);
            ContentValues values = new ContentValues();
            values.put("status", "completed");
            values.put("completed_at", now);
            values.put("actual_seconds", seconds);
            db.update("orders", values, "id = ?", new String[]{order.id});
            recordStoreStat(db, order, seconds);
        }
        ContentValues state = new ContentValues();
        state.put("app_state", "summary");
        state.put("current_leg", Math.max(0, current.orders.size() - 1));
        db.update("state", state, "id = 1", null);
    }

    /**
     * 以外部 payload 覆蓋整份配送狀態（React 為真）。
     *
     * 規則：
     * - 先刪光 orders，再依 payload 重建（position 依陣列順序）。
     * - appState != running 或 orders 為空 → 回到 idle（leg 0 / run_started_at 0）。
     * - 否則寫入訂單並把 state 設回 running。
     * - 正規化：沒有 active 但有未完成單 → 第一筆未完成設為 active；
     *   currentLeg 指到已完成的單 → 往後找第一筆未完成（找不到則最後一筆）。
     * 注意：completed 的單不重播店家統計，避免重複累加戰績。
     */
    private void applySync(SQLiteDatabase db, JSONObject payload, Snapshot current, long now) {
        db.delete("orders", null, null);
        JSONArray list = payload.optJSONArray("orders");
        String appState = payload.optString("appState", "idle");
        int size = list == null ? 0 : list.length();
        if (!"running".equals(appState) || size == 0) {
            clearState(db);
            return;
        }
        String[] ids = new String[size];
        String[] statuses = new String[size];
        for (int index = 0; index < size; index += 1) {
            JSONObject item = list.optJSONObject(index);
            String id = item == null ? "" : item.optString("id", "");
            if (id.isEmpty()) id = UUID.randomUUID().toString();
            double fee = item == null ? 0d : item.optDouble("fee", 0d);
            int minutes = Math.max(1, item == null ? 20 : item.optInt("estMinutes", item.optInt("minutes", 20)));
            long acceptedAt = item == null ? now : item.optLong("acceptedAt", now);
            String status = normalizeStatus(item == null ? "pending" : item.optString("status", "pending"));
            long completedAt = item == null ? 0L : item.optLong("completedAt", 0L);
            long actualSeconds = item == null ? 0L : item.optLong("actualSeconds", 0L);
            String storePrefix = item == null ? "" : item.optString("storePrefix", "");
            String estTimeSource = normalizeEstimateSource(item == null ? "history" : item.optString("estTimeSource", "history"));
            insertOrderFull(db, id, index, fee, minutes, acceptedAt, status, completedAt, actualSeconds, storePrefix, estTimeSource);
            ids[index] = id;
            statuses[index] = status;
        }

        // 正規化一：沒有任何 active 但有未完成單 → 第一筆未完成設為 active。
        boolean hasActive = false;
        int firstUnfinished = -1;
        for (int i = 0; i < size; i += 1) {
            if ("active".equals(statuses[i])) hasActive = true;
            if (firstUnfinished < 0 && !"completed".equals(statuses[i])) firstUnfinished = i;
        }
        if (!hasActive && firstUnfinished >= 0) {
            markActiveById(db, ids[firstUnfinished]);
            statuses[firstUnfinished] = "active";
        }

        // 正規化二：currentLeg 夾在範圍內，若指到已完成的單就先往後找、找不到再從頭找第一筆未完成。
        int leg = Math.max(0, Math.min(payload.optInt("currentLeg", 0), size - 1));
        if ("completed".equals(statuses[leg])) {
            int found = -1;
            for (int i = leg + 1; i < size; i += 1) {
                if (!"completed".equals(statuses[i])) {
                    found = i;
                    break;
                }
            }
            if (found < 0) {
                for (int i = 0; i < leg; i += 1) {
                    if (!"completed".equals(statuses[i])) {
                        found = i;
                        break;
                    }
                }
            }
            leg = found >= 0 ? found : size - 1;
        }
        if (leg >= 0 && leg < size && !"completed".equals(statuses[leg])) {
            markSingleActive(db, ids[leg]);
        }

        long runStartedAt = payload.has("runStartedAt")
                ? payload.optLong("runStartedAt", current.runStartedAt) : current.runStartedAt;
        ContentValues values = new ContentValues();
        values.put("app_state", "running");
        values.put("current_leg", leg);
        values.put("run_started_at", runStartedAt);
        db.update("state", values, "id = 1", null);
    }

    /** 之後「回到待機」由呼叫端明確執行（例如 React 回到主頁後送出 reset 命令）。 */
    public synchronized Result reset(String commandId) {
        return reset(commandId, 0L);
    }

    public synchronized Result reset(String commandId, long expectedRunStartedAt) {
        if (expectedRunStartedAt > 0) {
            Snapshot current = snapshot();
            if (expectedRunStartedAt != current.runStartedAt) {
                return Result.reject("run_changed", current);
            }
        }
        String id = (commandId == null || commandId.isEmpty()) ? UUID.randomUUID().toString() : commandId;
        SQLiteDatabase db = helper.getWritableDatabase();
        db.beginTransaction();
        try {
            if (commandExists(db, id)) {
                db.setTransactionSuccessful();
                return Result.duplicate(snapshot());
            }
            db.delete("orders", null, null);
            clearState(db);
            updateState(db, snapshot().revision + 1, System.currentTimeMillis());
            recordCommand(db, id, "reset", "committed");
            db.setTransactionSuccessful();
            return Result.ok(snapshot());
        } catch (Exception error) {
            Log.e(TAG, "reset failed", error);
            return Result.reject("exception", snapshot());
        } finally {
            try {
                db.endTransaction();
            } catch (Exception ignored) {
            }
        }
    }

    // ---------------------------------------------------------------- 專法計算

    /**
     * 專法最低報酬：max(45, 4.0833 × 服務分鐘)，服務分鐘套 30 秒規則，結果進位到 0.1 元。
     * 公式與前端 rate-rules.ts minimumBasicRewardForOrder 完全對齊（先 floor 至分再 ceil 至角）。
     */
    public static double legalMinimum(long serviceSeconds) {
        if (serviceSeconds <= 0) return LEGAL_FLOOR;
        long wholeMinutes = serviceSeconds / 60L;
        long remainder = serviceSeconds % 60L;
        long minutes = wholeMinutes + (remainder >= 30 ? 1 : 0);
        long cents = (long) Math.floor(LEGAL_PER_MINUTE * 100d * minutes);
        double value = Math.ceil(cents / 10d) / 10d;
        return Math.max(LEGAL_FLOOR, value);
    }

    /**
     * 列出所有尚未被前端確認落帳的已完成趟次（防背景 WebView 凍結期間連開下一單掉戰績）。
     */
    public synchronized JSONArray listPendingRuns() {
        JSONArray result = new JSONArray();
        SQLiteDatabase db = helper.getReadableDatabase();
        try (Cursor cursor = db.rawQuery(
                "SELECT run_key, payload_json, created_at FROM completed_runs_outbox ORDER BY created_at ASC", null)) {
            while (cursor.moveToNext()) {
                try {
                    JSONObject entry = new JSONObject();
                    entry.put("runKey", cursor.getString(0));
                    entry.put("payload", new JSONObject(cursor.getString(1)));
                    entry.put("createdAt", cursor.getLong(2));
                    result.put(entry);
                } catch (JSONException error) {
                    Log.w(TAG, "bad outbox row", error);
                }
            }
        }
        return result;
    }

    /** 前端確認 localStorage 寫入成功後移除對應 outbox 項目。 */
    public synchronized boolean ackPendingRun(String runKey) {
        if (runKey == null || runKey.isEmpty()) return false;
        SQLiteDatabase db = helper.getWritableDatabase();
        int deleted = db.delete("completed_runs_outbox", "run_key = ?", new String[]{runKey});
        return deleted > 0;
    }

    private void enqueueCompletedRunOutbox(SQLiteDatabase db, long revision, long completedAtMs) {
        Snapshot snap = readSnapshotInDb(db);
        if (snap.orders.isEmpty()) return;
        long anchor = snap.runStartedAt > 0
                ? snap.runStartedAt
                : (snap.orders.get(0).acceptedAt > 0 ? snap.orders.get(0).acceptedAt : completedAtMs);
        String runKey = "run-" + anchor;
        JSONObject payload = snap.toJson();
        try {
            payload.put("revision", revision);
            payload.put("runKey", runKey);
            payload.put("endedAt", completedAtMs);
        } catch (JSONException error) {
            Log.w(TAG, "outbox payload build failed", error);
        }
        ContentValues values = new ContentValues();
        values.put("run_key", runKey);
        values.put("payload_json", payload.toString());
        values.put("created_at", completedAtMs);
        db.insertWithOnConflict("completed_runs_outbox", null, values, SQLiteDatabase.CONFLICT_IGNORE);
        Log.i(TAG, "enqueued completed run outbox key=" + runKey + " orders=" + snap.orders.size());
    }

    private Snapshot readSnapshotInDb(SQLiteDatabase db) {
        Snapshot snapshot = new Snapshot();
        try (Cursor cursor = db.rawQuery(
                "SELECT revision, app_state, current_leg, run_started_at FROM state WHERE id = 1", null)) {
            if (cursor.moveToFirst()) {
                snapshot.revision = cursor.getLong(0);
                snapshot.appState = cursor.getString(1);
                snapshot.currentLeg = cursor.getInt(2);
                snapshot.runStartedAt = cursor.getLong(3);
            }
        }
        try (Cursor cursor = db.rawQuery(
                "SELECT id, position, fee, est_minutes, accepted_at, status, completed_at, actual_seconds, store_prefix, est_time_source "
                        + "FROM orders ORDER BY position ASC", null)) {
            while (cursor.moveToNext()) {
                OrderSnapshot order = new OrderSnapshot();
                order.id = cursor.getString(0);
                order.position = cursor.getInt(1);
                order.fee = cursor.getDouble(2);
                order.estMinutes = cursor.getInt(3);
                order.acceptedAt = cursor.getLong(4);
                order.status = cursor.getString(5);
                order.completedAt = cursor.getLong(6);
                order.actualSeconds = cursor.getLong(7);
                order.storePrefix = cursor.isNull(8) ? "" : cursor.getString(8);
                order.estTimeSource = normalizeEstimateSource(cursor.isNull(9) ? "history" : cursor.getString(9));
                order.legalMinimum = legalMinimum(order.actualSeconds > 0 ? order.actualSeconds
                        : Math.max(0L, (System.currentTimeMillis() - order.acceptedAt) / 1000L));
                snapshot.orders.add(order);
                snapshot.totalFee += order.fee;
                snapshot.plannedMinutes += order.estMinutes;
            }
        }
        int maxLeg = Math.max(0, snapshot.orders.size() - 1);
        if (snapshot.currentLeg < 0) snapshot.currentLeg = 0;
        if (snapshot.currentLeg > maxLeg) snapshot.currentLeg = maxLeg;
        return snapshot;
    }

    /**
     * 把「這一單實際花多久」寫進店家統計（戰績回灌）。
     *
     * 分母用「平台估時」而不是使用者填的分鐘：平台估時可由金額反推
     * （max(11, round(金額 / 4.0833))），因此不需要使用者額外輸入。
     */
    private void recordStoreStat(SQLiteDatabase db, OrderSnapshot order, long actualSeconds) {
        String prefix = order.storePrefix == null ? "" : order.storePrefix.trim().toLowerCase();
        if (prefix.isEmpty() || actualSeconds <= 0) return;
        double platformMinutes = platformEstimateMinutes(order.fee);
        if (platformMinutes <= 0) return;
        double ratio = (actualSeconds / 60d) / platformMinutes;
        if (!Double.isFinite(ratio) || ratio <= 0) return;
        ratio = Math.max(0.2d, Math.min(5d, ratio));
        try (Cursor cursor = db.rawQuery(
                "SELECT samples, sum_ratio FROM store_stats WHERE prefix = ?", new String[]{prefix})) {
            int samples = 0;
            double sum = 0d;
            if (cursor.moveToFirst()) {
                samples = cursor.getInt(0);
                sum = cursor.getDouble(1);
            }
            ContentValues values = new ContentValues();
            values.put("prefix", prefix);
            values.put("samples", samples + 1);
            values.put("sum_ratio", sum + ratio);
            values.put("updated_at", System.currentTimeMillis());
            db.insertWithOnConflict("store_stats", null, values, SQLiteDatabase.CONFLICT_REPLACE);
            Log.i(TAG, "store stat " + prefix + " ratio=" + String.format(java.util.Locale.US, "%.2f", ratio)
                    + " samples=" + (samples + 1));
        }
    }

    /** 平台估時（由金額反推）；與前端 estimateMinutesFromFee 同源。 */
    public static double platformEstimateMinutes(double fee) {
        if (fee <= 0) return 0d;
        double rate = LEGAL_PER_MINUTE > 0 ? LEGAL_PER_MINUTE : 4.0833d;
        int floorMinutes = Math.max(1, (int) Math.floor(LEGAL_FLOOR / rate));
        if (fee <= LEGAL_FLOOR) return floorMinutes;
        return Math.max(floorMinutes + 1, Math.round(fee / rate));
    }

    /** 店家統計（本地累積）：樣本數與平均係數。 */
    public synchronized JSONObject storeStats(String prefix) {
        String key = prefix == null ? "" : prefix.trim().toLowerCase();
        JSONObject result = new JSONObject();
        if (key.isEmpty()) return result;
        SQLiteDatabase db = helper.getReadableDatabase();
        try (Cursor cursor = db.rawQuery(
                "SELECT samples, sum_ratio FROM store_stats WHERE prefix = ?", new String[]{key})) {
            if (cursor.moveToFirst()) {
                int samples = cursor.getInt(0);
                double sum = cursor.getDouble(1);
                try {
                    result.put("samples", samples);
                    result.put("ratio", samples > 0 ? sum / samples : 0d);
                } catch (org.json.JSONException ignored) {
                }
            }
        }
        return result;
    }

    /**
     * 合併後係數：明細種子（seed）＋ 本地累積，再套貝氏收縮 K=5。
     * seedSamples/seedRatio 由前端帶進來（來自 estimate-model.ts 的 STORE_TIME_RATIO）。
     */
    public synchronized double mergedStoreRatio(String prefix, int seedSamples, double seedRatio) {
        double localSamples = 0d;
        double localSum = 0d;
        JSONObject stats = storeStats(prefix);
        if (stats.has("samples")) {
            localSamples = stats.optInt("samples", 0);
            localSum = stats.optDouble("ratio", 0d) * localSamples;
        }
        double totalSamples = Math.max(0, seedSamples) + localSamples;
        double totalSum = Math.max(0, seedSamples) * (seedRatio > 0 ? seedRatio : 1d) + localSum;
        if (totalSamples <= 0) return 1d;
        double merged = totalSum / totalSamples;
        double shrunk = (totalSamples * merged + 5d * 1d) / (totalSamples + 5d);
        return Math.max(0.6d, Math.min(2.0d, shrunk));
    }

    // ---------------------------------------------------------------- 內部

    private void insertOrder(SQLiteDatabase db, int position, double fee, int estMinutes, long acceptedAt, String storePrefix, String estTimeSource) {
        ContentValues values = new ContentValues();
        values.put("id", UUID.randomUUID().toString());
        values.put("position", position);
        values.put("fee", fee);
        values.put("est_minutes", estMinutes);
        values.put("accepted_at", acceptedAt);
        values.put("status", "pending");
        values.put("completed_at", 0L);
        values.put("actual_seconds", 0L);
        values.put("store_prefix", storePrefix == null ? "" : storePrefix.trim().toLowerCase());
        values.put("est_time_source", normalizeEstimateSource(estTimeSource));
        db.insert("orders", null, values);
    }

    /**
     * 可指定 id / status / 時間的插入（sync_state 用）。
     * 欄位沿用 insertOrder，但 id 與 status 不寫死（不烤死 pending 與 randomUUID）。
     * 註：legal_minimum 沒有實體欄位，仍由 actualSeconds 即時推算，故不另存。
     */
    private void insertOrderFull(SQLiteDatabase db, String id, int position, double fee, int estMinutes,
                                 long acceptedAt, String status, long completedAt, long actualSeconds,
                                 String storePrefix, String estTimeSource) {
        ContentValues values = new ContentValues();
        values.put("id", id);
        values.put("position", position);
        values.put("fee", fee);
        values.put("est_minutes", estMinutes);
        values.put("accepted_at", acceptedAt);
        values.put("status", normalizeStatus(status));
        values.put("completed_at", completedAt);
        values.put("actual_seconds", actualSeconds);
        values.put("store_prefix", storePrefix == null ? "" : storePrefix.trim().toLowerCase());
        values.put("est_time_source", normalizeEstimateSource(estTimeSource));
        db.insertWithOnConflict("orders", null, values, SQLiteDatabase.CONFLICT_REPLACE);
    }

    /** 只接受 platform / manual / history，其餘一律收斂為 history。 */
    public static String normalizeEstimateSource(String source) {
        if ("manual".equals(source) || "platform".equals(source)) return source;
        return "history";
    }

    /** 只接受 pending / active / completed，其餘一律視為 pending。 */
    private static String normalizeStatus(String status) {
        if ("active".equals(status) || "completed".equals(status)) return status;
        return "pending";
    }

    private void markSingleActive(SQLiteDatabase db, String activeId) {
        ContentValues pending = new ContentValues();
        pending.put("status", "pending");
        db.update("orders", pending, "status = 'active'", null);
        ContentValues active = new ContentValues();
        active.put("status", "active");
        db.update("orders", active, "id = ? AND status != 'completed'", new String[]{activeId});
    }

    private void markActiveById(SQLiteDatabase db, String id) {
        ContentValues active = new ContentValues();
        active.put("status", "active");
        db.update("orders", active, "id = ? AND status = 'pending'", new String[]{id});
    }

    private void markActive(SQLiteDatabase db, int position) {
        ContentValues active = new ContentValues();
        active.put("status", "active");
        db.update("orders", active, "position = ? AND status = 'pending'", new String[]{String.valueOf(position)});
    }

    private void updateState(SQLiteDatabase db, long revision, long now) {
        ContentValues values = new ContentValues();
        values.put("revision", revision);
        values.put("updated_at", now);
        db.update("state", values, "id = 1", null);
    }

    private void clearState(SQLiteDatabase db) {
        ContentValues values = new ContentValues();
        values.put("app_state", "idle");
        values.put("current_leg", 0);
        values.put("run_started_at", 0L);
        db.update("state", values, "id = 1", null);
    }

    private boolean commandExists(SQLiteDatabase db, String commandId) {
        try (Cursor cursor = db.rawQuery("SELECT 1 FROM commands WHERE command_id = ?", new String[]{commandId})) {
            return cursor.moveToFirst();
        }
    }

    private void recordCommand(SQLiteDatabase db, String commandId, String action, String result) {
        ContentValues values = new ContentValues();
        values.put("command_id", commandId);
        values.put("action", action);
        values.put("at", System.currentTimeMillis());
        values.put("result", result);
        db.insertWithOnConflict("commands", null, values, SQLiteDatabase.CONFLICT_IGNORE);
    }

    private void seedState(SQLiteDatabase db) {
        ContentValues values = new ContentValues();
        values.put("id", 1);
        values.put("revision", 0L);
        values.put("app_state", "idle");
        values.put("current_leg", 0);
        values.put("run_started_at", 0L);
        values.put("updated_at", System.currentTimeMillis());
        db.insertWithOnConflict("state", null, values, SQLiteDatabase.CONFLICT_IGNORE);
    }

    private static final class DbHelper extends SQLiteOpenHelper {
        DbHelper(Context context, String dbName) {
            super(context, dbName, null, DB_VERSION);
        }

        @Override
        public void onCreate(SQLiteDatabase db) {
            db.execSQL("CREATE TABLE state ("
                    + "id INTEGER PRIMARY KEY CHECK (id = 1),"
                    + "revision INTEGER NOT NULL DEFAULT 0,"
                    + "app_state TEXT NOT NULL DEFAULT 'idle',"
                    + "current_leg INTEGER NOT NULL DEFAULT 0,"
                    + "run_started_at INTEGER NOT NULL DEFAULT 0,"
                    + "updated_at INTEGER NOT NULL DEFAULT 0)");
            db.execSQL("CREATE TABLE orders ("
                    + "id TEXT PRIMARY KEY,"
                    + "position INTEGER NOT NULL,"
                    + "fee REAL NOT NULL DEFAULT 0,"
                    + "est_minutes INTEGER NOT NULL DEFAULT 20,"
                    + "accepted_at INTEGER NOT NULL DEFAULT 0,"
                    + "status TEXT NOT NULL DEFAULT 'pending',"
                    + "completed_at INTEGER NOT NULL DEFAULT 0,"
                    + "actual_seconds INTEGER NOT NULL DEFAULT 0,"
                    + "store_prefix TEXT NOT NULL DEFAULT '',"
                    + "est_time_source TEXT NOT NULL DEFAULT 'history')");
            db.execSQL("CREATE TABLE store_stats ("
                    + "prefix TEXT PRIMARY KEY,"
                    + "samples INTEGER NOT NULL DEFAULT 0,"
                    + "sum_ratio REAL NOT NULL DEFAULT 0,"
                    + "updated_at INTEGER NOT NULL DEFAULT 0)");
            db.execSQL("CREATE TABLE completed_runs_outbox ("
                    + "run_key TEXT PRIMARY KEY,"
                    + "payload_json TEXT NOT NULL,"
                    + "created_at INTEGER NOT NULL)");
            db.execSQL("CREATE TABLE commands ("
                    + "command_id TEXT PRIMARY KEY,"
                    + "action TEXT NOT NULL,"
                    + "at INTEGER NOT NULL,"
                    + "result TEXT NOT NULL)");
            ContentValues values = new ContentValues();
            values.put("id", 1);
            values.put("updated_at", System.currentTimeMillis());
            db.insertWithOnConflict("state", null, values, SQLiteDatabase.CONFLICT_IGNORE);
        }

        @Override
        public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {
            if (oldVersion < 2) {
                // V2：訂單加店家前綴 + 店家統計表（戰績回灌用）。
                try {
                    db.execSQL("ALTER TABLE orders ADD COLUMN store_prefix TEXT NOT NULL DEFAULT '' ");
                } catch (Exception ignored) {
                }
                db.execSQL("CREATE TABLE IF NOT EXISTS store_stats ("
                        + "prefix TEXT PRIMARY KEY,"
                        + "samples INTEGER NOT NULL DEFAULT 0,"
                        + "sum_ratio REAL NOT NULL DEFAULT 0,"
                        + "updated_at INTEGER NOT NULL DEFAULT 0)");
            }
            if (oldVersion < 3) {
                // V3：訂單加估時來源 + 已完成趟次 outbox 表（防背景連續跑單遺失戰績）。
                try {
                    db.execSQL("ALTER TABLE orders ADD COLUMN est_time_source TEXT NOT NULL DEFAULT 'history'");
                } catch (Exception ignored) {
                }
                db.execSQL("CREATE TABLE IF NOT EXISTS completed_runs_outbox ("
                        + "run_key TEXT PRIMARY KEY,"
                        + "payload_json TEXT NOT NULL,"
                        + "created_at INTEGER NOT NULL)");
            }
        }
    }
}