// errors both ways
export default {
  async 'a Lua error is a JavaScript exception with message and traceback'(lua, t) {
    const error = await t.throws(() => lua.exec('local function inner() error("boom") end\ninner()', '=chunk'), /chunk:1: boom/);
    t.ok(error instanceof lua.LuaError && error instanceof Error);
    t.eq(error.name, 'LuaError');
    t.ok(/stack traceback:[\s\S]*in (local|upvalue|function) 'inner'/.test(error.traceback), error.traceback);
    await t.throws(() => lua.exec('this is not lua'), /syntax error/);
    await t.throws(() => lua.eval('nil + 1'), /arithmetic on a nil value/);
    const f = lua.eval('function() error("from a function") end');
    await t.throws(() => f(), /from a function/);
    const tableError = await t.throws(() => lua.exec('error({code = 7})'));
    t.eq(tableError.value.get('code'), 7);
    t.eq(lua.eval('1 + 1'), 2, 'the runtime still works');
  },

  'a JavaScript exception is a Lua error'(lua, t) {
    lua.global.set('fail', () => { throw new RangeError('js failed'); });
    t.eq(lua.exec('local ok, err = pcall(fail); return tostring(ok) .. "|" .. tostring(err) .. "|" .. err.name .. "|" .. err.message'),
      'false|RangeError: js failed|RangeError|js failed');
    t.eq(lua.exec('local ok, err = pcall(function() return js.global.nothing.property end); return ok'), false, 'reading from undefined');
    t.eq(lua.exec('local ok, err = pcall(function() return js.null.x end); return tostring(err):match("null") ~= nil'), true);
    t.eq(lua.exec('local ok, err = pcall(js.new, js.global.Math.max); return ok'), false, 'not a constructor');
    t.eq(lua.eval('1 + 1'), 2);
  },

  async 'errors pass through the other side unchanged'(lua, t) {
    // JS -> Lua -> JS: the JavaScript object that was thrown
    const original = new TypeError('original');
    lua.global.set('fail', () => { throw original; });
    const error = await t.throws(() => lua.exec('fail()'));
    t.ok(error === original);
    // Lua -> JS -> Lua: the Lua message
    lua.global.set('call', (f) => f());
    t.eq(lua.exec('local ok, err = pcall(call, function() error("lua inside", 0) end); return tostring(ok) .. "|" .. tostring(err)'),
      'false|lua inside');
  },

  async 'an error in a Lua event listener reaches window.onerror'(lua, t) {
    const seen = new Promise((resolve) => addEventListener('error', (event) => { event.preventDefault(); resolve(event.error); }, { once: true }));
    lua.exec('js.global:setTimeout(function() error("in a timer") end, 0)');
    const error = await seen;
    t.ok(error instanceof lua.LuaError && /in a timer/.test(error.message));
  },
};
