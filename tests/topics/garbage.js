// references are given back
const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

export default {
  'JavaScript references of Lua are released by the Lua collector'(lua, t) {
    const [before, peak, after] = lua.exec(`
      collectgarbage()
      local before = js.refcount()
      local keep = {}
      for i = 1, 1000 do keep[i] = js.new(js.global.Object) end
      local peak = js.refcount()
      keep = nil
      for i = 1, 200000 do
        local o = js.new(js.global.Object)
        o.i = i
      end
      collectgarbage()
      collectgarbage()
      return js.array{before, peak, js.refcount()}
    `);
    t.ok(peak >= before + 1000, `peak ${peak}`);
    t.ok(after <= before + 5, `201000 objects created, references before ${before}, after ${after}`);
  },

  async 'Lua references of JavaScript are released by the JavaScript collector'(lua, t) {
    if (typeof gc !== 'function') throw new Error('needs a browser started with --js-flags=--expose-gc');
    const size = () => lua.eval('#debug.getregistry()');
    const make = lua.eval('function() return function() end end');
    const fill = () => {
      for (let i = 0; i < 20000; i++) make();
    };
    const before = size();
    fill();
    const first = size();
    t.ok(first >= before + 20000, `registry ${before} -> ${first}`);
    for (let i = 0; i < 20 && lua.eval('#debug.getregistry()') >= 0; i++) {
      gc();
      await tick(20);
    }
    fill(); // takes the slots that were given back
    const second = size();
    t.ok(second < first + 2000, `registry grew from ${first} to ${second}: wrappers were not released`);
  },
};
