const assert = require("node:assert/strict");
const test = require("node:test");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const script = fs.readFileSync(path.join(__dirname, "../scripts/ensure-collections.js"), "utf8");

test("拒绝在其他数据库中创建集合", () => {
  assert.throws(() => vm.runInNewContext(script, { db: { getName: () => "other" } }), /imooc-manager/);
});

test("从空库创建集合，已有集合和索引重复执行时不变", () => {
  const names = new Set();
  const indexes = [];
  const db = {
    getName: () => "imooc-manager",
    getCollectionNames: () => [...names],
    createCollection(name) {
      assert.ok(!names.has(name));
      names.add(name);
    },
    getCollection(name) {
      assert.equal(name, "code_lab_cases");
      return { getIndexes: () => indexes, createIndex: key => indexes.push({ key }) };
    },
  };
  const run = () => vm.runInNewContext(script, { db, print() {} });
  run();
  run();
  assert.deepEqual([...names].sort(),
    ["captcha", "code_lab_cases", "counters", "depts", "leaves", "menus", "roles", "users"]);
  assert.equal(indexes.length, 1);
  assert.deepEqual(Object.entries(indexes[0].key), [["ownerId", 1], ["updatedAt", -1], ["_id", -1]]);
  indexes.length = 0;
  run();
  assert.equal(indexes.length, 1);
});
