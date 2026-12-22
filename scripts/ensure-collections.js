// 在 mongosh 中运行。数据字段及校验由 models 下的 Mongoose 模型维护。
(() => {
  if (db.getName() !== "imooc-manager") throw new Error("请先选择 imooc-manager 数据库");
  const expected = [
    "captcha", "counters", "depts", "leaves", "menus", "roles", "users", "code_lab_cases",
  ];
  const existing = new Set(db.getCollectionNames());
  const created = [];
  for (const name of expected) {
    if (existing.has(name)) continue;
    db.createCollection(name);
    created.push(name);
  }

  // 与 codeLabCaseSchema 中按用户、更新时间和 ID 排序的索引保持一致。
  const cases = db.getCollection("code_lab_cases");
  const key = { ownerId: 1, updatedAt: -1, _id: -1 };
  const match = cases.getIndexes().find(index =>
    JSON.stringify(index.key) === JSON.stringify(key) &&
    !index.unique && !index.sparse && !index.partialFilterExpression && !index.hidden
  );
  if (!match) cases.createIndex(key);
  print(JSON.stringify({ created, caseIndexCreated: !match }));
})();
