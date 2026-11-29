import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const repoRoot = process.cwd();
const handoffDir = path.join(repoRoot, "docs", "agent-handoff");
const latestJsonPath = path.join(handoffDir, "latest.json");
const latestMdPath = path.join(handoffDir, "latest.md");

function parseArgs(argv) {
  const [command = "show", ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 1) {
    const part = rest[i];
    if (!part.startsWith("--")) continue;
    const key = part.slice(2);
    const next = rest[i + 1];
    if (!next || next.startsWith("--")) {
      options[key] = "true";
      continue;
    }
    options[key] = next;
    i += 1;
  }
  return { command, options };
}

function run(command, args) {
  return execFileSync(command, args, {
    cwd: repoRoot,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function safeRun(command, args) {
  try {
    return run(command, args);
  } catch (error) {
    return "";
  }
}

function ensureDir(dirPath) {
  fs.mkdirSync(dirPath, { recursive: true });
}

function findLatestSummary(relativeDir) {
  const baseDir = path.join(repoRoot, relativeDir);
  if (!fs.existsSync(baseDir)) return null;
  const dirs = fs
    .readdirSync(baseDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();

  for (const dir of dirs) {
    const summaryPath = path.join(baseDir, dir, "summary.json");
    if (!fs.existsSync(summaryPath)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(summaryPath, "utf8"));
      return {
        reportDir: path.join(relativeDir, dir).replaceAll("\\", "/"),
        summaryPath: path
          .join(relativeDir, dir, "summary.json")
          .replaceAll("\\", "/"),
        passed: parsed.passed ?? null,
        blockedReason: parsed.blockedReason ?? null,
        title: parsed.title ?? null,
      };
    } catch {
      return {
        reportDir: path.join(relativeDir, dir).replaceAll("\\", "/"),
        summaryPath: path
          .join(relativeDir, dir, "summary.json")
          .replaceAll("\\", "/"),
        passed: null,
        blockedReason: "unreadable_summary",
        title: null,
      };
    }
  }

  return null;
}

function collectGitStatus() {
  const raw = safeRun("git", ["status", "--short"]);
  const lines = raw ? raw.split(/\r?\n/).filter(Boolean) : [];
  const counts = {
    modified: 0,
    added: 0,
    deleted: 0,
    renamed: 0,
    copied: 0,
    untracked: 0,
    other: 0,
  };

  for (const line of lines) {
    const code = line.slice(0, 2);
    if (code === "??") {
      counts.untracked += 1;
      continue;
    }
    if (code.includes("M")) counts.modified += 1;
    if (code.includes("A")) counts.added += 1;
    if (code.includes("D")) counts.deleted += 1;
    if (code.includes("R")) counts.renamed += 1;
    if (code.includes("C")) counts.copied += 1;
    if (!/[MADRC?]/.test(code)) counts.other += 1;
  }

  return { counts, lines };
}

function buildSnapshot(options) {
  const branch = safeRun("git", ["branch", "--show-current"]) || "(detached)";
  const { counts, lines } = collectGitStatus();
  const packageJsonPath = path.join(repoRoot, "package.json");
  const packageJson = JSON.parse(fs.readFileSync(packageJsonPath, "utf8"));

  return {
    generatedAt: new Date().toISOString(),
    owner: options.owner || "codex",
    workspace: repoRoot,
    branch,
    version: packageJson.version,
    appVersion: packageJson.appVersion,
    summary:
      options.summary ||
      "Resume from current repository state. Read latest validation reports before making further changes.",
    nextAction:
      options.next ||
      "Read this handoff, inspect repo status, then continue the highest-value low-risk task.",
    guardrails: [
      "Read AGENT_HANDOFF.md and 功能規格-20261129.md before changing anything.",
      "Treat this handoff file as the shared state between agent sessions.",
      "Do not run HUD smoke and release smoke in parallel.",
      "If web or TypeScript changed, rebuild then validate with: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\\run-android-smoke-serial.ps1",
      "Do not revert unrelated user changes in a dirty worktree.",
    ],
    gitStatus: {
      counts,
      lines: lines.slice(0, 80),
      truncated: lines.length > 80,
    },
    latestReports: {
      hudSmoke: findLatestSummary(path.join("reports", "automation", "android-hud-regression")),
      releaseSmoke: findLatestSummary(
        path.join("reports", "automation", "android-release-smoke"),
      ),
    },
  };
}

function toMarkdown(snapshot) {
  const gitCounts = snapshot.gitStatus.counts;
  const gitLines = snapshot.gitStatus.lines.map((line) => `- \`${line}\``).join("\n");
  const reportSection = Object.entries(snapshot.latestReports)
    .map(([label, report]) => {
      if (!report) return `- ${label}: none`;
      const status =
        report.passed === true
          ? "passed"
          : report.passed === false
            ? "failed"
            : report.blockedReason
              ? `blocked (${report.blockedReason})`
              : "unknown";
      return `- ${label}: ${status} | \`${report.summaryPath}\``;
    })
    .join("\n");

  return `# Agent Handoff Snapshot

Generated at: ${snapshot.generatedAt}
Owner: ${snapshot.owner}
Workspace: \`${snapshot.workspace}\`
Branch: \`${snapshot.branch}\`
Version: \`${snapshot.version}\`
App version: \`${snapshot.appVersion}\`

## Summary
${snapshot.summary}

## Next Action
${snapshot.nextAction}

## Guardrails
${snapshot.guardrails.map((line) => `- ${line}`).join("\n")}

## Latest Reports
${reportSection}

## Git Status Counts
- modified: ${gitCounts.modified}
- added: ${gitCounts.added}
- deleted: ${gitCounts.deleted}
- renamed: ${gitCounts.renamed}
- copied: ${gitCounts.copied}
- untracked: ${gitCounts.untracked}
- other: ${gitCounts.other}

## Git Status Sample
${gitLines || "- clean"}
${snapshot.gitStatus.truncated ? "\n- `...truncated...`" : ""}
`;
}

function writeSnapshot(snapshot) {
  ensureDir(handoffDir);
  fs.writeFileSync(latestJsonPath, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  fs.writeFileSync(latestMdPath, `${toMarkdown(snapshot)}\n`, "utf8");
}

function showLatest() {
  if (!fs.existsSync(latestMdPath)) {
    throw new Error("No handoff snapshot found. Run `npm run handoff:snapshot` first.");
  }
  process.stdout.write(fs.readFileSync(latestMdPath, "utf8"));
}

const { command, options } = parseArgs(process.argv.slice(2));

if (command === "snapshot") {
  const snapshot = buildSnapshot(options);
  writeSnapshot(snapshot);
  process.stdout.write(`${latestMdPath}\n`);
} else if (command === "show") {
  showLatest();
} else {
  throw new Error(`Unknown command: ${command}`);
}