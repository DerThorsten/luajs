// The JavaScript half of luajs (emcc --pre-js): the public API on the module
// object (exec, eval, execAsync, global, close, LuaError) and the helpers
// src/luajs.cpp calls (Module.__luajs).
{
  const REF = Symbol('luaRef'); // on a wrapper: the registry reference of its Lua value

  class LuaError extends Error {
    constructor(message, traceback) {
      super(message);
      this.name = 'LuaError';
      this.traceback = traceback;
    }
  }

  // an error of the last call into Lua (set by `fail`, thrown by `check`)
  let pending = false;
  let error;
  const check = (result) => {
    if (pending) {
      pending = false;
      throw error;
    }
    return result;
  };

  let closed = false;
  // a wrapper that is collected gives its Lua value free
  const registry = new FinalizationRegistry((ref) => closed || Module.luajs_unref(ref));
  const lua = {}; // small Lua functions: get, set, tostring, execAsync

  // A Lua table (or userdata, coroutine) in JavaScript, by reference.
  class LuaRef {
    get(key) { return lua.get(this, key); }
    set(key, value) { lua.set(this, key, value); }
    toJs() { return check(Module.luajs_tojs(this[REF])); }
    toString() { return lua.tostring(this); }
  }

  Module.__luajs = {
    failed: false,

    // after close() a Lua function called from JavaScript does nothing
    wrap(ref, isFunction) {
      const wrapper = isFunction
        ? (...args) => (closed ? undefined : check(Module.luajs_call(ref, args)))
        : new LuaRef();
      wrapper[REF] = ref;
      registry.register(wrapper, ref);
      return wrapper;
    },

    // how a JavaScript value goes to Lua
    kind(v) {
      if (v === undefined || v === null) return 0;
      if (typeof v === 'boolean') return 1;
      if (typeof v === 'number') return Number.isSafeInteger(v) ? 2 : 3;
      if (typeof v === 'string') return 4;
      if ((typeof v === 'object' || typeof v === 'function') && v[REF] !== undefined) return 5;
      return typeof v === 'function' ? 7 : 6;
    },

    refOf: (v) => v[REF],

    fail(value, traceback) {
      pending = true;
      if (typeof value === 'string') {
        error = new LuaError(value, traceback);
      } else if (value?.[REF] !== undefined) {
        error = new LuaError('(error object is not a string)', traceback);
        error.value = value;
      } else {
        error = value; // a JavaScript value that went through Lua
      }
    },

    op(code, a, b, c) {
      this.failed = false;
      try {
        switch (code) {
          case 0: // promise:next(f) is promise.then(f): `then` is a Lua keyword
            if (b === 'next' && !('next' in a) && typeof a.then === 'function') b = 'then';
            return a[b];
          case 1: a[b] = c; return undefined;
          case 2: return Reflect.apply(a, b, c);
          case 3: return Reflect.construct(a, c);
          case 4: return String(a);
          case 5: return typeof a;
          case 6: return a instanceof b;
        }
      } catch (e) {
        this.failed = true;
        return e instanceof LuaError ? e.message : e;
      }
    },

    ready() {
      Module.global = Module.exec('return _G');
      lua.get = Module.exec('return function(t, k) return t[k] end');
      lua.set = Module.exec('return function(t, k, v) t[k] = v end');
      lua.tostring = Module.exec('return tostring');
      lua.execAsync = Module.exec(`local js = require "js"
        return function(code, name)
          local f, err = load(code, name)
          if not f then error(err, 0) end
          return js.async(f)()
        end`);
    },
  };

  Module.exec = (code, name = '=exec') => {
    if (closed) throw new Error('luajs: the runtime is closed');
    return check(Module.luajs_exec(code, name));
  };
  Module.eval = (expr) => Module.exec('return ' + expr, '=eval');
  // runs the code in a coroutine (js.await works in it); a Promise of its result
  Module.execAsync = async (code, name = '=exec') => lua.execAsync(code, name);
  Module.isLua = (v) => v?.[REF] !== undefined;
  // after close() Lua functions called from JavaScript do nothing (timers,
  // listeners of the old runtime fall silent); the thread workers are stopped
  Module.close = () => {
    closed = true;
    if (typeof PThread !== 'undefined') PThread.terminateAllThreads();
  };
  Module.LuaError = LuaError;
  Module.LuaRef = LuaRef;
}
