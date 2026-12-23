// the threads flavor (and what the plain one says)
export default {
  async 'a pthread started from a C function'(lua, t) {
    t.eq(lua.threads, t.threads);
    t.eq(lua.eval('js.threads'), t.threads);
    if (t.threads) {
      t.ok(crossOriginIsolated);
      t.eq(lua.eval('js._thread_test(21)'), 42);
      t.eq(lua.exec('local sum = 0; for i = 1, 20 do sum = sum + js._thread_test(i) end; return sum'), 420,
        'workers are given back to the pool');
    } else {
      await t.throws(() => lua.eval('js._thread_test(21)'), /built without threads/);
    }
  },

  async 'the pool size can be set by the page'(lua, t) {
    if (!t.threads) return;
    const other = await t.createLuaJs({ threads: true, pthreadPoolSize: 1 });
    t.eq(other.eval('js._thread_test(4)'), 8);
    other.close();
  },
};
