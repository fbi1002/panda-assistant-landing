#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, "..");

const roots = ["src/app", "src/features", "src/lib", "README.md"];
const fileExtensions = new Set([".ts", ".tsx", ".js", ".jsx", ".json", ".md"]);
const ignoredDirNames = new Set(["node_modules", ".next", "android", "releases", "reports", "tmp", "logs"]);
const suspiciousPattern =
  /�|蝺|敺|頝|||閮|||鞈|隞|豢|抰|撘|雿|朞|璅|拙|瑼||晞|钀|橁|蝬|暺|舐|菈|餈|閬|隤|顪|銝|憒|鈭|壅|銋|瘜|恬|褔|墧|踴|擃|洵|漮|噙|昒|椼|镼|梬|峕|剚|坓|紞|嚗|艅|麾|噼|禬|韐|沍|蓹|歒|险|殠|飺|沄|矹|箇|糓|鮜|挐|锺/u;

const findings = [];

for (const root of roots) {
  walk(path.join(ROOT_DIR, root));
}

if (findings.length > 0) {
  console.error("Potential encoding issues found:");
  for (const finding of findings) {
    console.error(`${finding.file}:${finding.line}: ${finding.content}`);
  }
  process.exit(1);
}

console.log("Encoding check passed.");

function walk(targetPath) {
  if (!fs.existsSync(targetPath)) return;

  const stat = fs.statSync(targetPath);
  if (stat.isDirectory()) {
    const dirName = path.basename(targetPath);
    if (ignoredDirNames.has(dirName)) return;
    for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
      walk(path.join(targetPath, entry.name));
    }
    return;
  }

  if (!fileExtensions.has(path.extname(targetPath))) return;

  const raw = fs.readFileSync(targetPath, "utf8");
  const lines = raw.split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!suspiciousPattern.test(line)) return;
    findings.push({
      file: path.relative(ROOT_DIR, targetPath),
      line: index + 1,
      content: line.trim(),
    });
  });
}