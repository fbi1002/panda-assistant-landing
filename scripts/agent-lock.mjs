import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const repoRoot = process.cwd();
const handoffDir = path.join(repoRoot, "docs", "agent-handoff");
const lockPath = path.join(handoffDir, "session-lock.json");

function parseArgs(argv) {
  const [command = "status", ...rest] = argv;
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

function ensureDir() {
  fs.mkdirSync(handoffDir, { recursive: true });
}

function readLock() {
  if (!fs.existsSync(lockPath)) return null;
  return JSON.parse(fs.readFileSync(lockPath, "utf8"));
}

function writeLock(payload) {
  ensureDir();
  fs.writeFileSync(lockPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
}

function removeLock() {
  if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
}

function acquire(owner) {
  const current = readLock();
  if (current && current.owner !== owner) {
    throw new Error(
      `Lock already held by ${current.owner} on ${current.host} since ${current.acquiredAt}. Release it before switching agents.`,
    );
  }

  const payload = {
    owner,
    host: os.hostname(),
    acquiredAt: new Date().toISOString(),
    workspace: repoRoot,
  };
  writeLock(payload);
  process.stdout.write(`${lockPath}\n`);
}

function release(owner, force = false) {
  const current = readLock();
  if (!current) {
    process.stdout.write("No active lock.\n");
    return;
  }
  if (!force && current.owner !== owner) {
    throw new Error(
      `Lock is held by ${current.owner}. Use the same owner to release it, or inspect the lock before forcing anything manually.`,
    );
  }
  removeLock();
  process.stdout.write("Lock released.\n");
}

function status() {
  const current = readLock();
  if (!current) {
    process.stdout.write("UNLOCKED\n");
    return;
  }
  process.stdout.write(`${JSON.stringify(current, null, 2)}\n`);
}

const { command, options } = parseArgs(process.argv.slice(2));
const owner = options.owner || "codex";

if (command === "acquire") {
  acquire(owner);
} else if (command === "release") {
  release(owner, options.force === "true");
} else if (command === "status") {
  status();
} else {
  throw new Error(`Unknown command: ${command}`);
}