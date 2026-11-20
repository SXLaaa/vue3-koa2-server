/**
 * @Description: 代码练习台的用例列表、详情、保存和删除接口。
 * @Date: 2026-11-20
 * @FilePath: /vue3-koa2-server/routes/code-lab-cases.js
 */
const router = require("koa-router")();
const CodeLabCase = require("../models/codeLabCaseSchema");
const util = require("../utils/utils");
const log4js = require("../utils/log4j");

const MAX_SOURCE_BYTES = 128 * 1024;
const LANGUAGES = ["js", "ts", "react"];
const OBJECT_ID = /^[0-9a-f]{24}$/i;

router.prefix("/code-lab/cases");

router.use(async (ctx, next) => {
  // 只信任 JWT 中的账号，客户端请求体不能指定用例归属。
  const ownerId = ctx.state.user?.data?._id;
  ctx.assert(typeof ownerId === "string" && OBJECT_ID.test(ownerId), 401, "请重新登录");
  ctx.state.codeLabOwnerId = ownerId;

  try {
    await next();
  } catch (error) {
    // 保存的练习代码可能包含私有内容，数据库异常也只记录错误类型。
    log4js.error(`代码练习用例请求失败: ${error.name}`);
    ctx.body = util.fail("用例操作失败，请稍后再试");
  }
});

router.param("id", async (id, ctx, next) => {
  if (!OBJECT_ID.test(id)) {
    ctx.body = util.fail("用例 ID 不正确", util.CODE.PARAM_ERROR);
    return;
  }
  await next();
});

function formatCase(item, includeSource = false) {
  const { _id, title, language, updatedAt, html, css, script } = item;
  const summary = { id: String(_id), title, language, updatedAt };
  return includeSource ? { ...summary, html, css, script } : summary;
}

function filterOwnedCase(ctx) {
  return { _id: ctx.params.id, ownerId: ctx.state.codeLabOwnerId };
}

function readCaseInput(ctx) {
  const { title, language, html, css, script } = ctx.request.body || {};
  if (typeof title !== "string" || !title.trim() || title.trim().length > 80) {
    ctx.body = util.fail("请输入 1 至 80 个字符的用例名称", util.CODE.PARAM_ERROR);
    return null;
  }
  if (!LANGUAGES.includes(language) || [html, css, script].some((value) => typeof value !== "string")) {
    ctx.body = util.fail("用例语言或代码内容不正确", util.CODE.PARAM_ERROR);
    return null;
  }
  const sourceBytes = Buffer.byteLength(html) + Buffer.byteLength(css) + Buffer.byteLength(script);
  if (sourceBytes > MAX_SOURCE_BYTES) {
    ctx.body = util.fail("同一个用例的代码总大小不能超过 128 KB", util.CODE.PARAM_ERROR);
    return null;
  }
  return { title: title.trim(), language, html, css, script };
}

router.get("/", async (ctx) => {
  const items = await CodeLabCase.find(
    { ownerId: ctx.state.codeLabOwnerId },
    "title language updatedAt",
  ).sort({ updatedAt: -1, _id: -1 }).lean();

  ctx.body = util.success(items.map((item) => formatCase(item)));
});

router.get("/:id", async (ctx) => {
  const item = await CodeLabCase.findOne(filterOwnedCase(ctx)).lean();
  ctx.body = item ? util.success(formatCase(item, true)) : util.fail("用例不存在");
});

router.post("/", async (ctx) => {
  const input = readCaseInput(ctx);
  if (!input) return;

  const item = await CodeLabCase.create({ ...input, ownerId: ctx.state.codeLabOwnerId });
  ctx.body = util.success(formatCase(item, true), "保存成功");
});

router.put("/:id", async (ctx) => {
  const input = readCaseInput(ctx);
  if (!input) return;

  const item = await CodeLabCase.findOneAndUpdate(
    filterOwnedCase(ctx),
    { $set: input },
    { new: true, runValidators: true, useFindAndModify: false },
  ).lean();
  ctx.body = item ? util.success(formatCase(item, true), "保存成功") : util.fail("用例不存在");
});

router.delete("/:id", async (ctx) => {
  const result = await CodeLabCase.deleteOne(filterOwnedCase(ctx));
  ctx.body = result.deletedCount
    ? util.success({ id: ctx.params.id }, "删除成功")
    : util.fail("用例不存在");
});

module.exports = router;
