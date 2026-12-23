// A Lua C module, built as a side module: require("cmod").add(1, 2)
#include <lauxlib.h>
#include <lua.h>

static int add(lua_State* L) {
    lua_pushinteger(L, luaL_checkinteger(L, 1) + luaL_checkinteger(L, 2));
    return 1;
}

int luaopen_cmod(lua_State* L) {
    lua_newtable(L);
    lua_pushcfunction(L, add);
    lua_setfield(L, -2, "add");
    return 1;
}
