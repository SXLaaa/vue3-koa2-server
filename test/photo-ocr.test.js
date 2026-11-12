/**
 * @Description: OCR接口集成回归，验证鉴权、上传类型和实际Python识别链路。
 * @Date: 2026-11-12
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Koa = require('koa');
const jwt = require('koa-jwt');
const { sign } = require('jsonwebtoken');
const router = require('../routes/photo-ocr');
const { imageExtension } = require('../modules/photo-ocr/service');

test('拒绝伪装图片', () => assert.throws(() => imageExtension(Buffer.from('not an image')), /只支持/));
test('接口保持鉴权并拒绝错误上传类型', async () => {
  const app = new Koa();
  app.use(require('koa-bodyparser')());
  app.use(jwt({ secret: 'ocr-test-only' }));
  app.use(router.routes());
  const server = app.listen(0, '127.0.0.1');
  try {
    await new Promise(resolve => server.once('listening', resolve));
    const url = `http://127.0.0.1:${server.address().port}/photo-ocr/recognize`;
    const headers = { Authorization: `Bearer ${sign({}, 'ocr-test-only')}` };
    assert.equal((await fetch(url, { method: 'POST' })).status, 401);
    assert.equal((await fetch(url, { method: 'POST', headers })).status, 415);
    const invalid = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: 'bad' });
    assert.equal(invalid.status, 400);
    if (process.env.PHOTO_OCR_FIXTURE) {
      const response = await fetch(url, { method: 'POST', headers: { ...headers, 'Content-Type': 'application/octet-stream' }, body: fs.readFileSync(process.env.PHOTO_OCR_FIXTURE) });
      const result = await response.json();
      assert.equal(response.status, 200, JSON.stringify(result));
      assert.equal(result.code, 200);
      assert.ok(result.data.ocr.text.length > 0);
      assert.equal(result.data.longitude, 120.270484);
      assert.equal(result.data.latitude, 36.274115);
    }
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
