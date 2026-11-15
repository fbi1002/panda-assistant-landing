#!/usr/bin/env python
import importlib.util
import json
import shutil
import subprocess
import sys
import tempfile
import time
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
REPORTS_ROOT = ROOT / "reports" / "automation" / "android-business-smoke-mid"
ADB = r"C:\Android\Sdk\platform-tools\adb.exe"
APPLICATION_ID = "com.deliveryassistant.app"
MAIN_ACTIVITY = f"{APPLICATION_ID}/.MainActivity"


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


def long_press(x: int, y: int, duration_ms: int = 1000, sleep_s: float = 0.9) -> None:
    adb("shell", "input", "swipe", str(x), str(y), str(x), str(y), str(duration_ms))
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
    return [line for line in output.splitlines() if any(pattern in line for pattern in patterns)]


def queue_round_trip(coord, report_dir: Path) -> dict:
    ensure_calculator_tab(coord)
    coord.ensure_idle()
    tap(325, 2265, sleep_s=1.2)
    state_on_queue = coord.detect_state()[0]
    capture_artifact("queue_tab", report_dir)
    tap(110, 2265, sleep_s=1.2)
    state_back = coord.dismiss_alert_if_needed()
    if state_back != "idle":
        raise RuntimeError(f"Queue round trip did not return idle, got {state_back}")
    return {
        "name": "queue-round-trip",
        "stateOnQueue": state_on_queue,
        "stateAfter": state_back,
    }


def cancel_double(coord) -> dict:
    ensure_calculator_tab(coord)
    coord.ensure_idle()
    coord.start_run(2, "2400")
    long_press(120, 1995, duration_ms=1000, sleep_s=1.0)
    state = coord.dismiss_alert_if_needed()
    if state != "idle":
        raise RuntimeError(f"Cancel double did not return idle, got {state}")
    return {
        "name": "double-cancel",
        "stateAfter": state,
    }


def resume_unfinished_delivery(coord) -> dict:
    ensure_calculator_tab(coord)
    coord.ensure_idle()
    coord.start_run(2, "2600")
    time.sleep(2.0)
    adb("shell", "am", "force-stop", APPLICATION_ID)
    time.sleep(1.2)
    start_main_activity(wait_s=3.0)
    state_before_dismiss = coord.detect_state()[0]
    state_after_resume = coord.dismiss_alert_if_needed()
    if state_after_resume != "running":
        raise RuntimeError(
            f"Resume unfinished delivery did not restore running state: before={state_before_dismiss} after={state_after_resume}"
        )

    legs = [
        [coord.POINTS["station"], coord.POINTS["south"], coord.POINTS["market"]],
        [coord.POINTS["market"], coord.POINTS["park"], coord.POINTS["port"]],
    ]
    for index, route in enumerate(legs, start=1):
        coord.run_route(route)
        coord.complete_leg(last_leg=(index == len(legs)))
    coord.finish_summary()
    state_after = coord.detect_state()[0]
    if state_after != "idle":
        raise RuntimeError(f"Resume unfinished delivery did not finish to idle, got {state_after}")
    return {
        "name": "resume-unfinished-delivery",
        "resumeAlertSeen": state_before_dismiss == "alert",
        "stateAfterResume": state_after_resume,
        "stateAfter": state_after,
    }


def background_resume_run(coord) -> dict:
    ensure_calculator_tab(coord)
    coord.ensure_idle()
    coord.start_run(1, "1800")
    press_home(1.0)
    start_main_activity(wait_s=2.5)
    state_after_resume = coord.dismiss_alert_if_needed()
    if state_after_resume != "running":
        raise RuntimeError(f"Background resume did not return to running, got {state_after_resume}")
    route = [coord.POINTS["airport"], coord.POINTS["meilun"], coord.POINTS["station"]]
    coord.run_route(route)
    coord.complete_leg(last_leg=True)
    coord.finish_summary()
    state_after = coord.detect_state()[0]
    if state_after != "idle":
        raise RuntimeError(f"Background resume run did not finish to idle, got {state_after}")
    return {
        "name": "background-resume-run",
        "stateAfterResume": state_after_resume,
        "stateAfter": state_after,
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

    report["scenarios"].append(queue_round_trip(coord, report_dir))
    report["scenarios"].append(cancel_double(coord))
    report["scenarios"].append(resume_unfinished_delivery(coord))
    report["scenarios"].append(background_resume_run(coord))

    capture_artifact("after", report_dir)
    report["topActivityAfter"] = read_top_activity()
    report["logcatHits"] = scan_logcat(report_dir)
    report["finishedAt"] = datetime.now().isoformat()
    report["passed"] = len(report["logcatHits"]) == 0 and APPLICATION_ID in report["topActivityAfter"]

    save_json(report_dir, report)
    print(json.dumps({"reportDir": str(report_dir), "passed": report["passed"], "scenarios": report["scenarios"]}, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    sys.exit(main())