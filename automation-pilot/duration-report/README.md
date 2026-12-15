# Run duration report

Standalone Node.js command-line tool. It reads a local JSON file containing an array of synthetic run records and prints a JSON duration report. It uses only standard Node.js modules and does not modify the input file.

## Usage

From the repository root:

```bash
node automation-pilot/duration-report/cli.mjs automation-pilot/duration-report/fixtures/valid-mixed.json
```

From this directory:

```bash
node cli.mjs fixtures/valid-mixed.json
```

Help:

```bash
node cli.mjs --help
```

The command accepts exactly one file path. `-h` and `--help` print usage and exit 0. Those two arguments are reserved and are not treated as file paths.

## Input

The file must contain a JSON array. Each element must be an object with:

- `id`: a nonempty string. Whitespace-only values are invalid. Uniqueness is exact and case-sensitive.
- `start`: an ISO-8601 UTC timestamp.
- `end`: an ISO-8601 UTC timestamp, or `null` when the run is unfinished.

A timestamp is `YYYY-MM-DDTHH:mm:ssZ`, with an optional fractional part of one to three digits, or the same form with `+00:00` or `-00:00` instead of `Z`. The calendar date and time must exist for every four-digit year, including `0000`–`0099`. Other offsets, a missing designator, date-only values, and more than three fractional digits are invalid.

`end` equal to `start` is a completed run of 0 milliseconds. `end` earlier than `start` is rejected. Other properties are ignored. The file is opened for reading only.

## Output

Success exits 0 and writes a JSON object to stdout. `counts.completed` and `counts.unfinished` are numbers. `durationMs.min`, `durationMs.max`, and `durationMs.mean` are the minimum, maximum, and arithmetic mean of completed durations in milliseconds. Unfinished runs are excluded from those statistics. When no run has completed, each duration statistic is `null`.

```json
{
  "counts": {
    "completed": 3,
    "unfinished": 1
  },
  "durationMs": {
    "min": 250,
    "max": 5500,
    "mean": 2250
  }
}
```

The mean may be fractional. It is the IEEE-754 quotient of the integer millisecond sum and the completed count.

Failure exits 1, writes `error: ...` to stderr, and writes no report to stdout. The input file is left unchanged.

Rejected input:

- malformed JSON
- a JSON value that is not an array
- an element that is not an object
- a missing, non-string, empty, or whitespace-only id
- a duplicate id
- a missing or invalid `start` or `end` timestamp
- an end timestamp before the start timestamp
- a completed duration, or an accumulated duration sum, outside the safe integer millisecond range

Validation stops at the first problem, in this order for each element: object shape, id, duplicate id, start, end, end before start, safe integer duration.

## Tests

```bash
node --test automation-pilot/duration-report/test/duration-report.test.mjs
```

The tests use the synthetic files in `fixtures/` plus temporary synthetic files. They check successful reports and invalid input, and they assert the input bytes do not change.

## Limitations

- The whole file is read into memory.
- The tool reports durations only. It does not create or update runs.
- A leading byte-order mark is rejected as malformed JSON.
- Mean values that do not divide evenly are binary floating-point numbers, not exact rationals.
- Timestamps must use the UTC form described above. Lowercase `z`, leap seconds, and offsets other than zero are rejected.
- Extra object fields are ignored. Id uniqueness is exact and case-sensitive.
- There is no network access and no output file.
