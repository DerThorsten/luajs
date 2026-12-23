// values on both sides
export default {
  'Lua values arrive in JavaScript'(lua, t) {
    t.eq(lua.eval('1 + 1'), 2);
    t.eq(lua.eval('1.5'), 1.5);
    t.eq(lua.eval('"hello"'), 'hello');
    t.eq(lua.eval('"gr\u00fc\u00dfe \u2603 \u{1F600}"'), 'gr\u00fc\u00dfe \u2603 \u{1F600}');
    t.eq(lua.eval('true'), true);
    t.eq(lua.eval('false'), false);
    t.ok(lua.eval('nil') === undefined);
    t.ok(lua.exec('x = 1') === undefined);
    t.eq(lua.exec('return 1, 2, 3'), 1, 'first result only');
  },

  'JavaScript values arrive in Lua'(lua, t) {
    const g = lua.global;
    g.set('i', 42);
    g.set('f', 1.5);
    g.set('s', 'gr\u00fc\u00dfe \u2603');
    g.set('b', true);
    g.set('n', null);
    g.set('u', undefined);
    g.set('o', { a: 1 });
    t.eq(lua.eval('math.type(i)'), 'integer');
    t.eq(lua.eval('math.type(f)'), 'float');
    t.eq(lua.eval('s == "gr\u00fc\u00dfe \u2603" and #s'), 11);
    t.eq(lua.eval('b == true'), true);
    t.eq(lua.eval('n == nil and u == nil'), true);
    t.eq(lua.eval('type(o)'), 'userdata');
    t.eq(lua.eval('o.a'), 1);
    t.eq(g.get('i'), 42);
    t.ok(g.get('o') === g.get('o'), 'the same JavaScript object comes back');
  },

  'properties, methods, constructors'(lua, t) {
    const point = { x: 1, y: 2, sum() { return this.x + this.y; }, add(n) { return this.x + this.y + n; } };
    lua.global.set('point', point);
    lua.exec('point.x = 10; point.z = "new"');
    t.eq(point.x, 10);
    t.eq(point.z, 'new');
    t.eq(lua.eval('point:sum()'), 12, 'obj:method()');
    t.eq(lua.eval('point.sum()'), 12, 'obj.method() has the object as this too');
    t.eq(lua.eval('point:add(5)'), 17);
    t.eq(lua.eval('point.add(5)'), 17);
    t.eq(lua.exec('local add = point.add; return add(1)'), 13, 'a method stays bound');
    t.eq(lua.eval('js.call(point.sum, js.object{x = 100, y = 1})'), 101, 'js.call with another this');
    t.eq(lua.eval('point.missing == nil'), true);
    t.eq(lua.eval('js.global.Math.max(3, 9, 4)'), 9);
    t.eq(lua.eval('js.new(js.global.Date, 2020, 0, 15):getFullYear()'), 2020);
    t.eq(lua.exec('local m = js.new(js.global.Map); m:set("k", 7); return m:get("k") + m.size'), 8);
  },

  'tables to objects and arrays'(lua, t) {
    t.eq(lua.eval('js.global.JSON:stringify(js.object{a = 1, b = {c = "x"}, list = {1, 2, 3}})').length, 36);
    t.eq(JSON.parse(lua.eval('js.global.JSON:stringify(js.object{a = 1, b = {c = "x"}, list = {1, 2, 3}})')),
      { a: 1, b: { c: 'x' }, list: [1, 2, 3] });
    t.eq(lua.eval('js.global.JSON:stringify(js.array{1, "two", {3}})'), '[1,"two",[3]]');
    t.eq(lua.eval('js.global.Array:isArray(js.array{})'), true);
    t.eq(lua.exec('local a = js.array{10, 20, 30}; return #a + a[0] + a[2]'), 43, 'length, index from 0');
  },

  'tostring, equality, typeof, instanceof, null'(lua, t) {
    lua.global.set('o', { toString: () => 'I am o' });
    t.eq(lua.eval('tostring(o)'), 'I am o');
    t.eq(lua.eval('tostring(js.new(js.global.Error, "bad"))'), 'Error: bad');
    t.eq(lua.eval('js.global.document == js.global.document'), true);
    t.eq(lua.eval('js.global.document == js.global.Math'), false);
    t.eq(lua.eval('js.global.document ~= nil'), true);
    t.eq(lua.eval('js.typeof(js.global.Math.max)'), 'function');
    t.eq(lua.eval('js.typeof(1) .. js.typeof("s") .. js.typeof(nil)'), 'numberstringundefined');
    t.eq(lua.eval('js.instanceof(js.new(js.global.Date), js.global.Date)'), true);
    t.eq(lua.eval('js.instanceof(js.global.document, js.global.Date)'), false);
    t.eq(lua.eval('js.global.JSON:stringify(js.object{a = js.null})'), '{"a":null}');
  },

  'Lua tables in JavaScript'(lua, t) {
    const table = lua.eval('{ name = "lua", list = {1, 2, 3}, nested = { deep = true } }');
    t.ok(table instanceof lua.LuaRef);
    t.eq(table.get('name'), 'lua');
    t.eq(table.get('list').get(2), 2);
    table.set('added', 5);
    t.eq(table.toJs(), { name: 'lua', list: [1, 2, 3], nested: { deep: true }, added: 5 });
    lua.global.set('same', table);
    t.eq(lua.eval('type(same) == "table" and same.added'), 5, 'a table comes back as the table');
    t.ok(String(table).startsWith('table: '));
    t.eq(lua.global.get('math').get('pi'), Math.PI);
    t.ok(lua.global.get('string').get('upper')('abc') === 'ABC');
  },
};
