/** @Description: 供已登录用户使用的二维地图问答接口。 */
const router = require("koa-router")();
const util = require("../../utils/utils");
const { askMapAgent } = require("./service");

router.post("/map-agent/chat", async (ctx) => {
  const { message } = ctx.request.body || {};
  if (typeof message !== "string" || !message.trim() || message.length > 300) {
    ctx.body = util.fail("请输入 1 至 300 个字符的地图问题", util.CODE.PARAM_ERROR);
    return;
  }
  ctx.body = util.success(await askMapAgent(message.trim()));
});

module.exports = router;
