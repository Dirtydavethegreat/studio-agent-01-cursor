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
  const dir = mkdtempSync(path.join(tmpdir(), "duration-report-"));
  const file = path.join(dir, "runs.json");
  writeFileSync(file, JSON.stringify(value));
  try {
    return runFile(file);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const oneSecondReport = {
  counts: { completed: 1, unfinished: 0 },
  durationMs: { min: 1000, max: 1000, mean: 1000 },
};

function assertOneSecond(year) {
  const result = runJson([
    {
      id: "one",
      start: `${year}-01-01T00:00:00Z`,
      end: `${year}-01-01T00:00:01Z`,
    },
  ]);
  assert.equal(result.status, 0);
  assert.equal(result.stderr, "");
  assert.deepEqual(JSON.parse(result.stdout), oneSecondReport);
}

function assertFailure(result, pattern) {
  assert.equal(result.status, 1);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^error: /);
  assert.match(result.stderr, pattern);
}

const mixedReport = {
  counts: { completed: 3, unfinished: 1 },
  durationMs: { min: 250, max: 5500, mean: 2250 },
};

describe("successful reports", () => {
  test("reports counts and durations for a mixed fixture", () => {
    const result = runFile(path.join(fixtures, "valid-mixed.json"));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), mixedReport);
    assert.equal(
      result.stdout,
      `${JSON.stringify(mixedReport, null, 2)}\n`,
    );
  });

  test("uses null duration statistics for an empty array", () => {
    const result = runFile(path.join(fixtures, "empty.json"));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.equal(
      result.stdout,
      `${JSON.stringify(
        {
          counts: { completed: 0, unfinished: 0 },
          durationMs: { min: null, max: null, mean: null },
        },
        null,
        2,
      )}\n`,
    );
  });

  test("uses null duration statistics when every run is unfinished", () => {
    const result = runFile(path.join(fixtures, "all-unfinished.json"));
    assert.equal(result.status, 0);
    assert.equal(result.stderr, "");
    assert.deepEqual(JSON.parse(result.stdout), {
      counts: { completed: 0, unfinished: 2 },
      durationMs: { min: null, max: null, mean: null },
    });
  });

  test("counts a zero-length run and a fractional mean", () => {
    const result = runJson([
      {
        id: "zero",
        start: "2026-06-01T00:00:00Z",
        end: "2026-06-01T00:00:00Z",
      },
      {
        id: "other",
        start: "2026-06-01T00:00:00.000Z",
        end: "2026-06-01T00:00:02.001Z",
      },
    ]);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), {
      counts: { completed: 2, unfinished: 0 },
      durationMs: { min: 0, max: 2001, mean: 1000.5 },
    });
  });

  test("accepts explicit zero offsets, a leap day, and distinct id case", () => {
    const result = runJson([
      {
        id: "Alpha",
        start: "2024-02-29T23:59:59.5+00:00",
        end: "2024-03-01T00:00:00.500-00:00",
      },
      {
        id: "alpha",
        start: "2024-02-29T00:00:00Z",
        end: null,
        extra: true,
      },
    ]);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), {
      counts: { completed: 1, unfinished: 1 },
      durationMs: { min: 1000, max: 1000, mean: 1000 },
    });
  });

  test("accepts a one-second run in year 0001", () => {
    assertOneSecond("0001");
  });

  test("accepts a one-second run in year 0099", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "duration-report-"));
    const file = path.join(dir, "runs.json");
    writeFileSync(
      file,
      '[{"id":"one","start":"0099-01-01T00:00:00Z","end":"0099-01-01T00:00:01Z"}]',
    );
    try {
      const result = runFile(file);
      assert.equal(result.status, 0);
      assert.equal(result.stderr, "");
      assert.deepEqual(JSON.parse(result.stdout), oneSecondReport);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("accepts the adjacent year 0100", () => {
    assertOneSecond("0100");
  });

  test("prints usage for --help and -h", () => {
    for (const flag of ["--help", "-h"]) {
      const result = run([flag]);
      assert.equal(result.status, 0);
      assert.equal(result.stderr, "");
      assert.match(result.stdout, /Usage: node cli\.mjs <runs\.json>/);
    }
  });
});

