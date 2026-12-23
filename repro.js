'use strict';
// Shows that Database.close() leaves the database file open when a prepared
// statement was used. On Windows the file cannot be deleted until the
// statement objects are garbage-collected.
const Database = require('libsql');
const { createClient } = require('@libsql/client');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const canGc = typeof global.gc === 'function';
const POLL_MS = 10;
const LIMIT_MS = 30000;
const version = (pkg) => JSON.parse(fs.readFileSync(path.join(__dirname, 'node_modules', pkg, 'package.json'), 'utf8')).version;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tryUnlink(file) {
  try {
    fs.unlinkSync(file);
    return null;
  } catch (e) {
    return e.code;
  }
}

async function attempt(name, work) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'libsql-close-'));
  const file = path.join(dir, 'x.db');
  await work(file);
  const closedAt = Date.now();

  const first = tryUnlink(file);
  if (!first) {
    console.log(`${name}: deleted right after close()`);
  } else {
    if (canGc) global.gc();
    let code = first;
    while (code && Date.now() - closedAt < LIMIT_MS) {
      await sleep(POLL_MS);
      code = tryUnlink(file);
    }
    const ms = Date.now() - closedAt;
    const how = canGc ? 'after global.gc()' : 'without forced GC';
    console.log(
      code
        ? `${name}: ${first} right after close(); still ${code} after ${ms} ms (${how})`
        : `${name}: ${first} right after close(); deleted ${ms} ms later (${how})`,
    );
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

(async () => {
  console.log(
    `libsql ${version('libsql')}, @libsql/client ${version('@libsql/client')}, ` +
      `node ${process.version}, ${process.platform}-${process.arch}, global.gc ${canGc ? 'exposed' : 'not exposed'}`,
  );

  await attempt('exec only      ', async (file) => {
    const db = new Database(file);
    db.exec('CREATE TABLE t (a)');
    db.close();
  });

  await attempt('prepare + run  ', async (file) => {
    const db = new Database(file);
    db.exec('CREATE TABLE t (a)');
    db.prepare('INSERT INTO t VALUES (1)').run();
    db.close();
  });

  await attempt('prepare + all  ', async (file) => {
    const db = new Database(file);
    db.exec('CREATE TABLE t (a)');
    db.prepare('SELECT * FROM t').all();
    db.close();
  });

  await attempt('@libsql/client ', async (file) => {
    const client = createClient({ url: 'file:' + file.replace(/\\/g, '/') });
    await client.execute('CREATE TABLE t (a)');
    client.close();
  });
})();
