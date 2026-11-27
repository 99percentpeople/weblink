import assert from "node:assert/strict";
import { test } from "bun:test";

const workflow = async (name) =>
  Bun.YAML.parse(
    await Bun.file(
      new URL(
        `../../.github/workflows/${name}.yml`,
        import.meta.url,
      ),
    ).text(),
  );

const ci = (await workflow("ci")).jobs;
const desktop = (await workflow("desktop-dev")).jobs
  .windows;
const webBuild = (await workflow("web-dev-build")).jobs
  .build;
const webDeploy = (await workflow("web-dev")).jobs.deploy;

function requiresSuccess(job, prerequisites) {
  assert.deepEqual(
    new Set(job.needs),
    new Set(prerequisites),
  );
  for (const id of prerequisites) {
    assert.ok(
      job.if.includes(`needs.${id}.result == 'success'`),
    );
  }
}

function downloadsOnly(job, artifactRef) {
  const download = job.steps.find((step) =>
    step.uses?.startsWith("actions/download-artifact@"),
  );
  assert.equal(
    download.with["artifact-ids"],
    "${{ " + artifactRef + " }}",
  );
  assert.equal(download.with["run-id"], undefined);
}

test("preview builds and individual test suites do not wait for Checks", () => {
  assert.equal(ci.checks.name, "Checks");
  assert.equal(ci.checks.needs, "check-suite");
  assert.match(ci.checks.if, /always\(\)/);
  assert.equal(ci["check-suite"].needs, undefined);
  assert.equal(ci["check-suite"].environment, undefined);
  assert.equal(ci["check-suite"].secrets, undefined);

  for (const id of [
    "web-dev-build",
    "desktop-dev-tests",
    "desktop-dev-build",
  ]) {
    assert.equal(ci[id].needs, "preview-plan");
  }
  assert.equal(ci["desktop-dev-tests"].with.phase, "test");
  assert.equal(ci["desktop-dev-build"].with.phase, "build");
  assert.equal(
    desktop.steps.find(
      (step) => step.name === "Run native tests",
    ).if,
    "inputs.phase == 'test'",
  );
  assert.equal(
    desktop.steps.find(
      (step) => step.name === "Build Windows executable",
    ).if,
    "inputs.phase == 'build'",
  );
});

test("only the official public branch may run preview jobs with credentials", () => {
  for (const job of [
    ci["preview-plan"],
    desktop,
    webBuild,
    webDeploy,
  ]) {
    assert.match(
      job.if,
      /github\.repository == '99percentpeople\/weblink'/,
    );
    assert.match(
      job.if,
      /github\.ref == 'refs\/heads\/public'/,
    );
    assert.match(
      job.if,
      /\(github\.event_name == 'push' \|\| github\.event_name == 'workflow_dispatch'\)/,
    );
  }
});

test("publishing previews requires passing checks and uses this run's artifacts", () => {
  const deploy = ci["deploy-dev"];
  requiresSuccess(deploy, ["checks", "web-dev-build"]);
  assert.equal(
    deploy.with["artifact-id"],
    "${{ needs.web-dev-build.outputs.artifact-id }}",
  );
  downloadsOnly(webDeploy, "inputs.artifact-id");

  const publish = ci["publish-desktop-dev"];
  requiresSuccess(publish, [
    "checks",
    "desktop-dev-tests",
    "desktop-dev-build",
  ]);
  downloadsOnly(
    publish,
    "needs.desktop-dev-build.outputs.artifact-id",
  );
});

test("production still requires stable tag validation, not preview jobs", () => {
  for (const id of [
    "deploy-production",
    "desktop-production",
  ]) {
    assert.equal(ci[id].needs, "release-validation");
    assert.match(ci[id].if, /github\.event_name == 'push'/);
    assert.match(ci[id].if, /github\.ref_type == 'tag'/);
  }
});
