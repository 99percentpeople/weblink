import assert from "node:assert/strict";
import { test } from "node:test";
import {
  previewTargets,
  selectPreviewTargets,
} from "../ci-preview.mjs";

const none = { web: false, desktop: false };
const both = { web: true, desktop: true };
const green = "a".repeat(40);
const push = { event: "push", head: "c".repeat(40) };

test("docs, marketing, signaling and Docker-only changes do not deploy app previews", () => {
  assert.deepEqual(
    previewTargets([
      "docs/en/development/testing.md",
      "apps/docs/package.json",
      "apps/www/index.html",
      "servers/weblink-ws-server",
      "servers/weblink-ws-worker",
      ".gitmodules",
      "CHANGELOG.md",
      "Dockerfile",
      "docker/entrypoint.sh",
      ".github/workflows/docs.yml",
      ".github/workflows/servers.yml",
    ]),
    none,
  );
});

test("native and deployment-only changes build the corresponding preview", () => {
  assert.deepEqual(
    previewTargets([
      "Cargo.lock",
      "crates/desktop-capture/src/lib.rs",
    ]),
    {
      web: false,
      desktop: true,
    },
  );
  for (const file of ["web-dev.yml", "web-dev-build.yml"]) {
    assert.deepEqual(
      previewTargets([`.github/workflows/${file}`]),
      { web: true, desktop: false },
    );
  }
  assert.deepEqual(
    previewTargets([
      "Cargo.lock",
      ".github/workflows/web-dev.yml",
    ]),
    both,
  );
});

test("web, shared and unknown inputs rebuild both previews", () => {
  for (const path of [
    "apps/web/src/main.ts",
    "packages/platform/package.json",
    "bun.lock",
    "patches/public.patch",
    ".github/actions/workspace-install/action.yml",
    "new-build-input",
  ])
    assert.deepEqual(previewTargets([path]), both);
});

test("a docs push still builds native changes from a canceled earlier run", () => {
  assert.deepEqual(
    selectPreviewTargets(push, {
      lastSuccess: () => green,
      diff: (base, head) => {
        assert.equal(base, green);
        assert.equal(head, push.head);
        return ["Cargo.lock", "README.md"];
      },
    }),
    { web: false, desktop: true },
  );
});

test("manual runs, missing baselines and lookup failures run both previews", () => {
  const fail = () => {
    throw new Error("unavailable");
  };
  const manual = { ...push, event: "workflow_dispatch" };
  assert.deepEqual(
    selectPreviewTargets(manual, { lastSuccess: fail }),
    both,
  );
  assert.deepEqual(
    selectPreviewTargets(push, { lastSuccess: () => "" }),
    both,
  );
  assert.deepEqual(
    selectPreviewTargets(push, { lastSuccess: fail }),
    both,
  );
  assert.deepEqual(
    selectPreviewTargets(push, {
      lastSuccess: () => green,
      diff: fail,
    }),
    both,
  );
});
