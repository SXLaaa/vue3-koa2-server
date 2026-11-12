/**
 * @Description: OCR常驻进程回归，验证模型复用、错误恢复与超时回收。
 * @Date: 2026-11-12
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { PhotoOcrWorker, pythonExecutable } = require('../modules/photo-ocr/worker');

test('常驻进程超时后回收，下次请求可重建', async () => {
  const worker = new PhotoOcrWorker({ command: () => process.execPath,
    args: () => ['-e', 'process.stdin.resume();setInterval(()=>{},1000)'], timeout: 150 });
  try {
    await assert.rejects(worker.run('unused', 'timeout'), /超时/);
    assert.equal(worker.child, null);
    worker.timeout = 5000;
    worker.args = () => ['-e', `require('readline').createInterface({input:process.stdin}).on('line', line=>{const r=JSON.parse(line);console.log(JSON.stringify({id:r.id,result:{ok:true}}))})`];
    assert.deepEqual(await worker.run('unused', 'retry'), { ok: true });
  } finally { worker.close(); }
});

test('项目内离线运行包连续识别复用同一进程与模型', { skip: !process.env.PHOTO_OCR_FIXTURE }, async () => {
  delete process.env.PHOTO_OCR_PYTHON;
  assert.match(pythonExecutable(), /runtime[\\/]photo-ocr/);
  const worker = new PhotoOcrWorker();
  try {
    const first = await worker.run(process.env.PHOTO_OCR_FIXTURE, 'photo1.jpg');
    const pid = worker.child.pid;
    await assert.rejects(worker.run('missing-photo.jpg', 'missing.jpg'), /图片识别失败/);
    const second = await worker.run(process.env.PHOTO_OCR_FIXTURE, 'photo1.jpg');
    assert.equal(worker.child.pid, pid);
    assert.equal(first.longitude, 120.270484);
    assert.equal(second.longitude, first.longitude);
    assert.equal(second.ocr.timings.initializations, 0);
    assert.ok(second.ocr.timings.cacheHits > 0);
    console.log(JSON.stringify({ pid, firstInitializations: first.ocr.timings.initializations,
      secondInitializations: second.ocr.timings.initializations, cacheHits: second.ocr.timings.cacheHits }));
    const exited = new Promise(resolve => worker.child.once('close', resolve));
    worker.child.kill(); await exited;
    assert.equal(worker.child, null);
    const third = await worker.run(process.env.PHOTO_OCR_FIXTURE, 'photo1.jpg');
    assert.equal(third.longitude, first.longitude);
    assert.notEqual(worker.child.pid, pid);
  } finally { worker.close(); }
});
