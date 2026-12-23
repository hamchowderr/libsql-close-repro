# libsql: `Database.close()` leaves the file open after a prepared statement is used

Minimal reproduction for [tursodatabase/libsql-js#228](https://github.com/tursodatabase/libsql-js/issues/228).

With `libsql` 0.5.29 (the `latest` npm tag), `Database.close()` does not close the database file if the connection ever ran a prepared statement. The file closes only when the statement objects are garbage-collected. On Windows the file cannot be deleted in the meantime (`unlink` fails with `EBUSY`). A connection that only ran `db.exec()` closes the file at once.

`@libsql/client` 0.18.0 is affected too: it depends on `libsql@^0.5.28` and prepares a statement for every `execute()`.

## Run

Needs Node.js 18 or newer. No accounts, keys or network access after install.

```sh
npm install
npm start          # normal run, no forced GC
npm run start:gc   # same, with --expose-gc; the script calls global.gc() after the first failed delete
```

Each case opens a database in a fresh temp folder, does one thing, closes it, and tries `fs.unlinkSync()` on the file. If that fails, the script retries every 10 ms (up to 30 s) and reports how long the file stayed locked.

## Expected

Every case: `deleted right after close()`.

## Actual (Windows 11 x64, Node 24.16.0, 2026-12-22)

```
libsql 0.5.29, @libsql/client 0.18.0, node v24.16.0, win32-x64, global.gc not exposed
exec only      : deleted right after close()
prepare + run  : EBUSY right after close(); deleted 5628 ms later (without forced GC)
prepare + all  : EBUSY right after close(); deleted 2449 ms later (without forced GC)
@libsql/client : EBUSY right after close(); deleted 547 ms later (without forced GC)
```

```
libsql 0.5.29, @libsql/client 0.18.0, node v24.16.0, win32-x64, global.gc exposed
exec only      : deleted right after close()
prepare + run  : EBUSY right after close(); deleted 25 ms later (after global.gc())
prepare + all  : EBUSY right after close(); deleted 18 ms later (after global.gc())
@libsql/client : EBUSY right after close(); deleted 16 ms later (after global.gc())
```

The delays without forced GC vary from run to run; they depend on when V8 next collects, and the retry loop itself allocates. On Linux and macOS an open file can be unlinked, so the delete succeeds there, but the handle stays open the same way (issue #228 shows the macOS symptom: `database is locked` on a second connection).

## Same script on `libsql@0.6.0-pre.43` (`next` tag)

The direct `libsql` cases delete right after `close()`, with and without `--expose-gc`. This release includes [#236](https://github.com/tursodatabase/libsql-js/pull/236). On Windows it loads only with the alias from [#241](https://github.com/tursodatabase/libsql-js/issues/241):

```sh
npm install libsql@0.6.0-pre.43 libsql-win32-x64-msvc@npm:@libsql/win32-x64-msvc@0.6.0-pre.43
```

## Workarounds on 0.5.29

- Run with `node --expose-gc` and call `global.gc()` after `close()`, then delete. One pass was enough in this script; issue #228 reports cases that needed two.
- Retry the delete on `EBUSY`/`EPERM` until it succeeds. How long that takes depends on GC timing.
- A connection that only uses `db.exec()` is not affected.
