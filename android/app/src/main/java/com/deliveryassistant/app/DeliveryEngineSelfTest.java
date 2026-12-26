package com.deliveryassistant.app;

import android.content.Context;
import android.util.Log;

import org.json.JSONObject;

/**
 * DeliveryEngine 的裝置端自我測試（不需要額外測試框架）。
 *
 * 為什麼要這樣做：這個專案沒有 Android JVM 測試環境，
 * 而我們要驗的正是「真實 SQLite 交易 + 冪等 + 版本號」這些只有在裝置上才成立的行為。
 * 因此提供一個可用 adb 觸發的自我測試，把結果寫進 logcat（tag=DeliveryEngineTest），
 * 讓「狀態機正確」這件事有可重現的證據，而不是靠看畫面猜。
 *
 * 觸發方式：
 *   adb shell am start -n com.deliveryassistant.app/.MainActivity --ez engineSelfTest true
 */
public final class DeliveryEngineSelfTest {

    private static final String TAG = "DeliveryEngineTest";

    private DeliveryEngineSelfTest() {
    }

    /** 執行完整測試；回傳 PASS/FAIL 摘要字串（同時寫入 logcat）。 */
    public static String run(Context context) {
        StringBuilder report = new StringBuilder();
        final StringBuilder failures = new StringBuilder();
        DeliveryEngine engine = DeliveryEngine.getTestInstance(context); // 獨立 DB，保護使用者 delivery.db
        String testRunId = "selftest-" + java.util.UUID.randomUUID() + "-";
        java.util.Set<String> preExistingOutboxKeys = new java.util.HashSet<>();
        try {
            org.json.JSONArray initialPending = engine.listPendingRuns();
            for (int i = 0; i < initialPending.length(); i++) {
                String rk = initialPending.optJSONObject(i).optString("runKey", "");
                if (!rk.isEmpty()) preExistingOutboxKeys.add(rk);
            }
        } catch (Exception ignored) {
        }

        try {
            engine.reset(testRunId + "reset-1");
            DeliveryEngine.Snapshot idle = engine.snapshot();
            check(failures, report, "1. reset 後為 idle", "idle".equals(idle.appState));
            check(failures, report, "1b. reset 後沒有訂單", idle.orders.isEmpty());

            JSONObject startPayload = new JSONObject();
            startPayload.put("fee", 110);
            startPayload.put("count", 2);
            startPayload.put("minutes", 27);
            startPayload.put("acceptOffsetSeconds", 30);

            DeliveryEngine.Result started = engine.execute(testRunId + "start", DeliveryEngine.ACTION_START, startPayload);
            check(failures, report, "2. start 成功", started.ok);
            check(failures, report, "2b. start 後 running", "running".equals(started.snapshot.appState));
            check(failures, report, "2c. start 建立 2 單", started.snapshot.orders.size() == 2);
            long revisionAfterStart = started.snapshot.revision;

            DeliveryEngine.Result duplicate = engine.execute(testRunId + "start", DeliveryEngine.ACTION_START, startPayload);
            check(failures, report, "3. 同 commandId 重送被視為 duplicate", duplicate.duplicate);
            check(failures, report, "3b. duplicate 不會多建訂單", duplicate.snapshot.orders.size() == 2);
            check(failures, report, "3c. duplicate 不會推進 revision",
                    duplicate.snapshot.revision == revisionAfterStart);

            DeliveryEngine.Result next = engine.execute(testRunId + "next-1", DeliveryEngine.ACTION_NEXT, null);
            check(failures, report, "4. 第一次 next 成功", next.ok);
            check(failures, report, "4b. currentLeg 變成 1", next.snapshot.currentLeg == 1);
            check(failures, report, "4c. 第一單已標記完成",
                    "completed".equals(next.snapshot.orders.get(0).status));
            check(failures, report, "4d. 第一單有實際秒數", next.snapshot.orders.get(0).actualSeconds >= 0);
            check(failures, report, "4e. 法定下限至少 45 元",
                    next.snapshot.orders.get(0).legalMinimum >= DeliveryEngine.LEGAL_FLOOR);

            DeliveryEngine.Result nextAgain = engine.execute(testRunId + "next-2", DeliveryEngine.ACTION_NEXT, null);
            check(failures, report, "5. 最後一單 next 後轉 summary",
                    "summary".equals(nextAgain.snapshot.appState));
            check(failures, report, "5b. 兩單都完成",
                    nextAgain.snapshot.orders.get(0).actualSeconds >= 0
                            && nextAgain.snapshot.orders.get(1).actualSeconds >= 0);

            JSONObject addPayload = new JSONObject();
            addPayload.put("fee", 45);
            addPayload.put("minutes", 11);
            DeliveryEngine.Result addWhenIdle = engine.execute(testRunId + "add-idle", DeliveryEngine.ACTION_ADD, addPayload);
            check(failures, report, "6. 非 running 時 add 被拒絕", !addWhenIdle.ok);
            check(failures, report, "6b. 拒絕原因為 not_running", "not_running".equals(addWhenIdle.reason));

            DeliveryEngine.Result restarted = engine.execute(testRunId + "start-2", DeliveryEngine.ACTION_START, startPayload);
            check(failures, report, "7. summary 後可以再開新趟", restarted.ok
                    && "running".equals(restarted.snapshot.appState));

            DeliveryEngine.Result addOk = engine.execute(testRunId + "add-1", DeliveryEngine.ACTION_ADD, addPayload);
            check(failures, report, "8. running 時 add 成功", addOk.ok && addOk.snapshot.orders.size() == 3);
            check(failures, report, "8b. 加單金額 45 元", Math.abs(addOk.snapshot.orders.get(2).fee - 45d) < 0.001);

            DeliveryEngine.Result completed = engine.execute(testRunId + "complete", DeliveryEngine.ACTION_COMPLETE, null);
            check(failures, report, "9. complete 全部完成並轉 summary",
                    completed.ok && "summary".equals(completed.snapshot.appState));

            // 重新取得 engine 快照（模擬程序重啟後讀 DB）
            DeliveryEngine.Snapshot reread = engine.snapshot();
            check(failures, report, "10. 重新讀取快照與命令結果一致",
                    reread.revision == completed.snapshot.revision
                            && "summary".equals(reread.appState));

            // 12. 戰績回灌：帶店家前綴開單 → 完成 → 店家統計應該 +1
            engine.reset(testRunId + "reset-3");
            JSONObject storeStart = new JSONObject();
            storeStart.put("fee", 60);
            storeStart.put("count", 1);
            storeStart.put("minutes", 15);
            storeStart.put("storePrefix", "tst1");
            engine.execute(testRunId + "store-start", DeliveryEngine.ACTION_START, storeStart);
            engine.execute(testRunId + "store-next", DeliveryEngine.ACTION_NEXT, null);
            JSONObject stats = engine.storeStats("tst1");
            check(failures, report, "12. 完成後寫入店家統計", stats.optInt("samples", 0) >= 1,
                    "samples=" + stats.optInt("samples", 0));
            double merged = engine.mergedStoreRatio("tst1", 0, 1d);
            check(failures, report, "12b. 合併係數有反應（樣本 1 筆 + 收縮）", Math.abs(merged - 1d) > 0.001,
                    String.format(java.util.Locale.US, "%.2f", merged));
            check(failures, report, "12c. 沒有前綴的店回傳 1", Math.abs(engine.mergedStoreRatio("", 0, 1d) - 1d) < 0.001);

            engine.reset(testRunId + "reset-outbox");
            JSONObject outboxStart1 = new JSONObject();
            outboxStart1.put("fee", 75);
            outboxStart1.put("count", 1);
            outboxStart1.put("minutes", 25);
            outboxStart1.put("estTimeSource", "manual");
            DeliveryEngine.Result r1 = engine.execute(testRunId + "outbox-start-1", DeliveryEngine.ACTION_START, outboxStart1);
            check(failures, report, "13a. estTimeSource 保留 manual",
                    r1.ok && "manual".equals(r1.snapshot.orders.get(0).estTimeSource));
            DeliveryEngine.Result r1Done = engine.execute(testRunId + "outbox-done-1", DeliveryEngine.ACTION_COMPLETE, null);
            String runKey1 = "run-" + r1Done.snapshot.runStartedAt;
            JSONObject outboxStart2 = new JSONObject();
            outboxStart2.put("fee", 50);
            outboxStart2.put("count", 1);
            outboxStart2.put("minutes", 12);
            DeliveryEngine.Result secondRun =
                    engine.execute(testRunId + "outbox-start-2", DeliveryEngine.ACTION_START, outboxStart2);
            long activeRunStart = secondRun.snapshot.runStartedAt;
            DeliveryEngine.Result oldReset = engine.reset(testRunId + "late-reset", activeRunStart - 1);
            check(failures, report, "13e. 舊趟重置不能清除第二趟",
                    !oldReset.ok && "run_changed".equals(oldReset.reason)
                            && oldReset.snapshot.revision == secondRun.snapshot.revision
                            && "running".equals(oldReset.snapshot.appState));
            org.json.JSONArray pending = engine.listPendingRuns();
            boolean foundRun1 = false;
            for (int i = 0; i < pending.length(); i++) {
                if (runKey1.equals(pending.optJSONObject(i).optString("runKey", ""))) {
                    foundRun1 = true;
                    break;
                }
            }
            check(failures, report, "13b. 開第二單後第一單仍在 outbox", foundRun1);
            engine.ackPendingRun(runKey1);
            org.json.JSONArray pendingAfterAck = engine.listPendingRuns();
            boolean stillThere = false;
            for (int i = 0; i < pendingAfterAck.length(); i++) {
                if (runKey1.equals(pendingAfterAck.optJSONObject(i).optString("runKey", ""))) {
                    stillThere = true;
                    break;
                }
            }
            check(failures, report, "13c. ackPendingRun 後從 outbox 移除", !stillThere);

            // 14. 多單亂序指定切換與指定完成（先送第 2 單 → 再送第 3 單 → 循環回第 1 單收工）
            engine.reset(testRunId + "reset-ooo");
            JSONObject oooStart = new JSONObject();
            oooStart.put("fee", 180);
            oooStart.put("count", 3);
            oooStart.put("minutes", 30);
            oooStart.put("acceptOffsetSeconds", 60);
            engine.execute(testRunId + "ooo-start", DeliveryEngine.ACTION_START, oooStart);
            JSONObject sel2 = new JSONObject();
            sel2.put("orderIndex", 2);
            DeliveryEngine.Result rSel2 = engine.execute(testRunId + "ooo-sel2", DeliveryEngine.ACTION_SELECT_ORDER, sel2);
            check(failures, report, "14a. select_order 切換到第 3 單",
                    rSel2.ok && rSel2.snapshot.currentLeg == 2 && "active".equals(rSel2.snapshot.orders.get(2).status)
                            && "pending".equals(rSel2.snapshot.orders.get(0).status));
            JSONObject comp1 = new JSONObject();
            comp1.put("orderIndex", 1);
            DeliveryEngine.Result rComp1 = engine.execute(testRunId + "ooo-comp1", DeliveryEngine.ACTION_COMPLETE_ORDER, comp1);
            check(failures, report, "14b. 先完成第 2 單且保留第 3 單為焦點",
                    rComp1.ok && "running".equals(rComp1.snapshot.appState)
                            && "completed".equals(rComp1.snapshot.orders.get(1).status)
                            && rComp1.snapshot.currentLeg == 2
                            && rComp1.snapshot.remainingCount() == 2);
            JSONObject comp2 = new JSONObject();
            comp2.put("orderIndex", 2);
            DeliveryEngine.Result rComp2 = engine.execute(testRunId + "ooo-comp2", DeliveryEngine.ACTION_COMPLETE_ORDER, comp2);
            check(failures, report, "14c. 再完成第 3 單後循環回到第 1 單且判定最後一單",
                    rComp2.ok && "running".equals(rComp2.snapshot.appState)
                            && rComp2.snapshot.currentLeg == 0
                            && rComp2.snapshot.remainingCount() == 1
                            && rComp2.snapshot.toJson().optBoolean("isLastLeg", false));
            JSONObject comp0 = new JSONObject();
            comp0.put("orderIndex", 0);
            DeliveryEngine.Result rComp0 = engine.execute(testRunId + "ooo-comp0", DeliveryEngine.ACTION_COMPLETE_ORDER, comp0);
            check(failures, report, "14d. 完成最後第 1 單轉 summary",
                    rComp0.ok && "summary".equals(rComp0.snapshot.appState) && rComp0.snapshot.remainingCount() == 0);

            DeliveryEngine.Result hudIdleReset = engine.reset(testRunId + "hud-idle-reset");
            org.json.JSONArray outboxAfterHudReset = engine.listPendingRuns();
            boolean retainedCompletedRun = false;
            for (int i = 0; i < outboxAfterHudReset.length(); i++) {
                String runKey = outboxAfterHudReset.optJSONObject(i).optString("runKey", "");
                if (!runKey.isEmpty() && !preExistingOutboxKeys.contains(runKey)) {
                    retainedCompletedRun = true;
                    break;
                }
            }
            check(failures, report, "14e. summary 後立即回 idle 仍保留待同步戰績",
                    hudIdleReset.ok && "idle".equals(hudIdleReset.snapshot.appState) && retainedCompletedRun);

            // 清理本輪自測在 #5/#9/#12 寫入 completed_runs_outbox 的測試單，避免污染正式戰績
            org.json.JSONArray postTestPending = engine.listPendingRuns();
            for (int i = 0; i < postTestPending.length(); i++) {
                String rk = postTestPending.optJSONObject(i).optString("runKey", "");
                if (!rk.isEmpty() && !preExistingOutboxKeys.contains(rk)) {
                    engine.ackPendingRun(rk);
                }
            }
            org.json.JSONArray verifyCleanPending = engine.listPendingRuns();
            boolean hasLeakedSelfTestOutbox = false;
            for (int i = 0; i < verifyCleanPending.length(); i++) {
                String rk = verifyCleanPending.optJSONObject(i).optString("runKey", "");
                if (!rk.isEmpty() && !preExistingOutboxKeys.contains(rk)) {
                    hasLeakedSelfTestOutbox = true;
                    break;
                }
            }
            check(failures, report, "13d. 自測結束後不殘留測試 outbox", !hasLeakedSelfTestOutbox);

            engine.reset(testRunId + "reset-2");
            check(failures, report, "11. 收尾 reset 回 idle",
                    "idle".equals(engine.snapshot().appState));
        } catch (Exception error) {
            failures.append("EXCEPTION: ").append(error).append('\n');
            Log.e(TAG, "selftest exception", error);
        } finally {
            try {
                org.json.JSONArray leftover = engine.listPendingRuns();
                for (int i = 0; i < leftover.length(); i++) {
                    String rk = leftover.optJSONObject(i).optString("runKey", "");
                    if (!rk.isEmpty() && !preExistingOutboxKeys.contains(rk)) {
                        engine.ackPendingRun(rk);
                    }
                }
            } catch (Exception ignored) {
            }
        }

        String verdict = failures.length() == 0 ? "PASS" : "FAIL";
        String summary = "DeliveryEngine selftest " + verdict + "\n" + report;
        if (failures.length() > 0) {
            summary += "\n---- 失敗項目 ----\n" + failures;
        }
        Log.i(TAG, summary);
        return summary;
    }

    /** 帶補充資訊的多載（失敗時把 detail 一起寫進報告，方便定位）。 */
    private static void check(StringBuilder failures, StringBuilder report, String name, boolean condition,
                              String detail) {
        check(failures, report, name, condition);
        if (!condition && detail != null && !detail.isEmpty()) {
            failures.append("       detail: ").append(detail).append('\n');
        }
    }

    private static void check(StringBuilder failures, StringBuilder report, String name, boolean condition) {
        report.append(condition ? "  ok   " : "  FAIL ").append(name).append('\n');
        if (!condition) {
            failures.append(name).append('\n');
        }
    }
}
