#!/usr/bin/env python
import importlib.util
import json
import time
from datetime import datetime
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
REPORTS_ROOT = ROOT / "reports" / "automation" / "android-hud-regression"


def load_critical_module():
    script_path = ROOT / "scripts" / "android-business-smoke-critical.py"
    spec = importlib.util.spec_from_file_location("critical_smoke", script_path)
    module = importlib.util.module_from_spec(spec)
    assert spec.loader is not None
    spec.loader.exec_module(module)
    return module


def start_delivery_scenario(mod, coord, report_dir: Path) -> dict:
    mod.start_main_activity(wait_s=2.0)
    mod.ensure_calculator_tab(coord)
    mod.robust_prepare_idle(coord)
    mod.press_home(1.0)
    time.sleep(1.5)
    mod.send_chaos_actions(["start_delivery:23.00|2"], wait_s=1.8)
    time.sleep(1.4)
    mod.start_main_activity(wait_s=2.2)
    final_state = mod.wait_for_state({"running", "idle", "summary", "unknown"}, coord=coord, timeout_s=6.0, interval_s=0.6)
    mod.capture_artifact("hud_start_after", report_dir)
    return {
        "name": "hud-start-delivery",
        "stateAfter": final_state,
        "status": "passed" if final_state == "running" else "blocked",
        "reason": None if final_state == "running" else f"final_state_{final_state}",
    }


def next_complete_scenario(mod, coord, report_dir: Path) -> dict:
    mod.start_main_activity(wait_s=2.0)
    mod.ensure_calculator_tab(coord)
    mod.robust_prepare_idle(coord)
    coord.start_run(2, "2300")

    mod.press_home(1.0)
    time.sleep(1.5)
    mod.send_chaos_actions(["next_leg"], wait_s=1.8)
    time.sleep(1.2)
    mod.start_main_activity(wait_s=2.0)
    state_after_next = mod.wait_for_state({"running", "summary", "idle", "unknown"}, coord=coord, timeout_s=6.0, interval_s=0.6)
    mod.capture_artifact("hud_after_next", report_dir)

    mod.press_home(1.0)
    time.sleep(1.4)
    mod.send_chaos_actions(["complete_delivery"], wait_s=1.8)
    time.sleep(1.4)
    mod.start_main_activity(wait_s=2.2)
    state_after_complete = mod.wait_for_state({"running", "summary", "idle", "unknown"}, coord=coord, timeout_s=6.0, interval_s=0.6)
    mod.capture_artifact("hud_after_complete", report_dir)

    state_after_back = state_after_complete
    if state_after_complete == "unknown":
        mod.press_back(1.0)
        state_after_back = mod.wait_for_state({"running", "summary", "idle", "unknown"}, coord=coord, timeout_s=4.0, interval_s=0.6)
        mod.capture_artifact("hud_after_complete_back", report_dir)

    passed = state_after_next == "running" and state_after_back == "idle"
    return {
        "name": "hud-next-and-complete",
        "stateAfterNext": state_after_next,
        "stateAfterComplete": state_after_complete,
        "stateAfterBack": state_after_back,
        "status": "passed" if passed else "blocked",
        "reason": None if passed else f"next={state_after_next},complete={state_after_complete},back={state_after_back}",
    }


def main() -> int:
    report_dir = REPORTS_ROOT / datetime.now().strftime("%Y%m%d-%H%M%S")
    report_dir.mkdir(parents=True, exist_ok=True)
    mod = load_critical_module()
    coord = mod.load_coord_module()

    report = {
        "startedAt": datetime.now().isoformat(),
        "topActivityBefore": mod.read_top_activity(),
        "scenarios": [],
    }

    mod.adb("logcat", "-c")

    try:
        report["scenarios"].append(start_delivery_scenario(mod, coord, report_dir))
        report["scenarios"].append(next_complete_scenario(mod, coord, report_dir))
    finally:
        try:
            mod.force_stop_app(wait_s=1.0)
            mod.start_main_activity(wait_s=1.8)
            mod.ensure_calculator_tab(coord)
        except Exception:
            pass

    report["topActivityAfter"] = mod.read_top_activity()
    log_output, fatal_hits = mod.scan_logcat(report_dir)
    report["logcatHits"] = fatal_hits
    report["hudSignalLines"] = mod.filter_log_lines(
        log_output,
        [
            "chaos_burst dispatched=",
            "action_dequeue",
            "action_drop_state_mismatch",
            "action_complete_replay_armed",
            "complete_from_hud_to_idle",
        ],
    )
    blocked = [scenario for scenario in report["scenarios"] if scenario.get("status") != "passed"]
    report["blockedScenarios"] = blocked
    report["finishedAt"] = datetime.now().isoformat()
    report["passed"] = len(fatal_hits) == 0 and len(blocked) == 0
    mod.save_json(report_dir, report)
    print(json.dumps({
        "reportDir": str(report_dir),
        "passed": report["passed"],
        "scenarioNames": [item["name"] for item in report["scenarios"]],
        "blockedScenarioNames": [item["name"] for item in blocked],
    }, ensure_ascii=False))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())