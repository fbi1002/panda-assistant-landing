#!/usr/bin/env python
import importlib.util
import json
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.request
from datetime import datetime
from pathlib import Path

import websocket


ROOT = Path(__file__).resolve().parent.parent
REPORTS_ROOT = ROOT / "reports" / "automation" / "android-business-smoke-advanced"
ADB = r"C:\Android\Sdk\platform-tools\adb.exe"
APPLICATION_ID = "com.deliveryassistant.app"
MAIN_ACTIVITY = f"{APPLICATION_ID}/.MainActivity"
HISTORY_TAB_X = 756
BOTTOM_TAB_Y = 2265
DEVTOOLS_PORT = 9336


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


def press_back(sleep_s: float = 0.8) -> None:
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(sleep_s)


def press_home(sleep_s: float = 0.8) -> None:
    adb("shell", "input", "keyevent", "KEYCODE_HOME")
    time.sleep(sleep_s)


def start_main_activity(wait_s: float = 2.5) -> None:
    adb("shell", "am", "start", "-W", "-n", MAIN_ACTIVITY)
    time.sleep(wait_s)


def ensure_calculator_tab(coord) -> str:
    for _ in range(4):
        tap(110, BOTTOM_TAB_Y, sleep_s=0.9)
        state = coord.dismiss_alert_if_needed()
        if state in {"idle", "summary", "running"}:
            return state
        press_back(0.8)
    raise RuntimeError(f"Could not reach calculator tab from current app state: {coord.detect_state()[0]}")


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


def capture_dump(name: str, report_dir: Path) -> None:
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


def filter_log_lines(output: str, patterns: list[str], limit: int = 60) -> list[str]:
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


def history_text_snapshot() -> dict:
    payload = evaluate_webview(
        """
        JSON.stringify({
          title: document.title,
          text: document.body.innerText.slice(0, 8000)
        })
        """
    )
    return json.loads(payload)


def click_history_export_button() -> dict:
    payload = evaluate_webview(
        """
        (() => {
          const norm = (s) => (s || '').replace(/\\s+/g, ' ').trim();
          const buttons = Array.from(document.querySelectorAll('button'));
          const matches = buttons.filter((el) => norm(el.innerText || el.textContent) === '匯出 CSV');
          const button = matches[0] || null;
          if (!button) {
            return JSON.stringify({
              found: false,
              buttons: buttons
                .map((el) => norm(el.innerText || el.textContent))
                .filter((text) => text.includes('匯出') || text.includes('CSV'))
                .slice(0, 8)
            });
          }
          button.click();
          return JSON.stringify({
            found: true,
            text: norm(button.innerText || button.textContent)
          });
        })()
        """
    )
    return json.loads(payload)


def hud_and_gps_scenario(coord, report_dir: Path) -> dict:
    ensure_calculator_tab(coord)
    coord.ensure_idle()
    coord.start_run(1, "1700")
    press_home(1.0)
    time.sleep(3.0)
    capture_artifact("hud_home", report_dir)
    capture_dump("hud_home", report_dir)
    top_activity_on_home = read_top_activity()

    start_main_activity(wait_s=2.5)
    state_after_resume = coord.dismiss_alert_if_needed()
    if state_after_resume != "running":
        raise RuntimeError(f"HUD/GPS scenario did not resume to running, got {state_after_resume}")

    route = [coord.POINTS["airport"], coord.POINTS["meilun"], coord.POINTS["station"]]
    coord.run_route(route, gps_jump=True, background_resume=True)
    running_state_before_complete = coord.dismiss_alert_if_needed()
    if running_state_before_complete != "running":
        raise RuntimeError(f"HUD/GPS scenario left running state before completion, got {running_state_before_complete}")

    coord.complete_leg(last_leg=True)
    coord.finish_summary()
    state_after = coord.detect_state()[0]
    if state_after != "idle":
        raise RuntimeError(f"HUD/GPS scenario did not finish to idle, got {state_after}")

    return {
        "name": "hud-gps-background-run",
        "topActivityOnHome": top_activity_on_home,
        "stateAfterResume": state_after_resume,
        "stateBeforeComplete": running_state_before_complete,
        "stateAfter": state_after,
    }


def history_export_scenario(coord, report_dir: Path) -> dict:
    ensure_calculator_tab(coord)
    coord.ensure_idle()
    tap(HISTORY_TAB_X, BOTTOM_TAB_Y, sleep_s=1.4)
    time.sleep(1.2)
    capture_artifact("history_before_export", report_dir)

    snapshot = history_text_snapshot()
    text = snapshot.get("text", "")
    required_markers = ["每日存檔", "匯出 CSV", "歷史紀錄與操作"]
    missing = [marker for marker in required_markers if marker not in text]
    if missing:
        raise RuntimeError(f"History page missing required markers: {missing}")

    click_result = click_history_export_button()
    if not click_result.get("found"):
        raise RuntimeError(f"Could not locate 匯出 CSV button: {click_result}")

    time.sleep(3.0)
    chooser_activity = read_top_activity()
    capture_artifact("history_export_after_click", report_dir)
    chooser_seen = "intentresolver" in chooser_activity.lower() or "ChooserActivity" in chooser_activity
    if not chooser_seen:
        raise RuntimeError(f"History export did not open chooser activity: {chooser_activity}")

    press_back(1.0)
    start_main_activity(wait_s=2.0)
    tap(110, BOTTOM_TAB_Y, sleep_s=1.0)
    final_state = coord.dismiss_alert_if_needed()
    if final_state != "idle":
        raise RuntimeError(f"History export did not return to idle calculator state, got {final_state}")

    return {
        "name": "history-export-native",
        "title": snapshot.get("title", ""),
        "markersVerified": required_markers,
        "chooserActivity": chooser_activity,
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
        report["scenarios"].append(hud_and_gps_scenario(coord, report_dir))
        report["scenarios"].append(history_export_scenario(coord, report_dir))
    finally:
        try:
            start_main_activity(wait_s=1.5)
            ensure_calculator_tab(coord)
            coord.dismiss_alert_if_needed()
        except Exception:
            pass

    capture_artifact("after", report_dir)
    report["topActivityAfter"] = read_top_activity()
    log_output, fatal_hits = scan_logcat(report_dir)
    report["logcatHits"] = fatal_hits
    report["hudSignalLines"] = filter_log_lines(
        log_output,
        [
            "pluginId: HudOverlay, methodName: showHud",
            "pluginId: HudOverlay, methodName: updateHud",
            "HudOverlayService",
        ],
    )
    report["exportSignalLines"] = filter_log_lines(
        log_output,
        [
            "pluginId: CsvExport, methodName: exportCsv",
            "Native CSV export failed",
            "Native daily snapshot export failed",
        ],
    )
    report["finishedAt"] = datetime.now().isoformat()
    report["passed"] = (
        len(report["logcatHits"]) == 0
        and len(report["hudSignalLines"]) > 0
        and len(report["exportSignalLines"]) > 0
        and APPLICATION_ID in report["topActivityAfter"]
        and all(scenario.get("stateAfter") == "idle" for scenario in report["scenarios"])
    )

    save_json(report_dir, report)
    print(json.dumps({
        "reportDir": str(report_dir),
        "passed": report["passed"],
        "scenarioNames": [scenario["name"] for scenario in report["scenarios"]],
        "hudSignalCount": len(report["hudSignalLines"]),
        "exportSignalCount": len(report["exportSignalLines"]),
    }))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())