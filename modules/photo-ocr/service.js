/**
 * @Description: 图片OCR独立服务；限流、临时文件和Python进程均在本模块管理，不写业务数据库。
 * @Date: 2026-11-12
 * @FilePath: /vue3-koa2-server/modules/photo-ocr/service.js
 */
const fs = require('fs/promises');
const os = require('os');
const path = require('path');
const { PhotoOcrWorker } = require('./worker');
const worker = new PhotoOcrWorker();
process.once('exit', () => worker.close());
const MAX_BYTES = 15 * 1024 * 1024;
let busy = false;

function imageExtension(buffer) {
  if (buffer.length >= 3 && buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) return '.jpg';
  if (buffer.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return '.png';
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return '.webp';
  throw Object.assign(new Error('只支持 JPG、PNG、WebP 图片'), { status: 400 });
}

async function recognize(stream, name) {
  if (busy) throw Object.assign(new Error('识别服务忙，请稍后重试'), { status: 429 });
  busy = true;
  let directory;
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of stream) {
      size += chunk.length;
      if (size > MAX_BYTES) throw Object.assign(new Error('图片不能超过15MB'), { status: 413 });
      chunks.push(chunk);
    }
    const buffer = Buffer.concat(chunks);
    const extension = imageExtension(buffer);
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'koa-photo-ocr-'));
    const filename = path.join(directory, `photo${extension}`);
    await fs.writeFile(filename, buffer);
    return await worker.run(filename, String(name || 'photo').slice(0, 255));
  } finally {
    try { if (directory) await fs.rm(directory, { recursive: true, force: true }); }
    finally { busy = false; }
  }
}
module.exports = { recognize, imageExtension, MAX_BYTES };