describe("invalid input", () => {
  test("rejects malformed JSON", () => {
    const result = runFile(path.join(fixtures, "malformed.json"));
    assertFailure(result, /Malformed JSON/);
  });

  test("rejects a non-array object", () => {
    const result = runFile(path.join(fixtures, "not-array.json"));
    assertFailure(
      result,
      /Expected a JSON array of run records, received object/,
    );
  });

  test("rejects non-array JSON scalars", () => {
    for (const value of [null, "run", 4, true]) {
      assertFailure(runJson(value), /Expected a JSON array of run records/);
    }
  });

  test("rejects an empty id", () => {
    const result = runFile(path.join(fixtures, "invalid-id.json"));
    assertFailure(result, /invalid id/);
  });

  test("rejects missing, non-string, and whitespace-only ids", () => {
    const start = "2026-01-01T00:00:00.000Z";
    assertFailure(runJson([{ start, end: null }]), /index 0 has an invalid id/);
    assertFailure(runJson([{ id: 7, start, end: null }]), /invalid id/);
    assertFailure(runJson([{ id: "   ", start, end: null }]), /invalid id/);
  });

  test("rejects duplicate ids", () => {
    const result = runFile(path.join(fixtures, "duplicate-ids.json"));
    assertFailure(result, /Duplicate run id "alpha"/);
  });

  test("rejects an invalid start timestamp", () => {
    const result = runFile(path.join(fixtures, "invalid-start.json"));
    assertFailure(result, /invalid start timestamp "2026-01-01T00:00:00\+01:00"/);
  });

  test("rejects a missing, null, or calendar-invalid start", () => {
    assertFailure(
      runJson([{ id: "alpha", end: "2026-01-01T00:00:01.000Z" }]),
      /invalid start timestamp\n$/,
    );
    assertFailure(
      runJson([{ id: "alpha", start: null, end: null }]),
      /invalid start timestamp null/,
    );
    assertFailure(
      runJson([
        {
          id: "alpha",
          start: "2023-02-29T00:00:00.000Z",
          end: null,
        },
      ]),
      /invalid start timestamp "2023-02-29T00:00:00.000Z"/,
    );
  });

  test("rejects an invalid end timestamp", () => {
    const result = runFile(path.join(fixtures, "invalid-end.json"));
    assertFailure(result, /invalid end timestamp "yesterday"/);
  });

  test("rejects a missing end and a non-timestamp end", () => {
    const start = "2026-01-01T00:00:00.000Z";
    assertFailure(runJson([{ id: "alpha", start }]), /invalid end timestamp\n$/);
    assertFailure(
      runJson([{ id: "alpha", start, end: 5 }]),
      /invalid end timestamp 5/,
    );
  });

  test("rejects an invalid calendar date in year 0099", () => {
    assertFailure(
      runJson([
        {
          id: "one",
          start: "0099-02-29T00:00:00Z",
          end: "0099-03-01T00:00:00Z",
        },
      ]),
      /invalid start timestamp "0099-02-29T00:00:00Z"/,
    );
  });

  test("rejects an end before the start", () => {
    const result = runFile(path.join(fixtures, "end-before-start.json"));
    assertFailure(result, /has an end before its start/);
  });

  test("rejects elements that are not objects", () => {
    assertFailure(runJson([null]), /index 0 must be an object/);
    assertFailure(runJson(["alpha"]), /must be an object/);
    assertFailure(
      runJson([
        [
          {
            id: "alpha",
            start: "2026-01-01T00:00:00.000Z",
            end: null,
          },
        ],
      ]),
      /must be an object/,
    );
  });

  test("rejects a missing file, a directory, and bad arguments", () => {
    assertFailure(
      run([path.join(fixtures, "does-not-exist.json")]),
      /Cannot read input file/,
    );
    assertFailure(run([fixtures]), /Cannot read input file/);
    assertFailure(run([]), /Expected exactly one input file path/);
    assertFailure(
      run(["one.json", "two.json"]),
      /Expected exactly one input file path/,
    );
  });

  test("does not modify a fixture when validation fails", () => {
    const file = path.join(fixtures, "end-before-start.json");
    const before = readFileSync(file);
    const result = run([file]);
    assert.equal(result.status, 1);
    assert.deepEqual(readFileSync(file), before);
  });
});
