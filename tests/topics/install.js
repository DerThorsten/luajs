// lua.install: conda packages into the running Lua, solved and downloaded by
// mambajs. The conda channels have no Lua modules yet: the two packages come
// from the test channel channel/ (tests/make_channel.py), the rest from
// prefix.dev.
export const CHANNELS = (base) => [new URL('channel', base).href, 'https://prefix.dev/emscripten-forge/7x-experimental', 'https://prefix.dev/conda-forge'];

export default {
  async 'a Lua module and the C module it needs'(lua, t) {
    const channels = CHANNELS(t.root);
    await t.throws(() => lua.exec('require("greeting")'), /module 'greeting' not found/);
    const log = [];
    const added = await lua.install(['lua-greeting'], { channels, log: (line) => log.push(line) });
    t.eq(added.map((p) => p.name).sort(), ['emscripten-abi', 'lua-cmod', 'lua-greeting']);
    // the build of the runtime's flavor
    t.eq(added.find((p) => p.name === 'lua-cmod').build, t.threads ? 'pthreads_0' : 'nothreads_0');
    t.ok(/^solved in .* 3 packages to install/.test(log[0]) && /1 shared libraries loaded/.test(log.at(-1)), log.join('\n'));
    // the C module is loaded before Lua asks for it
    t.ok(lua.LDSO.loadedLibsByName['/lib/lua/5.5/cmod.so'], 'cmod.so is not loaded');
    t.eq(lua.eval('require("greeting").greet("lua")'), 'hello lua');
    t.eq(lua.eval('require("greeting").add(2, 3)'), 5);
    t.eq(lua.installed.length, 3);
    t.eq(await lua.install(['lua-greeting'], { channels }), []);
  },

  async 'a package of the conda channels, a package that does not exist'(lua, t) {
    // (headers, not a Lua module: the one package with "lua" in its name that can be installed)
    const added = await lua.install(['lua-compat-5.3-c']);
    t.eq(added.map((p) => p.name).sort(), ['emscripten-abi', 'lua-compat-5.3-c']);
    t.ok(lua.FS.readdir('/include').some((name) => name.includes('compat')), lua.FS.readdir('/include').join());
    await t.throws(() => lua.install(['lua-this-does-not-exist']), /No candidates were found/);
  },
};
