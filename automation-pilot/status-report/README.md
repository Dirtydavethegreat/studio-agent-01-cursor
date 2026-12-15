# Work-order status report

Standalone Node.js command-line tool. It reads a local JSON file containing an array of synthetic work orders and prints a JSON status summary. It uses only standard Node.js modules and does not modify the input file.

## Usage

From the repository root:

```bash
node automation-pilot/status-report/cli.mjs automation-pilot/status-report/fixtures/valid-mixed.json
```

From this directory:

```bash
node cli.mjs fixtures/valid-mixed.json
```

Help:

```bash
node cli.mjs --help
```

The command accepts exactly one file path. `-h` and `--help` print usage and exit 0.

## Input

The file must contain a JSON array. Each element must be an object with:

- `id`: a nonempty string. Whitespace-only values are invalid. Uniqueness is exact and case-sensitive.
- `status`: one of `READY`, `RUNNING`, `REVIEW`, `DONE`, `BLOCKED`.

Other properties are ignored. The file is opened for reading only.

## Output

Success exits 0 and writes a JSON object to stdout. Every status is present, including zeroes. `total` is the number of orders.

```json
{
  "counts": {
    "READY": 2,
    "RUNNING": 1,
    "REVIEW": 1,
    "DONE": 1,
    "BLOCKED": 1
  },
  "total": 6
}
```

Failure exits 1, writes `error: ...` to stderr, and writes no summary to stdout. The input file is left unchanged.

Rejected input:

- malformed JSON
- a JSON value that is not an array
- an element that is not an object
- a missing, non-string, empty, or whitespace-only id
- a duplicate id
- a missing or unrecognized status

Validation stops at the first problem, in this order for each element: object shape, id, duplicate id, status.

## Tests

```bash
node --test automation-pilot/status-report/test/status-report.test.mjs
```

The tests use the synthetic files in `fixtures/` plus temporary synthetic files. They check successful counts and invalid input, and they assert the input bytes do not change.

## Limitations

- The whole file is read into memory.
- The tool reports counts only. It does not create, update, or assign work orders.
- A leading byte-order mark is rejected as malformed JSON.
- There is no network access and no persistent output file.
