const assert = require("node:assert/strict");
const test = require("node:test");
const mongoose = require("mongoose");
const jwt = require("jsonwebtoken");
const util = require("../utils/utils");
const Menu = require("../models/menuSchema");

const rootId = "65d0ce8a848da6578c813a7f";
const pageId = "65d0cea9848da6578c813a82";
const buttonId = "65d0cedb848da6578c813a8e";

test("等值但不同实例的 ObjectId 支持 Mongoose 文档和普通对象", () => {
  const list = [
    new Menu({ _id: rootId, menuType: 1, parentId: [] }),
    new Menu({
      _id: pageId,
      menuType: 1,
      parentId: [new mongoose.Types.ObjectId(rootId)],
    }),
    new Menu({
      _id: buttonId,
      menuType: 2,
      menuCode: "user-create",
      parentId: [
        new mongoose.Types.ObjectId(rootId),
        new mongoose.Types.ObjectId(pageId),
      ],
    }),
  ];

  for (const records of [list, list.map((item) => item.toObject())]) {
    const tree = util.getTreeMenu(records);

    assert.equal(tree.length, 1);
    assert.equal(tree[0].children.length, 1);
    assert.equal(String(tree[0].children[0]._id), pageId);
    assert.equal(tree[0].action.length, 0);
    assert.deepEqual(
      tree[0].children[0].action.map((item) => item.menuCode),
      ["user-create"],
    );
  }
});

test("祖先链中的菜单和按钮只挂到最后一个非空父级一次", () => {
  const list = [
    { _id: "root", menuType: 1, parentId: [] },
    { _id: "group", menuType: 1, parentId: ["root"] },
    { _id: "page", menuType: 1, parentId: ["root", "group", ""] },
    {
      _id: "button",
      menuType: 2,
      menuCode: "page-query",
      parentId: ["root", "group", "page", null],
    },
  ];

  const tree = util.getTreeMenu(list);

  assert.deepEqual(tree[0].children.map((item) => item._id), ["group"]);
  assert.deepEqual(tree[0].children[0].children.map((item) => item._id), ["page"]);
  assert.equal(tree[0].action.length, 0);
  assert.equal(tree[0].children[0].action.length, 0);
  assert.deepEqual(
    tree[0].children[0].children[0].action.map((item) => item._id),
    ["button"],
  );
});

test("兼容旧空父级根节点并排除孤儿和环", () => {
  const list = [
    { _id: "missing-parent", menuType: 1 },
    { _id: "null-parent", menuType: 1, parentId: null },
    { _id: "empty-parent", menuType: 1, parentId: [] },
    { _id: "blank-parent", menuType: 1, parentId: [null, ""] },
    { _id: "orphan", menuType: 1, parentId: ["unknown"] },
    { _id: "self", menuType: 1, parentId: ["self"] },
    { _id: "cycle-a", menuType: 1, parentId: ["cycle-b"] },
    { _id: "cycle-b", menuType: 1, parentId: ["cycle-a"] },
  ];

  assert.deepEqual(
    util.getTreeMenu(list).map((item) => item._id),
    ["missing-parent", "null-parent", "empty-parent", "blank-parent"],
  );
});

test("权限接口提取所有层级的按钮，即使父菜单含空 action 数组", async (t) => {
  const users = require("../routes/users");
  const originalFind = Menu.find;
  const originalGetTreeMenu = util.getTreeMenu;
  t.after(() => {
    Menu.find = originalFind;
    util.getTreeMenu = originalGetTreeMenu;
  });
  // 隔离查询和树组装，验证接口对已组装菜单的按钮提取行为。
  Menu.find = async () => [];
  util.getTreeMenu = () => [
    {
      _id: "root",
      action: [],
      children: [
        {
          _id: "page",
          action: [{ menuCode: "page-query" }],
          children: [
            { _id: "nested", action: [{ menuCode: "nested-create" }], children: [] },
          ],
        },
      ],
    },
  ];
  const permissionRoute = users.stack.find(
    (layer) => layer.path === "/users/getPermissionList",
  );
  const token = jwt.sign({ data: { role: 0, roleList: [] } }, "imooc");
  const ctx = { request: { headers: { authorization: `Bearer ${token}` } } };

  await permissionRoute.stack[0](ctx);

  assert.equal(ctx.body.code, 200);
  assert.deepEqual(ctx.body.data.actionList.sort(), ["nested-create", "page-query"]);
  assert.equal(ctx.body.data.menuList[0].children.length, 1);
});

test("菜单查询匹配子页时保留祖先并排除其它不匹配子页", async (t) => {
  const menus = require("../routes/menus");
  const originalFind = Menu.find;
  t.after(() => {
    Menu.find = originalFind;
  });
  // 使用真实 Mongoose 文档，只替换数据库读取。
  Menu.find = async () => [
    new Menu({ _id: rootId, menuType: 1, menuName: "应用管理", parentId: [] }),
    new Menu({
      _id: pageId,
      menuType: 1,
      menuName: "开发工具",
      parentId: [rootId],
    }),
    new Menu({
      _id: buttonId,
      menuType: 1,
      menuName: "代码练习台",
      parentId: [rootId, pageId],
    }),
    new Menu({
      _id: "65d0cee3848da6578c813a91",
      menuType: 1,
      menuName: "其它练习",
      parentId: [rootId, pageId],
    }),
    new Menu({
      _id: "65d0cf83848da6578c813ac1",
      menuType: 1,
      menuName: "审批管理",
      parentId: [],
    }),
  ];
  const listRoute = menus.stack.find((layer) => layer.path === "/menu/list");
  const ctx = { request: { query: { menuName: "代码练习台" } } };

  await listRoute.stack[0](ctx);

  assert.equal(ctx.body.code, 200);
  assert.deepEqual(ctx.body.data.map((item) => item.menuName), ["应用管理"]);
  assert.deepEqual(ctx.body.data[0].children.map((item) => item.menuName), ["开发工具"]);
  assert.deepEqual(
    ctx.body.data[0].children[0].children.map((item) => item.menuName),
    ["代码练习台"],
  );
});
