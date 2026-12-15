import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const cli = path.join(root, "cli.mjs");
const fixtures = path.join(root, "fixtures");

function run(args) {
  return spawnSync(process.execPath, [cli, ...args], { encoding: "utf8" });
}

function runFile(file) {
  const before = readFileSync(file);
  const result = run([file]);
  const after = readFileSync(file);
  assert.deepEqual(after, before);
  return result;
}

function runJson(value) {
  const dir = mkdtempSync(path.join(tmpdir(), "status-report-"));
  const file = path.join(dir, "orders.json");
  writeFileSync(file, JSON.stringify(value));
  try {
    return runFile(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function assertFailure(result, pattern) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^error: /);
  assert.match(result.stderr, pattern);
}

describe("successful summaries", () => {
  test("counts every status and the total for a mixed fixture", () => {
    const result = runFile(path.join(fixtures, "valid-mixed.json"));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      counts: {
        READY: 2,
        RUNNING: 1,
        REVIEW: 1,
        DONE: 1,
        BLOCKED: 1,
      },
      total: 6,
    });
  });

  test("reports zeroes for an empty array", () => {
    const result = runFile(path.join(fixtures, "empty.json"));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(
      result.stdout,
      `${JSON.stringify(
        {
          counts: {
            READY: 0,
            RUNNING: 0,
            REVIEW: 0,
            DONE: 0,
            BLOCKED: 0,
          },
          total: 0,
        },
        null,
        2,
      )}\n`,
    );
  });

  test("prints usage for --help", () => {
    const result = run(["--help"]);
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.match(result.stdout, /Usage: node cli\.mjs <orders\.json>/);
  });
});

describe("invalid input", () => {
  test("rejects malformed JSON", () => {
    const result = runFile(path.join(fixtures, "malformed.json"));
    assertFailure(result, /Malformed JSON/);
  });

  test("rejects a non-array object", () => {
    const result = runFile(path.join(fixtures, "not-array.json"));
    assertFailure(result, /Expected a JSON array of work orders, received object/);
  });

  test("rejects non-array JSON scalars", () => {
    for (const value of [null, "READY", 4, true]) {
      assertFailure(runJson(value), /Expected a JSON array of work orders/);
    }
  });

  test("rejects an empty id", () => {
    const result = runFile(path.join(fixtures, "invalid-id.json"));
    assertFailure(result, /invalid id/);
  });

  test("rejects missing, non-string, and whitespace-only ids", () => {
    assertFailure(runJson([{ status: "READY" }]), /index 0 has an invalid id/);
    assertFailure(runJson([{ id: 7, status: "READY" }]), /invalid id/);
    assertFailure(runJson([{ id: "   ", status: "READY" }]), /invalid id/);
  });

  test("rejects duplicate ids", () => {
    const result = runFile(path.join(fixtures, "duplicate-ids.json"));
    assertFailure(result, /Duplicate work order id "alpha"/);
  });

  test("rejects an invalid status", () => {
    const result = runFile(path.join(fixtures, "invalid-status.json"));
    assertFailure(result, /invalid status "CANCELLED"/);
  });

  test("rejects a missing status and a differently cased status", () => {
    assertFailure(runJson([{ id: "alpha" }]), /invalid status/);
    assertFailure(
      runJson([{ id: "alpha", status: "ready" }]),
      /invalid status "ready"/,
    );
  });

  test("rejects elements that are not objects", () => {
    assertFailure(runJson([null]), /index 0 must be an object/);
    assertFailure(runJson(["alpha"]), /must be an object/);
    assertFailure(runJson([[{ id: "alpha", status: "READY" }]]), /must be an object/);
  });

  test("rejects a missing file and a missing path argument", () => {
    assertFailure(
      run([path.join(fixtures, "does-not-exist.json")]),
      /Cannot read input file/,
    );
    assertFailure(run([]), /Expected exactly one input file path/);
    assertFailure(run(["one.json", "two.json"]), /Expected exactly one input file path/);
  });

  test("does not modify a fixture when validation fails", () => {
    const file = path.join(fixtures, "duplicate-ids.json");
    const before = readFileSync(file);
    const result = run([file]);
    assert.equal(result.status, 1);
    assert.deepEqual(readFileSync(file), before);
  });
});
