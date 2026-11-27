import { execFileSync } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const both = () => ({ web: true, desktop: true });
const commit = /^[0-9a-f]{40}$/;
const separate =
  /^(?:apps\/(?:docs|www)\/|docker\/|docs\/|screenshots\/|servers\/)/;
const standalone = new Set([
  ".dockerignore",
  ".gitmodules",
  "AGENTS.md",
  "CHANGELOG.md",
  "CONTRIBUTING.md",
  "Dockerfile",
  "docker-compose.yaml",
  "README.md",
  "README_CN.md",
  ".github/workflows/docs.yml",
  ".github/workflows/www-production.yml",
  ".github/workflows/servers.yml",
]);
const native =
  /^(?:apps\/desktop\/|crates\/|\.cargo\/|\.github\/actions\/private-sdk\/|\.github\/workflows\/desktop-(?:dev|production)\.yml$)/;

export function previewTargets(paths) {
  const targets = { web: false, desktop: false };
  for (const path of paths) {
    if (separate.test(path) || standalone.has(path))
      continue;
    if (
      native.test(path) ||
      /^(?:Cargo\.(?:lock|toml)|rust-toolchain\.toml)$/.test(
        path,
      )
    ) {
      targets.desktop = true;
    } else if (
      /^\.github\/workflows\/web-(?:dev(?:-build)?|production)\.yml$/.test(
        path,
      )
    ) {
      targets.web = true;
    } else {
      // Windows embeds the web app. Shared or unknown inputs invalidate both.
      return both();
    }
  }
  return targets;
}

function lastSuccessfulPush() {
  // Pushes can cancel an in-flight run. Diff against a green run so the
  // next push still builds any preview that was canceled or failed.
  return execFileSync(
    "gh",
    [
      "api",
      "--method",
      "GET",
      `repos/${process.env.GITHUB_REPOSITORY}/actions/workflows/ci.yml/runs`,
      "-f",
      "branch=public",
      "-f",
      "event=push",
      "-f",
      "status=success",
      "-F",
      "per_page=1",
      "--jq",
      '.workflow_runs[0].head_sha // ""',
    ],
    { encoding: "utf8", timeout: 15_000 },
  ).trim();
}

function changedPaths(base, head) {
  try {
    execFileSync(
      "git",
      ["cat-file", "-e", `${base}^{commit}`],
      { stdio: "ignore" },
    );
  } catch {
    execFileSync(
      "git",
      ["fetch", "--no-tags", "--depth=1", "origin", base],
      { stdio: "ignore", timeout: 30_000 },
    );
  }
  return execFileSync(
    "git",
    [
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      base,
      head,
      "--",
    ],
    {
      encoding: "utf8",
      maxBuffer: 16 * 1024 * 1024,
    },
  )
    .split("\0")
    .filter(Boolean);
}

export function selectPreviewTargets(
  { event, head },
  {
    lastSuccess = lastSuccessfulPush,
    diff = changedPaths,
  } = {},
) {
  if (event !== "push" || !commit.test(head)) return both();
  try {
    const base = lastSuccess();
    if (!commit.test(base)) return both();
    return previewTargets(diff(base, head));
  } catch {
    console.warn(
      "Could not compare against a successful public CI run; building both previews.",
    );
    return both();
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) ===
    fileURLToPath(import.meta.url)
) {
  const { web, desktop } = selectPreviewTargets({
    event: process.env.GITHUB_EVENT_NAME,
    head: process.env.GITHUB_SHA,
  });
  const output = `web=${web}\ndesktop=${desktop}\n`;
  if (process.env.GITHUB_OUTPUT)
    await appendFile(process.env.GITHUB_OUTPUT, output);
  else process.stdout.write(output);
}
