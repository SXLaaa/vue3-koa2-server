# 图片 OCR 独立模块

来源：田野采样 processing/history_import/photo.py。只复用图片解析算法，不连接田野采样服务和数据库。

## 项目内离线运行包

Windows运行包位于后端项目的 `runtime/photo-ocr/`，包含Python解释器、依赖、模型和原运行包的许可证及校验清单。该目录是独立复制的文件，不是链接，也不依赖田野采样原目录。启动Node后首次识别自动加载，后续图片复用同一Python进程与模型，无需单独启动OCR服务或全局安装Python。

默认按代码所在目录定位运行包，不受启动工作目录影响。直接运行 `npm start` 即可。若需外部运行环境，可用 `PHOTO_OCR_PYTHON` 显式覆盖；默认不回退系统python，以免调用错误环境。

运行包体积较大，已加入Git忽略规则；源码提交不会带上运行包。复制或打包项目部署时必须包含 `runtime/photo-ocr/`。原包中包含GDAL等田野采样依赖，为保持离线环境完整性暂不裁剪。

当前内置的是Windows x64运行包。Linux及现有Linux Docker镜像不能运行它；Docker构建已排除该Windows目录。Linux部署需要另备匹配系统的Python、RapidOCR依赖及模型，放在 `runtime/photo-ocr/bin/python3` 或配置环境变量，不能直接使用当前Windows包。

## 进程与请求

单张最多15MB、2500万像素，单进程串行识别；忙时返回429，避免无上限排队。120秒超时会回收进程，下次请求自动重建。单张无效图片返回错误，仍可继续识别下一张。Node自然退出时回收子进程；父进程关闭管道后Python循环结束。模型缓存在工作进程内复用，最多两个配置实例。

图片仅写入随机临时目录，处理成功或失败后清理，不写数据库。前端停止会结束等待及后续上传，后端当前图片仍会完成或超时后清理。代理需为本接口配置至少15MB请求体上限和超过120秒的响应等待时间。

前端入口 `/#/other-function/photo-ocr`，侧栏“图片导入OCR”。接口 `POST /api/photo-ocr/recognize` 复用JWT鉴权，使用application/octet-stream传图片，URL编码的X-Photo-Name传文件名。结果支持核对、修改、JSON导出，关闭页面后不保存。

## 回归验证

`node --test test/photo-ocr.test.js test/photo-ocr-worker.test.js`

设置 `PHOTO_OCR_FIXTURE` 指向田野采样测试夹具 `browser-fixtures/photo1.jpg` 可执行实际OCR坐标断言、连续识别模型复用、单图错误恢复与进程退出重建测试。真实识别测试会清除PHOTO_OCR_PYTHON覆盖，验证项目内运行包。
