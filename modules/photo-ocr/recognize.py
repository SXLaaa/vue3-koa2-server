"""@Description: 常驻图片OCR工作进程，复用模型；内部请求按行输入，结果按行输出。
@Date: 2026-11-12
@FilePath: /vue3-koa2-server/modules/photo-ocr/recognize.py
"""
import json
import sys
from contextlib import redirect_stdout
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
with redirect_stdout(sys.stderr):
    from PIL import Image
    from photo import analyze_photo

Image.MAX_IMAGE_PIXELS = 25_000_000


def recognize(filename, name):
    """校验图片后调用原算法，模型缓存保留到进程退出。"""
    with Image.open(filename) as image:
        if image.width * image.height > Image.MAX_IMAGE_PIXELS:
            raise ValueError('图片像素过大')
        image.verify()
    return analyze_photo(filename, name, {
        'forceOcr': True, 'regionProfile': 'compact', 'singlePass': False,
        'maxImageSide': 2000, 'detLimitSideLen': 1024, 'detLimitType': 'max',
        'intraOpThreads': 1, 'interOpThreads': 1,
    })


def main():
    if '--worker' not in sys.argv:
        with redirect_stdout(sys.stderr):
            result = recognize(sys.argv[1], sys.argv[2])
        print(json.dumps(result, ensure_ascii=False, allow_nan=False))
        return
    for line in sys.stdin:
        request_id = None
        try:
            request = json.loads(line)
            request_id = request['id']
            with redirect_stdout(sys.stderr):
                result = recognize(request['filename'], request['name'])
            output = json.dumps({'id': request_id, 'result': result}, ensure_ascii=False, allow_nan=False)
        except Exception as error:
            output = json.dumps({'id': request_id, 'error': '图片识别失败，请检查图片和运行环境（' + type(error).__name__ + '）'}, ensure_ascii=False)
        print(output, flush=True)


if __name__ == '__main__':
    main()
