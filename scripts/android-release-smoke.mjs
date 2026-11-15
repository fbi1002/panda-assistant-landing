#!/usr/bin/env node

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");
const REPORTS_ROOT = path.join(ROOT_DIR, "reports", "automation", "android-release-smoke");
const APK_PATH = path.join(ROOT_DIR, "android", "app", "build", "outputs", "apk", "debug", "app-debug.apk");
const APK_METADATA_PATH = path.join(
  ROOT_DIR,
  "android",
  "app",
  "build",
  "outputs",
  "apk",
  "debug",
  "output-metadata.json"
);
const PACKAGE_JSON_PATH = path.join(ROOT_DIR, "package.json");
const APP_VERSION_PATH = path.join(ROOT_DIR, "src", "features", "delivery", "app-version.ts");
const APPLICATION_ID = "com.deliveryassistant.app";
const MAIN_ACTIVITY = `${APPLICATION_ID}/.MainActivity`;

main().catch((error) => {
  console.error(error instanceof Error ? error.stack ?? error.message : String(error));
  process.exit(1);
});

async function main() {
  const runId = buildRunId();
  const reportDir = path.join(REPORTS_ROOT, runId);
  fs.mkdirSync(reportDir, { recursive: true });

  const packageJson = JSON.parse(fs.readFileSync(PACKAGE_JSON_PATH, "utf8"));
  const appVersionMatch = fs
    .readFileSync(APP_VERSION_PATH, "utf8")
    .match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);

  if (!appVersionMatch) {
    throw new Error("Could not find APP_VERSION in src/features/delivery/app-version.ts");
  }

  const expectedVersion = normalizeVersion(appVersionMatch[1]);
  const deviceId = chooseDevice();
  const apkMetadata = JSON.parse(fs.readFileSync(APK_METADATA_PATH, "utf8"));
  const apkVersion = normalizeVersion(apkMetadata.elements?.[0]?.versionName);
  const apkVersionCode = apkMetadata.elements?.[0]?.versionCode;

  const report = {
    runId,
    startedAt: new Date().toISOString(),
    deviceId,
    applicationId: APPLICATION_ID,
    expectedVersion,
    packageAppVersion: normalizeVersion(packageJson.appVersion),
    apkVersion,
    apkVersionCode,
    steps: [],
  };

  pushStep(report, "verify-apk-metadata", {
    passed:
      expectedVersion === normalizeVersion(packageJson.appVersion) &&
      expectedVersion === apkVersion,
    details: {
      expectedVersion,
      packageAppVersion: packageJson.appVersion,
      apkVersion,
      apkVersionCode,
    },
  });

  if (!fs.existsSync(APK_PATH)) {
    throw new Error(`APK not found at ${APK_PATH}`);
  }

  runAdb(report, deviceId, ["uninstall", APPLICATION_ID], { allowFailure: true });
  runAdb(report, deviceId, ["install", APK_PATH]);
  runAdb(report, deviceId, ["shell", "appops", "set", APPLICATION_ID, "SYSTEM_ALERT_WINDOW", "allow"]);
  runAdb(report, deviceId, ["shell", "am", "start", "-W", "-n", MAIN_ACTIVITY]);

  sleep(4000);

  let topActivity = readTopActivity(deviceId);
  pushStep(report, "top-activity-after-launch", {
    passed: topActivity.includes(MAIN_ACTIVITY),
    details: { topActivity },
  });

  if (!topActivity.includes(MAIN_ACTIVITY)) {
    runAdb(report, deviceId, ["shell", "input", "keyevent", "KEYCODE_BACK"], { allowFailure: true });
    sleep(1000);
    runAdb(report, deviceId, ["shell", "am", "start", "-W", "-n", MAIN_ACTIVITY]);
    sleep(3000);
    topActivity = readTopActivity(deviceId);
    pushStep(report, "top-activity-after-relaunch", {
      passed: topActivity.includes(MAIN_ACTIVITY),
      details: { topActivity },
    });
  }

  captureArtifacts(deviceId, reportDir);

  const devtoolsSocket = waitForDevtoolsSocket(deviceId, 10000);
  pushStep(report, "webview-devtools-socket", {
    passed: Boolean(devtoolsSocket),
    details: { devtoolsSocket },
  });

  if (!devtoolsSocket) {
    throw new Error("Could not find Android WebView DevTools socket");
  }

  const localPort = 9333;
  runAdb(report, deviceId, ["forward", `tcp:${localPort}`, `localabstract:${devtoolsSocket}`], { allowFailure: true });
  const targets = await fetchJson(`http://127.0.0.1:${localPort}/json/list`);
  const pageTarget = Array.isArray(targets) ? targets.find((item) => item?.type === "page") : null;

  const title = pageTarget?.title ?? "";
  const url = pageTarget?.url ?? "";
  pushStep(report, "webview-title", {
    passed: title.includes(expectedVersion),
    details: {
      title,
      url,
      expectedVersion,
    },
  });

  const installedVersionRaw = runAdb(report, deviceId, ["shell", "dumpsys", "package", APPLICATION_ID]);
  const versionNameMatch = installedVersionRaw.match(/versionName=([^\s]+)/);
  const versionCodeMatch = installedVersionRaw.match(/versionCode=(\d+)/);
  pushStep(report, "installed-package-version", {
    passed: normalizeVersion(versionNameMatch?.[1]) === expectedVersion,
    details: {
      versionName: versionNameMatch?.[1] ?? null,
      versionCode: versionCodeMatch?.[1] ?? null,
    },
  });

  report.finishedAt = new Date().toISOString();
  report.passed = report.steps.every((step) => step.passed);

  const summaryPath = path.join(reportDir, "summary.json");
  fs.writeFileSync(summaryPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ reportDir, passed: report.passed, title, topActivity }, null, 2));

  if (!report.passed) {
    process.exit(1);
  }
}

