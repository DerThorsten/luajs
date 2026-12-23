// functions crossing the border
export default {
  'Lua functions called from JavaScript'(lua, t) {
    const add = lua.eval('function(a, b) return a + b end');
    t.eq(typeof add, 'function');
    t.eq(add(2, 3), 5);
    t.eq(add('2', 3), 5, 'Lua coerces the string');
    const greet = lua.eval('function(o) return "hi " .. o.name end');
    t.eq(greet({ name: 'js' }), 'hi js');
    lua.global.set('same', add);
    t.eq(lua.eval('type(same)'), 'function', 'a Lua function comes back as itself');
    t.eq([1, 2, 3].map(lua.eval('function(x) return x * 2 end')), [2, 4, 6]);
  },

  'JavaScript functions called from Lua'(lua, t) {
    const calls = [];
    lua.global.set('record', (...args) => { calls.push(args); return args.length; });
    t.eq(lua.eval('record(1, "two", true, nil, 2.5)'), 5);
    t.eq(calls, [[1, 'two', true, null, 2.5]]);
    t.eq(lua.exec('local out = {}; js.array{1, 2, 3}:forEach(function(v, i) out[#out + 1] = v * 10 + i end); return table.concat(out, ",")'),
      '10,21,32', 'a Lua callback inside a JavaScript call from Lua');
  },

  'addEventListener'(lua, t) {
    const target = new EventTarget();
    lua.global.set('target', target);
    lua.exec(`
      events = {}
      target:addEventListener("ping", function(event) events[#events + 1] = event.type .. ":" .. event.detail end)
    `);
    target.dispatchEvent(new CustomEvent('ping', { detail: 1 }));
    target.dispatchEvent(new CustomEvent('ping', { detail: 2 }));
    t.eq(lua.eval('table.concat(events, " ")'), 'ping:1 ping:2');
    // a real DOM event
    lua.exec(`
      button = js.global.document:createElement("button")
      clicks = 0
      button:addEventListener("click", function(event) clicks = clicks + 1; x = event.clientX end)
      button:click()
    `);
    t.eq(lua.eval('clicks'), 1);
    t.eq(lua.eval('x'), 0);
  },

  async 'requestAnimationFrame and setTimeout'(lua, t) {
    lua.exec(`
      frames, timer = 0, false
      local function frame(time)
        frames = frames + 1
        if frames < 3 then js.global:requestAnimationFrame(frame) end
      end
      js.global:requestAnimationFrame(frame)
      js.global:setTimeout(function() timer = true end, 10)
    `);
    await new Promise((resolve) => setTimeout(resolve, 300));
    t.eq(lua.eval('frames'), 3);
    t.eq(lua.eval('timer'), true);
  },

  async 'promise:next'(lua, t) {
    lua.global.set('promise', Promise.resolve(20));
    lua.exec('promise:next(function(v) return v + 1 end):next(function(v) result = v * 2 end)');
    await new Promise((resolve) => setTimeout(resolve, 20));
    t.eq(lua.eval('result'), 42);
  },

  'after close() Lua functions do nothing'(lua, t) {
    const f = lua.eval('function() return 1 end');
    t.eq(f(), 1);
    lua.close();
    t.ok(f() === undefined);
    t.ok(lua.isLua(f) && !lua.isLua(() => 1));
  },
};
