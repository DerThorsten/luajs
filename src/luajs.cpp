// luajs: Lua in the browser with a two-way Lua <-> JavaScript bridge.
// The JavaScript half is src/luajs_api.js (Module.__luajs, called H() here).
//
// Threads: the Lua state and every JavaScript value belong to the thread that
// started the runtime (the page's main thread). The bridge refuses to work
// from another thread instead of crashing.
#include <dlfcn.h>
#include <pthread.h>
#include <new>
#include <string>

#include <emscripten/bind.h>
#include <emscripten/val.h>
#include <lua.hpp>

using emscripten::val;

namespace {

lua_State* g_main = nullptr;
pthread_t g_owner;  // the thread of the Lua state
// the state (main or coroutine) that is inside a call to JavaScript right now:
// JavaScript calling back into Lua runs on it
lua_State* g_cur = nullptr;
int g_live = 0;  // JavaScript references held by Lua
const char* const MT = "luajs.val";
const char* const TRACEBACK = "luajs.traceback";
const char* const WRONG_THREAD = "luajs: the Lua state and JavaScript are only usable from the thread that started the runtime";

enum Op { GET, SET, CALL, NEW, TOSTRING, TYPEOF, INSTANCEOF };

// A JavaScript value in Lua (full userdata). `self`: the object a function
// was read from, its `this` when called.
struct JsRef {
    val v;
    val self;
};

val& H() {
    static val h = val::module_property("__luajs");
    return h;
}

bool on_owner() { return pthread_equal(pthread_self(), g_owner); }

void guard(lua_State* L) {
    if (!on_owner()) {
        luaL_error(L, "%s", WRONG_THREAD);
    }
}

lua_State* current() { return g_cur ? g_cur : g_main; }

val to_js(lua_State* L, int i) {
    int type = lua_type(L, i);
    switch (type) {
    case LUA_TNONE:
    case LUA_TNIL:
        return val::undefined();
    case LUA_TBOOLEAN:
        return val(static_cast<bool>(lua_toboolean(L, i)));
    case LUA_TNUMBER:
        return val(lua_tonumber(L, i));
    case LUA_TSTRING: {
        size_t n;
        const char* s = lua_tolstring(L, i, &n);
        return val(std::string(s, n));
    }
    case LUA_TUSERDATA:
        if (auto* r = static_cast<JsRef*>(luaL_testudata(L, i, MT))) {
            return r->v;
        }
        [[fallthrough]];
    default: {  // by reference: a JavaScript function or a LuaRef
        lua_pushvalue(L, i);
        int ref = luaL_ref(L, LUA_REGISTRYINDEX);
        return H().call<val>("wrap", ref, type == LUA_TFUNCTION);
    }
    }
}

void push(lua_State* L, const val& v, const val* self = nullptr) {
    int kind = H().call<int>("kind", v);
    switch (kind) {
    case 0:
        lua_pushnil(L);
        return;
    case 1:
        lua_pushboolean(L, v.as<bool>());
        return;
    case 2:
        lua_pushinteger(L, static_cast<lua_Integer>(v.as<double>()));
        return;
    case 3:
        lua_pushnumber(L, v.as<double>());
        return;
    case 4: {
        std::string s = v.as<std::string>();
        lua_pushlstring(L, s.data(), s.size());
        return;
    }
    case 5:  // a Lua value that comes back
        lua_rawgeti(L, LUA_REGISTRYINDEX, H().call<int>("refOf", v));
        return;
    default:  // 6: object, 7: function
        new (lua_newuserdatauv(L, sizeof(JsRef), 0)) JsRef{v, kind == 7 && self ? *self : val::undefined()};
        luaL_setmetatable(L, MT);
        g_live++;
    }
}

// One operation in JavaScript. On failure the result is what was thrown.
val op(lua_State* L, Op code, const val& a, const val& b, const val& c, bool& failed) {
    lua_State* prev = g_cur;
    g_cur = L;
    val r = H().call<val>("op", static_cast<int>(code), a, b, c);
    g_cur = prev;
    failed = H()["failed"].as<bool>();
    return r;
}

val args_from(lua_State* L, int first) {
    val args = val::array();
    for (int i = first, n = lua_gettop(L); i <= n; i++) {
        args.call<void>("push", to_js(L, i));
    }
    return args;
}

JsRef* check(lua_State* L, int i) {
    guard(L);
    return static_cast<JsRef*>(luaL_checkudata(L, i, MT));
}

// In all functions below the JavaScript values live in an inner scope, so that
// lua_error (a longjmp) is only called when they are gone.

int l_index(lua_State* L) {
    bool failed;
    {
        JsRef* r = check(L, 1);
        val res = op(L, GET, r->v, to_js(L, 2), val::undefined(), failed);
        push(L, res, &r->v);
    }
    return failed ? lua_error(L) : 1;
}

int l_newindex(lua_State* L) {
    bool failed;
    {
        JsRef* r = check(L, 1);
        val res = op(L, SET, r->v, to_js(L, 2), to_js(L, 3), failed);
        if (failed) {
            push(L, res);
        }
    }
    return failed ? lua_error(L) : 0;
}

// f(...) with this = the object f was read from; obj:f(...) is the same call
// (the first argument is dropped when it is that object)
int l_call(lua_State* L) {
    bool failed;
    {
        JsRef* r = check(L, 1);
        int first = 2;
        if (!r->self.isUndefined()) {
            auto* a = static_cast<JsRef*>(luaL_testudata(L, 2, MT));
            if (a && a->v.strictlyEquals(r->self)) {
                first = 3;
            }
        }
        val res = op(L, CALL, r->v, r->self, args_from(L, first), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

int l_tostring(lua_State* L) {
    bool failed;
    {
        val res = op(L, TOSTRING, check(L, 1)->v, val::undefined(), val::undefined(), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

int l_len(lua_State* L) {
    bool failed;
    {
        val res = op(L, GET, check(L, 1)->v, val("length"), val::undefined(), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

int l_eq(lua_State* L) {
    auto* a = static_cast<JsRef*>(luaL_testudata(L, 1, MT));
    auto* b = static_cast<JsRef*>(luaL_testudata(L, 2, MT));
    lua_pushboolean(L, a && b && a->v.strictlyEquals(b->v));
    return 1;
}

int l_gc(lua_State* L) {
    static_cast<JsRef*>(lua_touserdata(L, 1))->~JsRef();
    g_live--;
    return 0;
}

// js.new(Constructor, ...)
int js_new(lua_State* L) {
    bool failed;
    {
        val res = op(L, NEW, check(L, 1)->v, val::undefined(), args_from(L, 2), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

// js.call(f, this, ...)
int js_call(lua_State* L) {
    bool failed;
    {
        val res = op(L, CALL, check(L, 1)->v, to_js(L, 2), args_from(L, 3), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

int js_typeof(lua_State* L) {
    guard(L);
    bool failed;
    {
        val res = op(L, TYPEOF, to_js(L, 1), val::undefined(), val::undefined(), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

int js_instanceof(lua_State* L) {
    guard(L);
    bool failed;
    {
        val res = op(L, INSTANCEOF, to_js(L, 1), to_js(L, 2), val::undefined(), failed);
        push(L, res);
    }
    return failed ? lua_error(L) : 1;
}

// A copy of a table (and the tables in it) as a JavaScript object or array.
// mode 0: an array if the table has a sequence part, else an object.
val table_to_js(lua_State* L, int i, int mode) {
    i = lua_absindex(L, i);
    lua_Integer len = static_cast<lua_Integer>(lua_rawlen(L, i));
    auto convert = [L]() { return lua_istable(L, -1) ? table_to_js(L, -1, 0) : to_js(L, -1); };
    if (mode == 2 || (mode == 0 && len > 0)) {
        val out = val::array();
        for (lua_Integer k = 1; k <= len; k++) {
            lua_rawgeti(L, i, k);
            out.call<void>("push", convert());
            lua_pop(L, 1);
        }
        return out;
    }
    val out = val::object();
    lua_pushnil(L);
    while (lua_next(L, i)) {
        if (lua_type(L, -2) == LUA_TSTRING) {
            out.set(std::string(lua_tostring(L, -2)), convert());
        } else if (lua_type(L, -2) == LUA_TNUMBER) {
            out.set(lua_tonumber(L, -2), convert());
        }
        lua_pop(L, 1);
    }
    return out;
}

int js_object(lua_State* L) {
    guard(L);
    luaL_checktype(L, 1, LUA_TTABLE);
    push(L, table_to_js(L, 1, 1));
    return 1;
}

int js_array(lua_State* L) {
    guard(L);
    luaL_checktype(L, 1, LUA_TTABLE);
    push(L, table_to_js(L, 1, 2));
    return 1;
}

int js_refcount(lua_State* L) {
    lua_pushinteger(L, g_live);
    return 1;
}

// js._thread_test(n): n * 2, computed in a new thread (for the tests)
int js_thread_test(lua_State* L) {
    lua_Integer n = luaL_checkinteger(L, 1);
#ifdef __EMSCRIPTEN_PTHREADS__
    pthread_t thread;
    auto twice = [](void* p) -> void* {
        auto* value = static_cast<lua_Integer*>(p);
        *value = pthread_equal(pthread_self(), g_owner) ? -1 : *value * 2;
        return nullptr;
    };
    if (pthread_create(&thread, nullptr, twice, &n) != 0) {
        return luaL_error(L, "cannot start a thread");
    }
    pthread_join(thread, nullptr);
    lua_pushinteger(L, n);
    return 1;
#else
    return luaL_error(L, "luajs was built without threads (%d)", static_cast<int>(n));
#endif
}

// package.searchers entry for C modules: side modules (.so) found on
// package.cpath. (The one of lua-static is built without dlopen.)
int c_searcher(lua_State* L) {
    const char* name = luaL_checkstring(L, 1);
    lua_getglobal(L, "package");
    lua_getfield(L, -1, "searchpath");
    lua_pushvalue(L, 1);
    lua_getfield(L, -3, "cpath");
    lua_call(L, 2, 2);
    if (lua_isnil(L, -2)) {
        return 1;  // the message: where it was looked for
    }
    const char* path = lua_tostring(L, -2);
    void* lib = dlopen(path, RTLD_NOW | RTLD_GLOBAL);
    if (!lib) {
        return luaL_error(L, "error loading module '%s' from file '%s':\n\t%s", name, path, dlerror());
    }
    const char* symbol = lua_pushfstring(L, "luaopen_%s", luaL_gsub(L, name, ".", "_"));
    auto f = reinterpret_cast<lua_CFunction>(dlsym(lib, symbol));
    if (!f) {
        return luaL_error(L, "error loading module '%s' from file '%s':\n\tno function %s", name, path, symbol);
    }
    lua_pushcfunction(L, f);
    lua_pushstring(L, path);
    return 2;
}

// the part of the js module written in Lua; arguments: js, c_searcher, LuaError
const char* const LUA_PART = R"lua(
local js, c_searcher, LuaError = ...

package.path = "/share/lua/5.5/?.lua;/share/lua/5.5/?/init.lua;./?.lua;./?/init.lua"
package.cpath = "/lib/lua/5.5/?.so;./?.so"
package.searchers[3] = c_searcher
package.searchers[4] = nil

local rejects = setmetatable({}, { __mode = "k" })

local function step(co, ...)
    local ok, err = coroutine.resume(co, ...)
    if not ok then
        if type(err) == "string" then err = js.new(LuaError, err, debug.traceback(co)) end
        rejects[co](err)
    end
end

-- js.async(f): a function that runs f in a coroutine and returns a Promise
function js.async(f)
    return function(...)
        local args = table.pack(...)
        return js.new(js.global.Promise, function(resolve, reject)
            local co = coroutine.create(function()
                resolve(f(table.unpack(args, 1, args.n)))
            end)
            rejects[co] = reject
            step(co)
        end)
    end
end

-- js.await(promise): the value of the promise, or its rejection as an error.
-- Only where Lua can yield: inside js.async / execAsync.
function js.await(promise)
    local co, main = coroutine.running()
    if main then
        error("js.await: cannot wait here, only inside js.async(function) or code run with execAsync", 2)
    end
    promise = js.global.Promise:resolve(promise)
    promise["then"](promise,
        function(value) step(co, true, value) end,
        function(err) step(co, false, err) end)
    local ok, value = coroutine.yield()
    if not ok then error(value, 0) end
    return value
end

-- js.sleep(ms): a Promise that resolves after ms milliseconds
function js.sleep(ms)
    return js.new(js.global.Promise, function(resolve)
        js.global.setTimeout(resolve, ms)
    end)
end
)lua";

int luaopen_js(lua_State* L) {
    static const luaL_Reg meta[] = {
        {"__index", l_index}, {"__newindex", l_newindex}, {"__call", l_call}, {"__tostring", l_tostring},
        {"__len", l_len},     {"__eq", l_eq},             {"__gc", l_gc},     {nullptr, nullptr},
    };
    static const luaL_Reg funcs[] = {
        {"new", js_new},           {"call", js_call},
        {"typeof", js_typeof},     {"instanceof", js_instanceof},
        {"object", js_object},     {"array", js_array},
        {"refcount", js_refcount}, {"_thread_test", js_thread_test},
        {nullptr, nullptr},
    };
    luaL_newmetatable(L, MT);
    luaL_setfuncs(L, meta, 0);
    lua_pop(L, 1);

    luaL_newlib(L, funcs);
    push(L, val::global());
    lua_setfield(L, -2, "global");
    new (lua_newuserdatauv(L, sizeof(JsRef), 0)) JsRef{val::null(), val::undefined()};
    luaL_setmetatable(L, MT);
    g_live++;
    lua_setfield(L, -2, "null");
#ifdef __EMSCRIPTEN_PTHREADS__
    lua_pushboolean(L, 1);
#else
    lua_pushboolean(L, 0);
#endif
    lua_setfield(L, -2, "threads");

    if (luaL_loadstring(L, LUA_PART) != LUA_OK) {
        return lua_error(L);
    }
    lua_pushvalue(L, -2);
    lua_pushcfunction(L, c_searcher);
    push(L, val::module_property("LuaError"));
    lua_call(L, 3, 0);
    return 1;
}

// ---- JavaScript -> Lua ----

// message handler: keeps the error value, puts the traceback aside
int msgh(lua_State* L) {
    luaL_traceback(L, L, nullptr, 1);
    lua_setfield(L, LUA_REGISTRYINDEX, TRACEBACK);
    return 1;
}

// Stack: [base + 1] msgh, [base + 2] the function, then nargs arguments.
// Returns the first result; an error is handed to JavaScript, which throws it.
val run(lua_State* L, int nargs, int base) {
    val out = val::undefined();
    if (lua_pcall(L, nargs, LUA_MULTRET, base + 1) != LUA_OK) {
        lua_getfield(L, LUA_REGISTRYINDEX, TRACEBACK);
        H().call<void>("fail", to_js(L, -2), to_js(L, -1));
    } else if (lua_gettop(L) > base + 1) {
        out = to_js(L, base + 2);
    }
    lua_settop(L, base);
    return out;
}

// called from JavaScript on another thread (its own module object there)
val wrong_thread() {
    val::module_property("__luajs").call<void>("fail", val(std::string(WRONG_THREAD)), val(""));
    return val::undefined();
}

val luajs_exec(const std::string& code, const std::string& name) {
    if (!on_owner()) {
        return wrong_thread();
    }
    lua_State* L = current();
    int base = lua_gettop(L);
    lua_pushcfunction(L, msgh);
    if (luaL_loadbuffer(L, code.data(), code.size(), name.c_str()) != LUA_OK) {
        H().call<void>("fail", to_js(L, -1), val(""));
        lua_settop(L, base);
        return val::undefined();
    }
    return run(L, 0, base);
}

val luajs_call(int ref, val args) {
    if (!on_owner()) {
        return wrong_thread();
    }
    lua_State* L = current();
    int base = lua_gettop(L);
    int n = args["length"].as<int>();
    lua_checkstack(L, n + 4);
    lua_pushcfunction(L, msgh);
    lua_rawgeti(L, LUA_REGISTRYINDEX, ref);
    for (int i = 0; i < n; i++) {
        push(L, args[i]);
    }
    return run(L, n, base);
}

val luajs_tojs(int ref) {
    if (!on_owner()) {
        return wrong_thread();
    }
    lua_State* L = current();
    lua_rawgeti(L, LUA_REGISTRYINDEX, ref);
    val out = lua_istable(L, -1) ? table_to_js(L, -1, 0) : to_js(L, -1);
    lua_pop(L, 1);
    return out;
}

void luajs_unref(int ref) {
    if (on_owner()) {
        luaL_unref(g_main, LUA_REGISTRYINDEX, ref);
    }
}

}  // namespace

EMSCRIPTEN_BINDINGS(luajs) {
    emscripten::function("luajs_exec", &luajs_exec);
    emscripten::function("luajs_call", &luajs_call);
    emscripten::function("luajs_tojs", &luajs_tojs);
    emscripten::function("luajs_unref", &luajs_unref);
}

int main() {
    g_owner = pthread_self();
    lua_State* L = g_main = luaL_newstate();
    luaL_openlibs(L);
    luaL_requiref(L, "js", luaopen_js, 1);
    lua_pop(L, 1);
    H().call<void>("ready");
    return 0;
}
