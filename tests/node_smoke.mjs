// Smoke test in node, both flavors: node tests/node_smoke.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import createLuaJs from '../dist/index.js';
import { CHANNELS } from '../dist/install.js';

// channel/ over http (mambajs fetches)
const server = createServer((request, response) => {
  try {
    response.end(readFileSync(new URL(`../channel${request.url}`, import.meta.url)));
  } catch {
    response.writeHead(404).end();
  }
}).listen(0, '127.0.0.1');
await new Promise((resolve) => server.once('listening', resolve));
const channel = `http://127.0.0.1:${server.address().port}`;

for (const threads of [false, true]) {
  const label = threads ? 'threads' : 'nothreads';
  const out = [];
  const lua = await createLuaJs({ threads, print: (line) => out.push(line) });

  assert.equal(lua.eval('1 + 1'), 2);
  assert.equal(lua.eval('_VERSION'), 'Lua 5.5');
  assert.equal(lua.eval('require("js").threads'), threads);
  lua.exec('print("hello from", _VERSION)');
  assert.deepEqual(out, ['hello from\tLua 5.5']);

  // Lua -> JS
  assert.equal(lua.exec('local js = require "js"; return js.global.Math.max(1, 5, 3)'), 5);
  assert.equal(lua.exec('local js = require "js"; return js.global.JSON:stringify(js.object{a = 1})'), '{"a":1}');
  // JS -> Lua
  lua.global.set('twice', (x) => 2 * x);
  assert.equal(lua.eval('twice(21)'), 42);
  assert.equal(lua.eval('function(a, b) return a .. b end')('x', 'y'), 'xy');
  assert.throws(() => lua.exec('error("boom")'), (e) => e instanceof lua.LuaError && /boom/.test(e.message));
  // async
  assert.equal(await lua.execAsync('local js = require "js"; js.await(js.sleep(5)); return "done"'), 'done');

  // a C module (side module)
  lua.FS.mkdirTree('/lib/lua/5.5');
  const file = threads ? 'cmod.mt.so' : 'cmod.so';
  lua.FS.writeFile('/lib/lua/5.5/cmod.so', readFileSync(new URL(`./build/${file}`, import.meta.url)));
  assert.equal(lua.eval('require("cmod").add(2, 3)'), 5);

  if (threads) {
    assert.equal(lua.eval('require("js")._thread_test(21)'), 42);
  }

  // lua.install: the test packages of channel/ (a Lua module that needs a C
  // module), what they need from prefix.dev
  const fresh = await createLuaJs({ threads });
  const added = await fresh.install(['lua-greeting'], { channels: [channel, ...CHANNELS], log: console.log });
  assert.equal(added.find((p) => p.name === 'lua-cmod').build, threads ? 'pthreads_0' : 'nothreads_0');
  assert.equal(fresh.eval('require("greeting").greet("node")'), 'hello node');
  assert.equal(fresh.eval('require("greeting").add(2, 3)'), 5);
  fresh.close();
  lua.close();
  console.log(`node smoke test (${label}): ok`);
}
process.exit(0); // (the server, mambajs's workers)
