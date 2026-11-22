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
    private static final int DB_VERSION = 2;

    public static final String ACTION_START = "start_delivery";
    public static final String ACTION_ADD = "add_order";
    public static final String ACTION_NEXT = "next_leg";
    public static final String ACTION_COMPLETE = "complete_delivery";

    /** 專法：每單地板 45 元、每分鐘 4.0833 元、進位到 0.1 元、30 秒進位規則。 */
    public static final double LEGAL_FLOOR = 45d;
    public static final double LEGAL_PER_MINUTE = 4.0833d;

    private static volatile DeliveryEngine instance;

    private final DbHelper helper;

    private DeliveryEngine(Context context) {
        this.helper = new DbHelper(context.getApplicationContext());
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

        public OrderSnapshot activeOrder() {
            if (currentLeg < 0 || currentLeg >= orders.size()) return null;
            return orders.get(currentLeg);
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
                json.put("isLastLeg", orders.size() > 0 && currentLeg >= orders.size() - 1);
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
                "SELECT id, position, fee, est_minutes, accepted_at, status, completed_at, actual_seconds, store_prefix "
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
                order.legalMinimum = legalMinimum(order.actualSeconds > 0 ? order.actualSeconds
                        : Math.max(0L, (System.currentTimeMillis() - order.acceptedAt) / 1000L));
                snapshot.orders.add(order);
                snapshot.totalFee += order.fee;
                snapshot.plannedMinutes += order.estMinutes;
            }
        }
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
            switch (action) {
                case ACTION_START:
                    applyStart(db, payload, now);
                    break;
                case ACTION_ADD:
                    applyAdd(db, payload, current, now);
                    break;
                case ACTION_NEXT:
                    applyNext(db, current, now);
                    break;
                case ACTION_COMPLETE:
                    applyComplete(db, payload, current, now);
                    break;
                default:
                    recordCommand(db, id, action, "rejected:unknown_action");
                    db.setTransactionSuccessful();
                    return Result.reject("unknown_action", current);
            }
            updateState(db, revision, now);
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
        long runStart = acceptedAt;
        for (int index = 0; index < count; index += 1) {
            double orderFee = fee;
            if (fees != null && fees.length() == count) {
                orderFee = fees.optDouble(index, fee);
            } else if (count > 1) {
                orderFee = Math.round((fee / count) * 100d) / 100d;
            }
            insertOrder(db, index, orderFee, minutes, acceptedAt, payload.optString("storePrefix", ""));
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
        int position = current.orders.size();
        for (int i = 0; i < count; i += 1) {
            insertOrder(db, position + i, count > 1 ? Math.round((fee / count) * 100d) / 100d : fee, minutes, now,
                    payload.optString("storePrefix", ""));
        }
    }

    private void applyNext(SQLiteDatabase db, Snapshot current, long now) {
        int leg = current.currentLeg;
        if (leg >= current.orders.size()) return;
        OrderSnapshot order = current.orders.get(leg);
        long seconds = Math.max(0L, (now - order.acceptedAt) / 1000L);
        ContentValues completed = new ContentValues();
        completed.put("status", "completed");
        completed.put("completed_at", now);
        completed.put("actual_seconds", seconds);
        db.update("orders", completed, "id = ?", new String[]{order.id});
        recordStoreStat(db, order, seconds);

        int next = leg + 1;
        if (next >= current.orders.size()) {
            ContentValues values = new ContentValues();
            values.put("app_state", "summary");
            values.put("current_leg", current.orders.size() - 1);
            db.update("state", values, "id = 1", null);
        } else {
            ContentValues values = new ContentValues();
            values.put("current_leg", next);
            db.update("state", values, "id = 1", null);
            markActive(db, next);
        }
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

    /** 之後「回到待機」由呼叫端明確執行（例如 React 回到主頁後送出 reset 命令）。 */
    public synchronized Result reset(String commandId) {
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
     * 這段刻意放在原生：即使 WebView 完全沒醒，HUD 顯示的金額也必須是對的。
     */
    public static double legalMinimum(long serviceSeconds) {
        if (serviceSeconds <= 0) return LEGAL_FLOOR;
        long wholeMinutes = serviceSeconds / 60L;
        long remainder = serviceSeconds % 60L;
        long minutes = wholeMinutes + (remainder >= 30 ? 1 : 0);
        double raw = LEGAL_PER_MINUTE * 10d * minutes;
        double value = Math.ceil(raw) / 10d;
        return Math.max(LEGAL_FLOOR, value);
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

    private void insertOrder(SQLiteDatabase db, int position, double fee, int estMinutes, long acceptedAt, String storePrefix) {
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
        db.insert("orders", null, values);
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
        DbHelper(Context context) {
            super(context, DB_NAME, null, DB_VERSION);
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
                    + "store_prefix TEXT NOT NULL DEFAULT '')");
            db.execSQL("CREATE TABLE store_stats ("
                    + "prefix TEXT PRIMARY KEY,"
                    + "samples INTEGER NOT NULL DEFAULT 0,"
                    + "sum_ratio REAL NOT NULL DEFAULT 0,"
                    + "updated_at INTEGER NOT NULL DEFAULT 0)");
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
        }
    }
}