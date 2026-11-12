/**
 * @Description: 已登录用户的照片OCR接口，使用原始二进制上传，不改变全局请求体配置。
 * @Date: 2026-11-12
 * @FilePath: /vue3-koa2-server/routes/photo-ocr.js
 */
const router = require('koa-router')();
const { recognize, MAX_BYTES } = require('../modules/photo-ocr/service');
router.post('/photo-ocr/recognize', async ctx => {
  try {
    ctx.assert(ctx.is('application/octet-stream'), 415, '请使用二进制图片上传');
    ctx.assert(Number(ctx.get('content-length') || 0) <= MAX_BYTES, 413, '图片不能超过15MB');
    const name = decodeURIComponent(ctx.get('x-photo-name') || 'photo');
    const data = await recognize(ctx.req, name);
    ctx.body = { code: 200, data, msg: '' };
  } catch (error) {
    ctx.status = error.status || 500;
    ctx.body = { code: 40001, data: null, msg: error.message };
  }
});
module.exports = router;
