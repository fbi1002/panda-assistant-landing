import { readFileSync } from 'node:fs';

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
const config = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const source = read('src/features/delivery/app-version.ts');
const android = read('android/app/build.gradle');
const appVersion = config.appVersion;
const versionCode = String(config.androidVersionCode);
const label = source.match(/APP_DISPLAY_NAME\s*=\s*'([^']+)'/)?.[1];
const manifest = JSON.parse(read('public/manifest.json'));
const fields = [
  ['package.json version', config.version, appVersion],
  ['package-lock.json version', lock.version, appVersion],
  ['package-lock.json root version', lock.packages?.['']?.version, appVersion],
  ['VERSION', read('VERSION').trim(), `V${appVersion}`],
  ['TypeScript app version', source.match(/APP_VERSION\s*=\s*'V([^']+)'/)?.[1], appVersion],
  ['Android versionName', android.match(/versionName\s+"([^"]+)"/)?.[1], appVersion],
  ['TypeScript Android code', source.match(/ANDROID_VERSION_CODE\s*=\s*(\d+)/)?.[1], versionCode],
  ['Gradle versionCode', android.match(/versionCode\s+(\d+)/)?.[1], versionCode],
  ['Android label', read('android/app/src/main/res/values/strings.xml').match(/<string name="app_name">([^<]+)<\/string>/)?.[1], label],
  ['Manifest name', manifest.name, `${label} V${appVersion}`],
  ['Manifest short name', manifest.short_name, label],
  ['Service worker cache', read('public/sw.js').match(/const CACHE_NAME\s*=\s*'([^']+)'/)?.[1],
    `delivery-assistant-cache-v${String(appVersion).replaceAll('.', '')}`],
  // 發佈腳本不可以自己寫死版本（曾發生檔名 V1.2.1.12、App 實際 V1.2.1.11）。
  ['publish-apk 版本來源', /const VERSION = `V\$\{.*appVersion.*\}`;/.test(read('tools/publish-apk.mjs')) ? 'dynamic' : 'hardcoded', 'dynamic'],
];

const mismatches = fields.filter(([, actual, expected]) => !expected || actual !== expected);
for (const [name, actual, expected] of mismatches) {
  console.error(`${name}: found ${actual ?? '(missing)'}, expected ${expected ?? '(missing)'}`);
}
if (mismatches.length) process.exitCode = 1;
else console.log(`Version aligned: V${appVersion} (${versionCode})`);
