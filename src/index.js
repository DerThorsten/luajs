// The loader: createLuaJs(options) -> the runtime.
//   threads: true     the threads build (luajs.mt.js); needs a cross-origin
//                     isolated page (COOP / COEP headers)
//   pthreadPoolSize   threads build: workers started with the runtime (4)
//   anything else     goes to the emscripten module (print, printErr, locateFile, ...)
export default async function createLuaJs(options = {}) {
  const { threads = false, ...moduleOptions } = options;
  if (threads && (typeof SharedArrayBuffer === 'undefined' || globalThis.crossOriginIsolated === false)) {
    throw new Error(
      'luajs: threads need a cross-origin isolated page (SharedArrayBuffer). Serve it with the headers ' +
        '"Cross-Origin-Opener-Policy: same-origin" and "Cross-Origin-Embedder-Policy: require-corp", ' +
        'or use createLuaJs({threads: false}).'
    );
  }
  const { default: create } = await (threads ? import('./luajs.mt.js') : import('./luajs.js'));
  const lua = await create(moduleOptions);
  lua.threads = threads;
  return lua;
}

export { createLuaJs };
