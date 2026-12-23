// promises: execAsync, js.await, js.async
export default {
  async 'execAsync waits for a timer, the page stays responsive'(lua, t) {
    let fired = 0;
    const timer = setInterval(() => fired++, 5);
    const start = performance.now();
    const result = await lua.execAsync(`
      local t0 = js.global.performance:now()
      js.await(js.sleep(50))
      return js.global.performance:now() - t0
    `);
    clearInterval(timer);
    t.ok(result >= 45, `Lua waited ${result} ms`);
    t.ok(performance.now() - start >= 45);
    t.ok(fired >= 3, `another timer fired ${fired} times meanwhile`);
  },

  async 'fetch of a local file'(lua, t) {
    const result = await lua.execAsync(`
      local response = js.await(js.global:fetch("topics/data.json"))
      local data = js.await(response:json())
      return data.answer + #data.list
    `);
    t.eq(result, 45);
  },

  async 'a rejected promise is a Lua error'(lua, t) {
    lua.global.set('rejected', () => Promise.reject(new Error('rejected!')));
    t.eq(await lua.execAsync(`
      local ok, err = pcall(js.await, rejected())
      return tostring(ok) .. "|" .. err.message
    `), 'false|rejected!');
    const error = await t.throws(() => lua.execAsync('js.await(rejected())'));
    t.eq(error.message, 'rejected!');
  },

  async 'errors of execAsync reject with a LuaError'(lua, t) {
    const error = await t.throws(() => lua.execAsync('js.await(js.sleep(1))\nerror("late")', '=chunk'), /chunk:2: late/);
    t.ok(error instanceof lua.LuaError);
    t.ok(/stack traceback/.test(error.traceback));
    await t.throws(() => lua.execAsync('not lua'), /unexpected symbol/);
  },

  async 'js.await where Lua cannot suspend is an error'(lua, t) {
    await t.throws(() => lua.exec('js.await(js.sleep(1))'), /js\.await: cannot wait here/);
    // inside a JavaScript callback: a C call boundary
    await t.throws(() => lua.execAsync('js.array{1}:forEach(function() js.await(js.sleep(1)) end)'),
      /attempt to yield across a C-call boundary/);
    t.eq(lua.eval('1 + 1'), 2);
  },

  async 'js.async makes a function that returns a Promise'(lua, t) {
    const slow = lua.exec(`
      return js.async(function(a, b)
        js.await(js.sleep(5))
        return a + js.await(b)
      end)
    `);
    const promise = slow(1, Promise.resolve(2));
    t.ok(promise instanceof Promise);
    t.eq(await promise, 3);
  },
};
