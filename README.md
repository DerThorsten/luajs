# luajs

Lua in the browser with a two-way Lua <-> JavaScript bridge: what
[pyjs](https://github.com/emscripten-forge/pyjs) is for Python, built from the
[emscripten-forge](https://emscripten-forge.org) packages, usable from a plain
HTML page without Jupyter.

**Live demo: <https://derthorsten.github.io/luajs/>** (a Lua editor next to a
canvas).

[![the demo](demo/screenshot.png)](https://derthorsten.github.io/luajs/)

```html
<canvas id="canvas" width="300" height="200"></canvas>
<script type="module">
  import createLuaJs from './dist/index.js';
  const lua = await createLuaJs();
  lua.exec(`
    local ctx = js.global.document:getElementById("canvas"):getContext("2d")
    ctx.fillStyle = "tomato"
    ctx:fillRect(20, 20, 120, 80)
    js.global:requestAnimationFrame(function(time) print("a frame at", time) end)
  `);
  console.log(lua.eval('1 + 1'), lua.global.get('math').get('pi'));
</script>
```

Lua 5.5.1 (`lua-static` of the channel `emscripten-forge/7x-experimental`,
emscripten 7.0.5), one C++ file (embind) and one JavaScript file, linked as a
main module (`dist/luajs.js` + `luajs.wasm`, 0.6 + 0.4 MB) and a second time
with threads (`dist/luajs.mt.js`).

## JavaScript API

| | |
|---|---|
| `await createLuaJs(options)` | the runtime. `threads: true`: the threads build (needs a cross-origin isolated page, otherwise an error that says so); `pthreadPoolSize` (4); `print`, `printErr`, `locateFile`, ...: emscripten module options |
| `lua.exec(code, name?)` | runs a chunk, returns its first result |
| `lua.eval(expr)` | the value of an expression |
| `await lua.execAsync(code, name?)` | runs a chunk in a coroutine, so `js.await` works in it; resolves with its result when it is done |
| `lua.global` | the table `_G`: `lua.global.get(name)`, `lua.global.set(name, value)` |
| `LuaRef` | a Lua table (userdata, coroutine) in JavaScript, by reference: `get(key)`, `set(key, value)`, `toJs()` (a copy as object / array), `toString()` |
| Lua functions | are JavaScript functions (first result is returned, `this` is ignored) |
| `lua.LuaError` | a Lua error: `message`, `traceback`; `value` if the error is not a string |
| `lua.close()` | Lua functions called from JavaScript do nothing from now on (timers, listeners of this runtime fall silent); thread workers are stopped |
| `lua.FS` | emscripten's file system (`/share/lua/5.5/?.lua`, `/lib/lua/5.5/?.so` are on the path) |
| `await lua.install(specs, {channels, log})` | installs conda packages into the running Lua (see "Packages at run time"); `lua.installed`: what was installed |
| `lua.threads`, `lua.isLua(value)` | the flavor; whether a value is a Lua function / `LuaRef` |

## Lua API: the module `js` (a global)

| | |
|---|---|
| `js.global` | the JavaScript global object |
| `obj.name`, `obj.name = v`, `obj[0]` | properties; indexes are JavaScript's (from 0) |
| `obj:method(a)`, `obj.method(a)` | both call with `this = obj`: a function read from an object stays bound to it (`local log = console.log; log("x")` works). If the first argument is the object itself it is taken as the `:` and dropped; use `js.call` for that rare case |
| `js.call(f, this, ...)` | a call with an explicit `this` |
| `js.new(Constructor, ...)` | `new Constructor(...)` |
| `js.object{...}`, `js.array{...}` | a copy of a table (and the tables in it) as object / array |
| `js.null` | JavaScript's `null` (`null` and `undefined` arrive as `nil`) |
| `tostring(v)`, `#v`, `a == b` | `String(v)`, `v.length`, `===` |
| `js.typeof(v)`, `js.instanceof(v, C)` | |
| `promise:next(f, g)` | `promise.then(f, g)` (`then` is a Lua keyword) |
| `js.await(promise)` | the value of a promise, or its rejection as an error. Inside `execAsync` or `js.async` |
| `js.async(f)` | a function that runs `f` in a coroutine and returns a Promise |
| `js.sleep(ms)` | a Promise: `js.await(js.sleep(16))` |
| `js.threads`, `js.refcount()` | threads build?; number of JavaScript references Lua holds |

Values: numbers, strings (UTF-8), booleans and nil are converted (a JavaScript
number without a fraction is a Lua integer). JavaScript objects and functions
are userdata in Lua and released when Lua collects them. Lua functions passed
to JavaScript are JavaScript functions, Lua tables are `LuaRef`s, both released
when JavaScript collects them; they are the same Lua value again when they
come back. A JavaScript exception is a Lua error (the error value is the
JavaScript object: `err.message`; `pcall` catches it), a Lua error is a
`LuaError` in JavaScript.

### Waiting for promises

`js.await` uses Lua coroutines: `execAsync` and `js.async` run the code in a
coroutine, `js.await` yields it and the promise resumes it. That needs nothing
from the browser (no JSPI, no asyncify), and `pcall` around an await works. It
cannot wait where Lua cannot yield: outside a coroutine (`js.await: cannot wait
here ...`) or inside a Lua callback that JavaScript called synchronously
(`attempt to yield across a C-call boundary`).

### Threads

A Lua state is not thread-safe, and JavaScript values belong to the thread that
made them: the state lives on the thread that started the runtime (the page's
main thread, where the DOM is), and the bridge refuses to work from another
thread. The threads build is for C code that uses threads (C modules). It
starts `pthreadPoolSize` workers with the runtime; a thread beyond that fails
to start instead of hanging. The page must be cross-origin isolated
(`Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Embedder-Policy:
require-corp`); `pixi run serve` sends these headers, GitHub Pages cannot, so
the live demo runs the plain build (`?threads=1` there says so in the status
line).

### C modules

`require` loads Lua C modules built as side modules (`-sSIDE_MODULE=1`) from
`package.cpath` (`/lib/lua/5.5/?.so`); `tests/cmod.c` is one. They are loaded
synchronously, which browsers allow on the main thread only for small files.

## Packages at run time

```js
await lua.install(['lua-greeting'], { channels, log: console.log });
lua.eval('require("greeting").greet("lua")');
```

`lua.install` gives the work to [mambajs](https://github.com/emscripten-forge/mambajs)
(0.26.0, bundled into `dist/mambajs.js` + `dist/unpack.wasm` by `pixi run
mambajs` and loaded on the first call): it solves the specs against the
channels (default: `emscripten-forge/7x-experimental` and `conda-forge`),
downloads the packages and unpacks them into the file system, whose root is the
conda prefix: `share/lua/5.5/*.lua` and `lib/lua/5.5/*.so` of a package are
where `require` looks. `src/install.js` (the same file in rjs and cppjs) adds
what mambajs does not do: `emscripten-abi` is pinned to the flavor of the
runtime (a runtime with threads gets packages built with threads), and the
shared libraries of the new packages are loaded right away, asynchronously,
so `require` of a large C module also works on a browser's main thread.

It returns the packages it installed (`[{name, version, build, size,
seconds}]`) and rejects with the solver's message if the specs cannot be
solved.

**The conda channels have no Lua modules for emscripten yet** (emscripten-forge
has `lua-static` only, and there is no `lua` package that the Lua packages of
conda-forge could depend on). So the tests and the demo (the example
"Packages: a module from a conda package") install two test packages that
`pixi run build` writes into `channel/` (`tests/make_channel.py`): the noarch
`lua-greeting` (a Lua module) which depends on `lua-cmod` (the C module of
`tests/cmod.c`, one build per flavor, depending on `emscripten-abi` as
emscripten-forge packages do); `emscripten-abi` itself comes from the real
channel. Real packages would need recipes that install into `share/lua/5.5`
and `lib/lua/5.5` and are built as side modules against `lua-static`'s headers.

## Build, test, demo

```sh
pixi run build      # dist/: luajs.{js,wasm}, luajs.mt.{js,wasm}, index.js
pixi run test       # node smoke test, test pages (both flavors) and the demo in headless chromium
pixi run serve      # http://127.0.0.1:8123/demo/index.html   (?threads=1: the threads build)
pixi run npm-pack   # what the npm package would contain
pixi run recipe     # the conda packages of recipe/ (both flavors, wasm32) into output/, with their tests
```

`demo/index.html` is one file without a build step; the constant `RUNTIME_URL`
at its top says where the runtime comes from. `tests/test.html?topic=...` are
the test pages (`tests/topics/`). `recipe/` is a draft conda recipe for the
emscripten-forge recipes repo. The workflow `.github/workflows/pages.yaml`
builds, runs the tests and publishes `demo/` + `dist/` + `channel/` to GitHub Pages on
every push to main.

## Not there yet

- Not on npm and not on the channel (the `package.json` and `recipe/` are
  ready for it).
- A Lua function passed to JavaScript twice is two JavaScript functions, so
  `removeEventListener` cannot find it.
- A Lua function that JavaScript holds and that holds that JavaScript object
  is a cycle neither collector can free.
- Only the first result of a Lua function reaches JavaScript; Lua integers
  beyond 2^53 lose precision; strings must be UTF-8 (no binary data).
- No second Lua state on a worker thread; no JSPI (await is coroutines only).
- No Lua modules on the conda channels yet (`lua.install` is tested with test
  packages); wasm64 is not built or tested here (the recipe would build it).

## License

MIT, see `LICENSE`.
