#!/bin/bash
# build.sh <prefix with lua-static> <out dir>
#
# Writes <out dir>/luajs.js + luajs.wasm, or with a threads compiler
# (emscripten-mt: EM_FORGE_THREADS=1) <out dir>/luajs.mt.js + luajs.mt.wasm,
# and the loader <out dir>/index.js.
# Needs an activated emscripten (pixi: the environments default / mt; a recipe:
# the compiler package), which sets -fPIC, wasm exceptions / longjmp and, for
# threads, -pthread in EMCC_CFLAGS.
set -eu
PREFIX=$1
OUT=$2
cd "$(dirname "$0")"
mkdir -p "$OUT"

NAME=luajs
FLAGS=""
if [[ "${EM_FORGE_THREADS:-0}" == "1" ]]; then
    NAME=luajs.mt
    # Workers that exist before Lua starts: a thread that is waited for at once
    # (pthread_join on the main thread) needs one. 4, or what the page asks for
    # (createLuaJs({threads: true, pthreadPoolSize: 8})). More threads at the
    # same time fail to start instead of hanging.
    FLAGS="-sPTHREAD_POOL_SIZE=Module.pthreadPoolSize??4 -sPTHREAD_POOL_SIZE_STRICT=2"
fi

# A main module: everything is exported, so that Lua C modules built as side
# modules can be loaded (require). liblua goes in whole for the same reason.
em++ src/luajs.cpp -o "$OUT/$NAME.js" -std=c++20 -O2 \
    -I"$PREFIX/include" \
    -Wl,--whole-archive "$PREFIX/lib/liblua.a" -Wl,--no-whole-archive \
    -lembind --pre-js src/luajs_api.js \
    -sMAIN_MODULE=1 \
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createLuaJs \
    -sENVIRONMENT=web,worker,node \
    -sALLOW_MEMORY_GROWTH=1 \
    -sFORCE_FILESYSTEM=1 \
    -sEXPORTED_RUNTIME_METHODS=FS,LDSO,promiseMap,stringToNewUTF8,wasmExports,addRunDependency,removeRunDependency \
    $FLAGS

cp src/index.js src/install.js "$OUT/"

# a tiny Lua C module as a side module, for the tests
if [ -n "${LUAJS_TEST_MODULE:-}" ]; then
    mkdir -p "$(dirname "$LUAJS_TEST_MODULE")"
    emcc tests/cmod.c -o "$LUAJS_TEST_MODULE" -O2 -sSIDE_MODULE=1 -I"$PREFIX/include"
fi
