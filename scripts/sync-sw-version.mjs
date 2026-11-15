#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const packageJsonPath = path.join(ROOT_DIR, "package.json");
const appVersionFilePath = path.join(ROOT_DIR, "src", "features", "delivery", "app-version.ts");
const serviceWorkerPath = path.join(ROOT_DIR, "public", "sw.js");

const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));
const appVersionFile = fs.readFileSync(appVersionFilePath, "utf8");
const serviceWorker = fs.readFileSync(serviceWorkerPath, "utf8");

const appVersionMatch = appVersionFile.match(/APP_VERSION\s*=\s*['"]([^'"]+)['"]/);

if (!appVersionMatch) {
  throw new Error("Could not find APP_VERSION in src/features/delivery/app-version.ts");
}

const packageAppVersion = normalizeVersion(packageJson.appVersion);
const appVersionConstant = normalizeVersion(appVersionMatch[1]);

if (!packageAppVersion || !appVersionConstant || packageAppVersion !== appVersionConstant) {
  throw new Error(
    `Version mismatch detected. package.json appVersion=${packageJson.appVersion} APP_VERSION=${appVersionMatch[1]}`
  );
}

const expectedCacheName = buildServiceWorkerCacheName(packageAppVersion);
const nextServiceWorker = serviceWorker.replace(
  /const CACHE_NAME = '([^']+)';/,
  `const CACHE_NAME = '${expectedCacheName}';`
);

if (nextServiceWorker === serviceWorker) {
  console.log(`Service worker cache already aligned: ${expectedCacheName}`);
  process.exit(0);
}

fs.writeFileSync(serviceWorkerPath, nextServiceWorker, "utf8");
console.log(`Updated service worker cache name to ${expectedCacheName}`);

function normalizeVersion(value) {
  return String(value ?? "")
    .trim()
    .replace(/^[Vv]/, "");
}

function buildServiceWorkerCacheName(version) {
  return `delivery-assistant-cache-v${String(version).replace(/[^0-9A-Za-z]+/g, "")}`;
}