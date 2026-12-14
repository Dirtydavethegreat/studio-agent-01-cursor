# Candidate notes

Plain Node >=22, no dependencies.

## Start

    cd candidate && STORE_DIR=/abs/store/dir node server.mjs   # or `npm start` from the repo root

`PORT` defaults to 0 (ephemeral). `STORE_DIR` defaults to `candidate/data/`. The server
binds 127.0.0.1, prints `READY http://127.0.0.1:<port>` and stops on SIGTERM.

## Candidate self-tests (not the independent oracle)

    cd candidate && node --test test/api.test.mjs
    cd candidate && NODE_PATH=/path/to/node_modules [CHROME_PATH=/path/to/chrome] node test/ui.test.mjs

`ui.test.mjs` prints `NOT_RUN` and exits 2 when `playwright` or a browser is unavailable.

## Design

- Store: `STORE_DIR/tasks.json`, `{version:1,tasks:[{id,owner,title,status}]}` in creation
  order. Every write is written to a temp file, fsynced and renamed before the response.
  A corrupt or unrecognized store makes startup fail instead of silently resetting.
- `x-synthetic-user` must be `A` or `B`; anything else is 400.
- Lookup happens before body validation, so a foreign ID and a missing ID get the identical
  404 `{"error":"Task not found"}` for every method and body.
- POST/PATCH accept only `{title}`; any `status` or other field is 400. complete/reopen accept
  an empty body or `{}`.
- Titles are stored exactly as sent (no trimming); blank/whitespace is 400, >500 chars is 400.

## Limitations

- Single-process store; not safe for multiple server processes sharing one `STORE_DIR`.
- Blank-title UI attempts are rejected client-side (no request is sent); the server enforces
  the same rule independently.
- Successful complete/reopen do not advance `data-message-revision` (only create/edit
  attempts do); a failed transition reports an error under `edit:<task-id>`.
