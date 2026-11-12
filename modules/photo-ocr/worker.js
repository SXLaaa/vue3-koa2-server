/**
 * @Description: 复用Python识别进程与模型；请求隔离、超时回收、异常后自动重建。
 * @Date: 2026-11-12
 * @FilePath: /vue3-koa2-server/modules/photo-ocr/worker.js
 */
const { spawn } = require('child_process');
const { existsSync } = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
function pythonExecutable() {
  if (process.env.PHOTO_OCR_PYTHON) return process.env.PHOTO_OCR_PYTHON;
  const root = path.resolve(__dirname, '../../runtime/photo-ocr');
  const executable = path.join(root, process.platform === 'win32' ? 'python.exe' : 'bin/python3');
  if (!existsSync(executable)) throw new Error('缺少项目内OCR运行包，请准备runtime/photo-ocr或配置PHOTO_OCR_PYTHON');
  return executable;
}
class PhotoOcrWorker {
  constructor({ command = pythonExecutable, args = () => ['-B', '-u', path.join(__dirname, 'recognize.py'), '--worker'], timeout = 120000 } = {}) {
    this.command = command; this.args = args; this.timeout = timeout;
    this.child = null; this.pending = null;
  }
  start() {
    if (this.child) return;
    const child = spawn(this.command(), this.args(), { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    this.child = child;
    let buffer = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      if (child !== this.child) return;
      buffer += chunk;
      if (Buffer.byteLength(buffer) > 2 * 1024 * 1024) return this.fail(child, new Error('识别结果超过容量上限'));
      let end;
      while ((end = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        try {
          const event = JSON.parse(line);
          if (!this.pending || event.id !== this.pending.id) throw new Error('识别请求编号不匹配');
          if (event.error) this.settle(new Error(event.error));
          else if (event.result && typeof event.result === 'object') this.settle(null, event.result);
          else throw new Error('识别返回格式异常');
        } catch (error) { this.fail(child, error); return; }
      }
    });
    // 消费第三方日志避免管道堵塞，识别文字不写入全局业务日志。
    child.stderr.on('data', () => {});
    child.stdin.on('error', () => this.fail(child, new Error('识别进程通信失败')));
    child.on('error', () => this.fail(child, new Error('无法启动OCR运行环境')));
    child.on('close', () => this.fail(child, new Error('识别进程已退出，请重试')));
    this.references(false);
  }
  references(active) {
    const method = active ? 'ref' : 'unref';
    for (const handle of [this.child, this.child?.stdin, this.child?.stdout, this.child?.stderr]) handle?.[method]?.();
  }
  run(filename, name) {
    if (this.pending) return Promise.reject(new Error('识别进程忙'));
    this.start();
    const child = this.child;
    this.references(true);
    return new Promise((resolve, reject) => {
      const id = randomUUID();
      const timer = setTimeout(() => this.fail(child, new Error('识别超时，请缩小图片后重试')), this.timeout);
      this.pending = { id, resolve, reject, timer };
      child.stdin.write(JSON.stringify({ id, filename, name }) + '\n');
    });
  }
  settle(error, result) {
    const pending = this.pending;
    if (!pending) return;
    this.pending = null; clearTimeout(pending.timer); this.references(false);
    if (error) pending.reject(error); else pending.resolve(result);
  }
  fail(child, error) {
    if (this.child !== child) return;
    this.settle(error); this.child = null; child.kill();
  }
  close() { if (this.child) this.fail(this.child, new Error('识别进程已关闭')); }
}
module.exports = { PhotoOcrWorker, pythonExecutable };
