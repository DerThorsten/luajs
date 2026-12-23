"""Make a small conda channel with two test packages.

    python tests/make_channel.py <out dir>

The conda channels have no Lua modules yet (emscripten-forge has `lua-static`
only), so the tests of `lua.install` and the demo take theirs from here:

- lua-greeting (noarch): share/lua/5.5/greeting.lua, a Lua module. It needs
- lua-cmod (emscripten-wasm32): lib/lua/5.5/cmod.so, the C module of
  tests/cmod.c as a side module, in one build per ABI flavor, as the packages
  of emscripten-forge (it depends on `emscripten-abi` of its flavor).

Needs tests/build/cmod.so and cmod.mt.so (`pixi run build`).
"""

import hashlib
import io
import json
import sys
import tarfile
from pathlib import Path

HERE = Path(__file__).parent
GREETING = """-- a test module of luajs (the conda package lua-greeting)
local cmod = require "cmod"
return {
  greet = function(name) return "hello " .. name end,
  add = cmod.add,
}
"""


def package(folder, name, build, depends, files, **more):
    """Writes <name>-1.0-<build>.tar.bz2 into the folder; returns (file name, its record for repodata.json)."""
    index = {"name": name, "version": "1.0", "build": build, "build_number": 0, "depends": depends, "license": "MIT",
             "subdir": folder.name, **more}
    paths = [{"_path": path, "path_type": "hardlink", "sha256": hashlib.sha256(data).hexdigest(), "size_in_bytes": len(data)}
             for path, data in files.items()]
    info = {"info/index.json": json.dumps(index).encode(), "info/paths.json": json.dumps({"paths": paths, "paths_version": 1}).encode()}
    archive = io.BytesIO()
    with tarfile.open(fileobj=archive, mode="w:bz2") as tar:
        for path, data in {**info, **files}.items():
            entry = tarfile.TarInfo(path)
            entry.size = len(data)
            tar.addfile(entry, io.BytesIO(data))
    data = archive.getvalue()
    file = f"{name}-1.0-{build}.tar.bz2"
    (folder / file).write_bytes(data)
    return file, {**index, "md5": hashlib.md5(data).hexdigest(), "sha256": hashlib.sha256(data).hexdigest(), "size": len(data)}


def main():
    out = Path(sys.argv[1])
    subdirs = {
        "noarch": lambda folder: [package(folder, "lua-greeting", "0", ["lua-cmod"], {"share/lua/5.5/greeting.lua": GREETING.encode()}, noarch="generic")],
        "emscripten-wasm32": lambda folder: [
            package(folder, "lua-cmod", f"{flavor}_0", [f"emscripten-abi * {flavor}_*"], {"lib/lua/5.5/cmod.so": (HERE / "build" / lib).read_bytes()})
            for flavor, lib in (("nothreads", "cmod.so"), ("pthreads", "cmod.mt.so"))
        ],
    }
    for subdir, packages in subdirs.items():
        folder = out / subdir
        folder.mkdir(parents=True, exist_ok=True)
        repodata = {"info": {"subdir": subdir}, "packages": dict(packages(folder)), "packages.conda": {}, "repodata_version": 1}
        (folder / "repodata.json").write_text(json.dumps(repodata, indent=1))
        print(f"{folder}: {', '.join(repodata['packages'])}")


if __name__ == "__main__":
    main()
