// Test of the conda package: node recipe_test.mjs <dir with index.js>
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = process.argv[2];
const { default: createLuaJs } = await import(pathToFileURL(join(dir, 'index.js')));
// the package has one flavor
const threads = existsSync(join(dir, 'luajs.mt.js'));
const lua = await createLuaJs({ threads });

assert.equal(lua.eval('_VERSION'), 'Lua 5.5');
assert.equal(lua.eval('js.threads'), threads);
assert.equal(lua.eval('js.global.Math.max(1, 5, 3)'), 5);
lua.global.set('twice', (x) => 2 * x);
assert.equal(lua.eval('twice(21)'), 42);
assert.throws(() => lua.exec('error("boom")'), /boom/);
assert.equal(await lua.execAsync('js.await(js.sleep(5)); return "done"'), 'done');
if (threads) assert.equal(lua.eval('js._thread_test(21)'), 42);
lua.close();
console.log(`luajs (${threads ? 'threads' : 'nothreads'}): ok`);
