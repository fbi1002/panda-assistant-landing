#!/usr/bin/env python
import base64
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
import xml.etree.ElementTree as ET
from datetime import datetime
from pathlib import Path

import websocket


ROOT = Path(__file__).resolve().parent.parent
REPORTS_ROOT = ROOT / "reports" / "automation" / "android-business-smoke-critical"
ADB = r"C:\Android\Sdk\platform-tools\adb.exe"
APPLICATION_ID = "com.deliveryassistant.app"
MAIN_ACTIVITY = f"{APPLICATION_ID}/.MainActivity"
HISTORY_TAB_X = 756
BOTTOM_TAB_Y = 2265
DEVTOOLS_PORT = 9337
FINE_LOCATION = "android.permission.ACCESS_FINE_LOCATION"
BACKGROUND_LOCATION = "android.permission.ACCESS_BACKGROUND_LOCATION"


def load_coord_module():
    coord_path = ROOT / "reports" / "stress" / "hualien_coord_batch.py"
    spec = importlib.util.spec_from_file_location("coord_batch", coord_path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def adb(*args: str, check: bool = True) -> str:
    result = subprocess.run(
        [ADB, *args],
        check=check,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    return result.stdout


def tap(x: int, y: int, sleep_s: float = 0.8) -> None:
    adb("shell", "input", "tap", str(x), str(y))
    time.sleep(sleep_s)


def long_press(x: int, y: int, duration_ms: int = 1000, sleep_s: float = 1.0) -> None:
    adb("shell", "input", "swipe", str(x), str(y), str(x), str(y), str(duration_ms))
    time.sleep(sleep_s)


def press_back(sleep_s: float = 0.8) -> None:
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(sleep_s)


def press_home(sleep_s: float = 0.8) -> None:
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    time.sleep(sleep_s)


def force_stop_app(wait_s: float = 1.0) -> None:
    adb("shell", "am", "force-stop", APPLICATION_ID, check=False)
    time.sleep(wait_s)


def start_main_activity(wait_s: float = 2.5, *extra_args: str) -> None:
    adb("shell", "am", "start", "-W", "-n", MAIN_ACTIVITY, *extra_args)
    time.sleep(wait_s)


def ensure_calculator_tab(coord) -> str:
    for _ in range(5):
        tap(110, BOTTOM_TAB_Y, sleep_s=0.9)
        state = coord.dismiss_alert_if_needed()
        if state in {"idle", "summary", "running"}:
            return state
        press_back(0.8)
    raise RuntimeError(f"Could not reach calculator tab from current app state: {coord.detect_state()[0]}")


def robust_prepare_idle(coord) -> None:
    for attempt in range(4):
        start_main_activity(wait_s=2.0)
        state = ensure_calculator_tab(coord)
        if state == "summary":
            coord.finish_summary()
            state = coord.dismiss_alert_if_needed()
        if state == "running":
            long_press(120, 1995, duration_ms=1000, sleep_s=1.2)
            state = coord.dismiss_alert_if_needed()
        if state == "idle":
            return
        press_back(0.8)
        time.sleep(0.5)
        if attempt == 1:
            force_stop_app()
    raise RuntimeError(f"Could not reach idle state, got {coord.detect_state()[0]}")


def read_top_activity() -> str:
    output = adb("shell", "dumpsys", "activity", "activities")
    for line in output.splitlines():
        if "topResumedActivity=" in line or "ResumedActivity:" in line:
            return line.strip()
    return ""


def capture_artifact(name: str, report_dir: Path) -> None:
    remote = f"/sdcard/{name}.png"
    local = report_dir / f"{name}.png"
    temp_local = Path(tempfile.gettempdir()) / f"codex-{name}.png"
    adb("shell", "screencap", "-p", remote)
    subprocess.run(
        [ADB, "pull", remote, str(temp_local)],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    shutil.copyfile(temp_local, local)


def capture_dump(name: str, report_dir: Path) -> Path:
    remote = f"/sdcard/{name}.xml"
    local = report_dir / f"{name}.xml"
    temp_local = Path(tempfile.gettempdir()) / f"codex-{name}.xml"
    adb("shell", "uiautomator", "dump", remote)
    subprocess.run(
        [ADB, "pull", remote, str(temp_local)],
        check=True,
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    shutil.copyfile(temp_local, local)
    return local


def parse_bounds_center(bounds: str) -> tuple[int, int] | None:
    match = re.match(r"\[(\d+),(\d+)\]\[(\d+),(\d+)\]", bounds or "")
    if not match:
        return None
    x1, y1, x2, y2 = map(int, match.groups())
    return ((x1 + x2) // 2, (y1 + y2) // 2)


def find_node_center(xml_path: Path, *, resource_id: str | None = None, text_values: list[str] | None = None) -> tuple[int, int] | None:
    tree = ET.parse(xml_path)
    root = tree.getroot()
    for node in root.iter("node"):
        node_resource_id = node.attrib.get("resource-id", "")
        node_text = node.attrib.get("text", "")
        if resource_id and node_resource_id == resource_id:
            return parse_bounds_center(node.attrib.get("bounds", ""))
        if text_values and node_text in text_values:
            return parse_bounds_center(node.attrib.get("bounds", ""))
    return None


def dismiss_ok_dialog(report_dir: Path, name: str) -> bool:
    xml_path = capture_dump(name, report_dir)
    center = find_node_center(xml_path, resource_id="android:id/button1", text_values=["OK", "確定"])
    if not center:
        return False
    tap(center[0], center[1], sleep_s=1.0)
    return True


def save_json(report_dir: Path, payload: dict) -> None:
    report_dir.mkdir(parents=True, exist_ok=True)
    (report_dir / "summary.json").write_text(f"{json.dumps(payload, ensure_ascii=False, indent=2)}\n", encoding="utf8")


def scan_logcat(report_dir: Path) -> tuple[str, list[str]]:
    log_path = report_dir / "logcat.txt"
    output = adb("logcat", "-d")
    log_path.write_text(output, encoding="utf8")
    patterns = [
        "FATAL EXCEPTION",
        "am_crash",
        "ANR in",
        "Process com.deliveryassistant.app has died",
        "Unable to start activity",
        "Force finishing activity",
        "Fatal signal",
    ]
    hits = [line for line in output.splitlines() if any(pattern in line for pattern in patterns)]
    return output, hits


def filter_log_lines(output: str, patterns: list[str], limit: int = 80) -> list[str]:
    matches = [line for line in output.splitlines() if any(pattern in line for pattern in patterns)]
    return matches[:limit]


def resolve_webview_target(port: int = DEVTOOLS_PORT, retries: int = 12, delay_s: float = 0.5) -> dict:
    for _ in range(retries):
        unix_output = adb("shell", "cat", "/proc/net/unix")
        match = re.search(r"@([^\s]*webview_devtools_remote_[^\s]*)", unix_output)
        if match:
            socket_name = match.group(1)
            adb("forward", f"tcp:{port}", f"localabstract:{socket_name}", check=False)
            with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=5) as response:
                targets = json.loads(response.read().decode("utf-8"))
            page_target = next((item for item in targets if item.get("type") == "page"), None)
            if page_target:
                return page_target
        time.sleep(delay_s)
    raise RuntimeError("Could not resolve Android WebView DevTools target")


def evaluate_webview(expression: str, port: int = DEVTOOLS_PORT):
    target = resolve_webview_target(port=port)
    ws = websocket.create_connection(target["webSocketDebuggerUrl"], timeout=5, suppress_origin=True)
    try:
        ws.send(json.dumps({
            "id": 1,
            "method": "Runtime.evaluate",
            "params": {
                "expression": expression,
                "returnByValue": True,
            },
        }))
        response = json.loads(ws.recv())
        if "exceptionDetails" in response.get("result", {}):
            raise RuntimeError(f"Runtime.evaluate failed: {response['result']['exceptionDetails']}")
        return response["result"]["result"].get("value")
    finally:
        ws.close()


def webview_text_snapshot(limit: int = 12000) -> dict:
    payload = evaluate_webview(
        f"""
        JSON.stringify({{
          title: document.title,
          text: document.body.innerText.slice(0, {limit})
        }})
        """
    )
    return json.loads(payload)


def click_text_candidate(candidates: list[str], contains: bool = False) -> dict:
    payload = evaluate_webview(
        f"""
        (() => {{
          const candidates = {json.dumps(candidates, ensure_ascii=False)};
          const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
          const elements = Array.from(document.querySelectorAll('button,[role="button"],[role="tab"]'));
          const texts = elements.map((el) => norm(el.innerText || el.textContent));
          const matcher = (value) => contains
            ? candidates.some((candidate) => value.includes(candidate))
            : candidates.includes(value);
          const target = elements.find((el) => matcher(norm(el.innerText || el.textContent))) || null;
          if (!target) {{
            return JSON.stringify({{
              found: false,
              texts: texts.filter(Boolean).slice(0, 80)
            }});
          }}
          target.click();
          return JSON.stringify({{
            found: true,
            text: norm(target.innerText || target.textContent)
          }});
        }})()
        """.replace("contains", "true" if contains else "false")
    )
    return json.loads(payload)


def click_daily_snapshot_export_button() -> dict:
    payload = evaluate_webview(
        """
        (() => {
          const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
          const elements = Array.from(document.querySelectorAll('button,[role="button"],[role="tab"]'));
          const target = elements.find((el) => {
            const text = norm(el.innerText || el.textContent);
            return text.startsWith('匯出每日快照（') || text.startsWith('匯出每日存檔（');
          }) || null;
          if (!target) {
            return JSON.stringify({ found: false });
          }
          target.click();
          return JSON.stringify({ found: true, text: norm(target.innerText || target.textContent) });
        })()
        """
    )
    return json.loads(payload)


def send_chaos_actions(actions: list[str], wait_s: float = 2.0) -> None:
    joined = "~".join(item.strip() for item in actions if item and item.strip())
    if not joined:
        raise RuntimeError("No chaos actions supplied")
    encoded = base64.b64encode(joined.encode("utf-8")).decode("ascii")
    start_main_activity(wait_s=wait_s, "--es", "chaosActionsB64", encoded)


def ensure_single_history_run(coord) -> None:
    start_main_activity(wait_s=2.0)
    ensure_calculator_tab(coord)
    robust_prepare_idle(coord)
    coord.start_run(1, "1900")
    coord.run_route([coord.POINTS["station"], coord.POINTS["hospital"], coord.POINTS["market"]])
    coord.complete_leg(last_leg=True)
    coord.finish_summary()
    if coord.detect_state()[0] != "idle":
        raise RuntimeError("Failed to create a history run for daily snapshot export")


def hud_action_scenario(coord, report_dir: Path) -> dict:
    start_main_activity(wait_s=2.0)
    ensure_calculator_tab(coord)
    robust_prepare_idle(coord)
    coord.start_run(2, "2300")
    press_home(1.0)
    time.sleep(2.0)
    capture_artifact("hud_critical_home", report_dir)

    send_chaos_actions(["next_leg"], wait_s=1.8)
    time.sleep(1.6)
    start_main_activity(wait_s=2.0)
    state_after_next = coord.dismiss_alert_if_needed()
    after_next = webview_text_snapshot()
    next_leg_progressed = any(marker in after_next.get("text", "") for marker in [
        "第 2 / 2",
        "第 2 / 2 單",
        "已完成 1/2",
        "已完成 1/2 單",
    ])
    if state_after_next != "running" or not next_leg_progressed:
        raise RuntimeError(f"HUD next_leg did not progress correctly: state={state_after_next}")

    press_home(1.0)
    time.sleep(1.5)
    send_chaos_actions(["complete_delivery"], wait_s=1.8)
    time.sleep(1.6)
    start_main_activity(wait_s=2.0)
    final_state = coord.dismiss_alert_if_needed()
    if final_state != "idle":
        raise RuntimeError(f"HUD complete_delivery did not return to idle, got {final_state}")

    return {
        "name": "hud-critical-actions",
        "stateAfterNext": state_after_next,
        "nextLegProgressed": next_leg_progressed,
        "stateAfter": final_state,
    }


def undo_probe_scenario(coord, report_dir: Path) -> dict:
    start_main_activity(wait_s=2.0)
    ensure_calculator_tab(coord)
    robust_prepare_idle(coord)
    coord.start_run(1, "1800")
    long_press(120, 1995, duration_ms=1000, sleep_s=1.4)
    time.sleep(1.2)
    state_after_cancel = coord.dismiss_alert_if_needed()
    snapshot = webview_text_snapshot()
    text = snapshot.get("text", "")
    undo_visible = ("Undo" in text) or ("復原" in text)
    capture_artifact("undo_probe_after_cancel", report_dir)

    result = {
        "name": "undo-probe",
        "stateAfterCancel": state_after_cancel,
        "undoVisible": undo_visible,
        "status": "blocked",
        "reason": "undo_control_not_visible_after_cancel",
    }

    if undo_visible:
        click_result = click_text_candidate(["Undo", "復原"])
        if not click_result.get("found"):
            raise RuntimeError(f"Undo marker visible but click failed: {click_result}")
        time.sleep(1.8)
        state_after_undo = coord.dismiss_alert_if_needed()
        if state_after_undo != "running":
            raise RuntimeError(f"Undo did not restore running state, got {state_after_undo}")
        result.update({
            "status": "passed",
            "reason": "undo_restored_running",
            "stateAfterUndo": state_after_undo,
        })

    force_stop_app()
    start_main_activity(wait_s=2.0)
    ensure_calculator_tab(coord)
    robust_prepare_idle(coord)
    return result


def daily_snapshot_export_scenario(coord, report_dir: Path) -> dict:
    ensure_single_history_run(coord)
    tap(HISTORY_TAB_X, BOTTOM_TAB_Y, sleep_s=1.3)
    time.sleep(1.0)

    click_result = click_text_candidate(["開啟新班", "重置班次"], contains=False)
    if not click_result.get("found"):
        raise RuntimeError(f"Could not locate new-shift button: {click_result}")
    time.sleep(0.8)
    confirm_result = click_text_candidate(["確定重置", "確定"], contains=False)
    if not confirm_result.get("found"):
        raise RuntimeError(f"Could not confirm new shift reset: {confirm_result}")
    time.sleep(1.6)
    dismissed_success_dialog = dismiss_ok_dialog(report_dir, "daily_snapshot_new_shift_ok")
    time.sleep(0.8)

    click_text_candidate(["每日快照（瀏覽 / 匯出）", "每日存檔（瀏覽 / 匯出）", "每日快照", "每日存檔"], contains=True)
    time.sleep(0.6)
    export_tab_result = click_text_candidate(["匯出"], contains=False)
    if not export_tab_result.get("found"):
        raise RuntimeError(f"Could not switch daily snapshot export tab: {export_tab_result}")
    time.sleep(0.8)

    snapshot = webview_text_snapshot()
    text = snapshot.get("text", "")
    if "每日快照" not in text and "每日存檔" not in text:
        raise RuntimeError("Daily snapshot section was not visible after shift reset")

    export_result = click_daily_snapshot_export_button()
    if not export_result.get("found"):
        raise RuntimeError("Could not trigger daily snapshot export button")

    time.sleep(3.0)
    chooser_activity = read_top_activity()
    capture_artifact("daily_snapshot_export_after_click", report_dir)
    chooser_seen = "intentresolver" in chooser_activity.lower() or "ChooserActivity" in chooser_activity
    if not chooser_seen:
        raise RuntimeError(f"Daily snapshot export did not open chooser activity: {chooser_activity}")

    press_back(1.0)
    start_main_activity(wait_s=2.0)
    ensure_calculator_tab(coord)
    robust_prepare_idle(coord)

    return {
        "name": "daily-snapshot-export-native",
        "dismissedSuccessDialog": dismissed_success_dialog,
        "chooserActivity": chooser_activity,
        "stateAfter": coord.detect_state()[0],
    }


def gps_permission_recovery_scenario(coord, report_dir: Path) -> dict:
    start_main_activity(wait_s=2.0)
    ensure_calculator_tab(coord)
    robust_prepare_idle(coord)

    adb("shell", "pm", "revoke", APPLICATION_ID, FINE_LOCATION, check=False)
    adb("shell", "pm", "revoke", APPLICATION_ID, BACKGROUND_LOCATION, check=False)
    force_stop_app(wait_s=1.2)
    start_main_activity(wait_s=2.5)
    time.sleep(1.5)
    missing_dialog_dump = capture_dump("gps_permission_missing", report_dir)
    capture_artifact("gps_permission_missing", report_dir)
    missing_dialog_text = missing_dialog_dump.read_text(encoding="utf8", errors="ignore")
    missing_dialog_seen = 'resource-id="android:id/button1"' in missing_dialog_text and f'package="{APPLICATION_ID}"' in missing_dialog_text
    if not missing_dialog_seen:
        raise RuntimeError("GPS permission recovery did not surface the expected in-app missing-permission dialog")

    dismissed_missing_dialog = dismiss_ok_dialog(report_dir, "gps_permission_missing_ok")
    adb("shell", "pm", "grant", APPLICATION_ID, FINE_LOCATION, check=False)
    adb("shell", "pm", "grant", APPLICATION_ID, BACKGROUND_LOCATION, check=False)
    force_stop_app(wait_s=1.2)
    start_main_activity(wait_s=2.5)
    time.sleep(1.5)
    restored_dump = capture_dump("gps_permission_restored", report_dir)
    capture_artifact("gps_permission_restored", report_dir)
    restored_text = restored_dump.read_text(encoding="utf8", errors="ignore")
    restored_dialog_still_present = 'resource-id="android:id/button1"' in restored_text and f'package="{APPLICATION_ID}"' in restored_text
    if restored_dialog_still_present:
        raise RuntimeError("GPS permission missing dialog still appeared after permissions were restored")

    ensure_calculator_tab(coord)
    final_state = coord.dismiss_alert_if_needed()
    if final_state not in {"idle", "running", "summary"}:
        raise RuntimeError(f"Unexpected state after GPS permission restore: {final_state}")

    return {
        "name": "gps-permission-recovery",
        "missingDialogSeen": missing_dialog_seen,
        "dismissedMissingDialog": dismissed_missing_dialog,
        "topActivityAfterRestore": read_top_activity(),
        "stateAfter": final_state,
    }


def main() -> int:
    report_dir = REPORTS_ROOT / datetime.now().strftime("%Y%m%d-%H%M%S")
    report_dir.mkdir(parents=True, exist_ok=True)
    coord = load_coord_module()

    report = {
        "startedAt": datetime.now().isoformat(),
        "topActivityBefore": read_top_activity(),
        "scenarios": [],
    }

    adb("logcat", "-c")
    capture_artifact("before", report_dir)

    try:
        report["scenarios"].append(hud_action_scenario(coord, report_dir))
        report["scenarios"].append(undo_probe_scenario(coord, report_dir))
        report["scenarios"].append(daily_snapshot_export_scenario(coord, report_dir))
        report["scenarios"].append(gps_permission_recovery_scenario(coord, report_dir))
    finally:
        try:
            adb("shell", "pm", "grant", APPLICATION_ID, FINE_LOCATION, check=False)
            adb("shell", "pm", "grant", APPLICATION_ID, BACKGROUND_LOCATION, check=False)
            force_stop_app(wait_s=1.0)
            start_main_activity(wait_s=1.5)
            ensure_calculator_tab(coord)
        except Exception:
            pass

    capture_artifact("after", report_dir)
    report["topActivityAfter"] = read_top_activity()
    log_output, fatal_hits = scan_logcat(report_dir)
    report["logcatHits"] = fatal_hits
    report["hudSignalLines"] = filter_log_lines(
        log_output,
        [
            "chaos_burst dispatched=",
            "action_dequeue",
            "source=web_hud_handler,action=next_leg",
            "source=web_hud_handler,action=complete_delivery",
        ],
    )
    report["snapshotExportSignalLines"] = filter_log_lines(
        log_output,
        [
            "type=daily_snapshots,status=ok",
            "pluginId: CsvExport, methodName: exportCsv",
            "Native daily snapshot export failed",
        ],
    )
    report["gpsSignalLines"] = filter_log_lines(
        log_output,
        [
            "native_permission_missing",
            "需要定位權限",
            "需要「背景定位」權限",
            "location_permission_denied",
            "background_permission_denied",
        ],
    )
    blocked = [scenario for scenario in report["scenarios"] if scenario.get("status") == "blocked"]
    report["blockedScenarios"] = blocked
    report["finishedAt"] = datetime.now().isoformat()
    report["passed"] = (
        len(report["logcatHits"]) == 0
        and len(report["hudSignalLines"]) > 0
        and len(report["snapshotExportSignalLines"]) > 0
        and APPLICATION_ID in report["topActivityAfter"]
        and all(
            scenario.get("stateAfter") in {"idle", "running", "summary", None}
            for scenario in report["scenarios"]
            if scenario.get("status") != "blocked"
        )
    )

    save_json(report_dir, report)
    print(json.dumps({
        "reportDir": str(report_dir),
        "passed": report["passed"],
        "scenarioNames": [scenario["name"] for scenario in report["scenarios"]],
        "blockedScenarioNames": [scenario["name"] for scenario in blocked],
        "hudSignalCount": len(report["hudSignalLines"]),
        "snapshotExportSignalCount": len(report["snapshotExportSignalLines"]),
        "gpsSignalCount": len(report["gpsSignalLines"]),
    }, ensure_ascii=True))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())