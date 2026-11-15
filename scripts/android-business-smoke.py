#!/usr/bin/env python
import importlib.util
import json
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
REPORTS_ROOT = ROOT / "reports" / "automation" / "android-business-smoke"
ADB = r"C:\Android\Sdk\platform-tools\adb.exe"
APPLICATION_ID = "com.deliveryassistant.app"


def load_coord_module():
    coord_path = ROOT / "reports" / "stress" / "hualien_coord_batch.py"
    spec = importlib.util.spec_from_file_location("coord_batch", coord_path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def adb(*args: str, check: bool = True) -> str:
    result = subprocess.run([ADB, *args], check=check, capture_output=True, text=True)
    return result.stdout


def tap(x: int, y: int, sleep_s: float = 0.8) -> None:
    adb("shell", "input", "tap", str(x), str(y))
    time.sleep(sleep_s)


def press_back(sleep_s: float = 0.8) -> None:
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    time.sleep(sleep_s)


def ensure_calculator_tab(coord) -> str:
    for _ in range(4):
        tap(110, 2265, sleep_s=0.9)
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
    adb("shell", "screencap", "-p", remote)
    subprocess.run([ADB, "pull", remote, str(local)], check=True, capture_output=True, text=True)


def save_json(report_dir: Path, payload: dict) -> None:
    report_dir.mkdir(parents=True, exist_ok=True)
    (report_dir / "summary.json").write_text(f"{json.dumps(payload, ensure_ascii=False, indent=2)}\n", encoding="utf8")


def scan_logcat(report_dir: Path) -> list[str]:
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
    return hits


def main() -> int:
    report_dir = REPORTS_ROOT / datetime.now().strftime("%Y%m%d-%H%M%S")
    coord = load_coord_module()

    report = {
        "startedAt": datetime.now().isoformat(),
        "scenarios": [],
        "topActivityBefore": read_top_activity(),
    }

    adb("logcat", "-c")
    capture_artifact("before", report_dir)

    ensure_calculator_tab(coord)
    coord.ensure_idle()

    single_route = [coord.POINTS["station"], coord.POINTS["hospital"], coord.POINTS["market"]]
    coord.start_run(1, "1200")
    coord.run_route(single_route)
    coord.complete_leg(last_leg=True)
    coord.finish_summary()
    report["scenarios"].append({
        "name": "single-order",
        "completedOrders": 1,
        "stateAfter": coord.detect_state()[0],
    })

    double_routes = [
        [coord.POINTS["station"], coord.POINTS["south"], coord.POINTS["market"]],
        [coord.POINTS["market"], coord.POINTS["park"], coord.POINTS["port"]],
    ]
    coord.start_run(2, "2200")
    coord.run_route(double_routes[0], background_resume=True)
    coord.complete_leg(last_leg=False)
    report["scenarios"].append({
        "name": "double-order-first-leg",
        "completedOrders": 1,
        "stateAfter": coord.detect_state()[0],
    })
    coord.run_route(double_routes[1])
    coord.complete_leg(last_leg=True)
    coord.finish_summary()
    report["scenarios"].append({
        "name": "double-order-final-leg",
        "completedOrders": 1,
        "stateAfter": coord.detect_state()[0],
    })

    capture_artifact("after", report_dir)
    report["topActivityAfter"] = read_top_activity()
    report["logcatHits"] = scan_logcat(report_dir)
    report["finishedAt"] = datetime.now().isoformat()
    report["passed"] = (
        len(report["logcatHits"]) == 0
        and all(scenario["stateAfter"] in {"idle", "running"} for scenario in report["scenarios"])
        and APPLICATION_ID in report["topActivityAfter"]
    )

    save_json(report_dir, report)
    print(json.dumps({"reportDir": str(report_dir), "passed": report["passed"], "scenarios": report["scenarios"]}, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())