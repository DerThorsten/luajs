// The loader: createLuaJs(options) -> the runtime.
//   threads: true     the threads build (luajs.mt.js); needs a cross-origin
//                     isolated page (COOP / COEP headers)
//   pthreadPoolSize   threads build: workers started with the runtime (4)
//   anything else     goes to the emscripten module (print, printErr, locateFile, ...)
import { createInstall } from './install.js';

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
  // lua.install(specs, {channels, log}): conda packages (Lua modules in
  // share/lua/5.x, C modules in lib/lua/5.x) with what they need into the
  // file system, so that `require` finds them. See install.js.
  lua.installed = [];
  lua.install = createInstall({ module: lua, threads, installed: lua.installed, mambajs: new URL('./mambajs.js', import.meta.url).href });
  return lua;
}

export { createLuaJs };
