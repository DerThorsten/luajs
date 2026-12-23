// require: Lua files and C modules (side modules) from the file system
export default {
  'require of a Lua file'(lua, t) {
    lua.FS.mkdirTree('/share/lua/5.5');
    lua.FS.writeFile('/share/lua/5.5/hello.lua', 'return { greet = function(n) return "hello " .. n end }');
    t.eq(lua.eval('require("hello").greet("lua")'), 'hello lua');
  },

  async 'require of a C module'(lua, t) {
    const response = await fetch(t.threads ? 'build/cmod.mt.so' : 'build/cmod.so');
    lua.FS.mkdirTree('/lib/lua/5.5');
    lua.FS.writeFile('/lib/lua/5.5/cmod.so', new Uint8Array(await response.arrayBuffer()));
    t.eq(lua.eval('require("cmod").add(2, 3)'), 5);
    await t.throws(() => lua.exec('require("nothere")'), /module 'nothere' not found/);
  },
};