function chooseDevice() {
  const output = execFileSync("adb", ["devices"], { encoding: "utf8" });
  const devices = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith("List of devices"))
    .map((line) => line.split(/\s+/))
    .filter((parts) => parts[1] === "device")
    .map((parts) => parts[0]);

  if (devices.length === 0) {
    throw new Error("No adb device detected");
  }

  return devices.find((id) => id.startsWith("emulator-")) ?? devices[0];
}

function runAdb(report, deviceId, args, options = {}) {
  const result = spawnSync("adb", ["-s", deviceId, ...args], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });

  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const code = result.status ?? 1;

  if (code !== 0 && !options.allowFailure) {
    throw new Error(`adb ${args.join(" ")} failed (${code})\n${stdout}\n${stderr}`.trim());
  }

  if (code !== 0) {
    pushStep(report, `adb:${args[0]}`, {
      passed: false,
      details: { args, code, stdout, stderr, allowFailure: true },
    });
  }

  return stdout;
}

function readTopActivity(deviceId) {
  const output = spawnSync("adb", ["-s", deviceId, "shell", "dumpsys", "activity", "activities"], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  }).stdout;

  const topLine = output
    .split(/\r?\n/)
    .find((line) => line.includes("topResumedActivity=") || line.includes("ResumedActivity:"));

  return topLine?.trim() ?? "";
}

function captureArtifacts(deviceId, reportDir) {
  const remoteScreen = "/sdcard/android_release_smoke.png";
  const remoteDump = "/sdcard/android_release_smoke.xml";
  const localScreen = path.join(reportDir, "screen.png");
  const localDump = path.join(reportDir, "window_dump.xml");

  spawnSync("adb", ["-s", deviceId, "shell", "screencap", "-p", remoteScreen], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });
  spawnSync("adb", ["-s", deviceId, "pull", remoteScreen, localScreen], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });
  spawnSync("adb", ["-s", deviceId, "shell", "uiautomator", "dump", remoteDump], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });
  spawnSync("adb", ["-s", deviceId, "pull", remoteDump, localDump], {
    cwd: ROOT_DIR,
    encoding: "utf8",
  });
}

function waitForDevtoolsSocket(deviceId, timeoutMs) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    const output = spawnSync("adb", ["-s", deviceId, "shell", "cat", "/proc/net/unix"], {
      cwd: ROOT_DIR,
      encoding: "utf8",
    }).stdout;

    const line = output
      .split(/\r?\n/)
      .find((entry) => entry.includes("@webview_devtools_remote_"));

    if (line) {
      const match = line.match(/@([^\s]+)/);
      if (match) {
        return match[1];
      }
    }

    sleep(500);
  }

  return null;
}

async function fetchJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Request failed: ${url} (${response.status})`);
  }
  return response.json();
}

function pushStep(report, name, { passed, details }) {
  report.steps.push({
    name,
    passed,
    details,
  });
}

function normalizeVersion(value) {
  return String(value ?? "")
    .trim()
    .replace(/^[Vv]/, "");
}

function buildRunId() {
  const now = new Date();
  const date = [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
  ].join("");
  const time = [pad(now.getHours()), pad(now.getMinutes()), pad(now.getSeconds())].join("");
  return `${date}-${time}-${os.hostname().toLowerCase()}`;
}

function pad(value) {
  return String(value).padStart(2, "0");
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}