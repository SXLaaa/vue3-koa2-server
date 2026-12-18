/*
 * @Description: Koa服务入口；图片OCR以独立鉴权路由接入，不更改原业务处理。
 * @Version: 2.0
 * @Autor: shiXl
 * @Date: 2021-08-21 23:13:44
 * @LastEditors: shixiaolei
 * @LastEditTime: 2025-02-20 10:04:00
 */
const Koa = require("koa");
const app = new Koa();
const views = require("koa-views"); // 作用：如果想使用koa2渲染页面
const json = require("koa-json"); // 作用：把参数转为json对象
const onerror = require("koa-onerror");
const bodyparser = require("koa-bodyparser");
const logger = require("koa-logger"); // 作用：打印后台日志
const log4js = require("./utils/log4j");
const router = require("koa-router")();
const koajwt = require("koa-jwt");
const utils = require("./utils/utils");
const users = require("./routes/users"); // 用户路由
const menus = require("./routes/menus"); // 菜单路由
const roles = require("./routes/roles"); // 角色路由
const depts = require("./routes/depts"); // 部门路由
const leave = require("./routes/leave"); // 休假路由
const captcha = require("./routes/captcha"); // 验证码路由
const photoOcr = require("./routes/photo-ocr"); // 独立照片识别模块
const codeLabCases = require("./routes/code-lab-cases"); // 代码练习用例接口
const mapAgent = require("./modules/map-agent/routes"); // 二维地图问答
const { createWebSocketServer } = require("./routes/websocket"); // deepSeek

const isCodeLabCaseRequest = (ctx) => /^\/api\/code-lab\/cases(?:\/|$)/i.test(ctx.path);
const requestLogger = logger();

// error handler
onerror(app);
require("./config/db");
// middlewares
app.use(
  bodyparser({
    enableTypes: ["json", "form", "text"], // 接受前端传过来的参数格式
    onerror(error, ctx) {
      if (!isCodeLabCaseRequest(ctx)) throw error;
      // 解析异常可能带有原始代码片段，只保留通用提示。
      ctx.throw(error.status === 413 ? 413 : 400, "用例请求体无效");
    },
  })
);
app.use(json());
app.use((ctx, next) => isCodeLabCaseRequest(ctx) ? next() : requestLogger(ctx, next));
app.use(require("koa-static")(__dirname + "/public"));
app.use(
  views(__dirname + "/views", {
    extension: "pug",
  })
);

// logger
app.use(async (ctx, next) => {
  // 练习用例的代码和名称由用户维护，不写入全局参数日志。
  if (!isCodeLabCaseRequest(ctx)) {
    log4js.info(`get params:${JSON.stringify(ctx.request.query)}`);
    log4js.info(`post params:${JSON.stringify(ctx.request.body)}`);
  }
  await next().catch((err) => {
    if (err.status == "401") {
      ctx.status = 200;
      ctx.body = utils.fail("Token认证失败", utils.CODE.AUTH_ERROR);
    } else {
      throw err;
    }
  });
});
/**
 * token拦截 中间件，任何接口进来会经过它过滤一下
 * path: [/api/users/login]
 * unless = 除了登陆接口不校验token
 */
// 定义需要排除 JWT 验证的路径
const excludedPaths = [
  /^\/api\/users\/login$/,
  /^\/api\/captcha\/.*$/, // 匹配所有以 /api/public/ 开头的路径
];
// 定义一个函数，用于检查路径是否应该跳过 JWT 验证
function shouldSkipJwt(ctx) {
  return excludedPaths.some((pathRegex) => pathRegex.test(ctx.path));
}
app.use(koajwt({ secret: "imooc" }).unless((ctx) => shouldSkipJwt(ctx)));
router.prefix("/api");

router.use(users.routes(), users.allowedMethods()); // use 加载路由，并允许下面的所有方法
router.use(menus.routes(), menus.allowedMethods());
router.use(roles.routes(), roles.allowedMethods());
router.use(depts.routes(), depts.allowedMethods());
router.use(leave.routes(), leave.allowedMethods());
router.use(captcha.routes(), captcha.allowedMethods());
router.use(photoOcr.routes(), photoOcr.allowedMethods());
router.use(codeLabCases.routes(), codeLabCases.allowedMethods());
router.use(mapAgent.routes(), mapAgent.allowedMethods());
app.use(router.routes(), router.allowedMethods());

// error-handling
app.on("error", (err, ctx) => {
  log4js.error(`${err.stack}`); // 打印错误栈信息
});

app.attachWebSocket = createWebSocketServer;

module.exports = app;
