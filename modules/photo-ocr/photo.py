# @Description: 田野采样照片EXIF及水印OCR提取算法的独立副本；来源 processing/history_import/photo.py。
# @Date: 2026-11-12；保持原算法，后续升级应对照来源验证。
"""Read-only photo metadata extraction. Importing this module starts no services."""
import math
import os
import re
import threading
from collections import OrderedDict
from time import perf_counter
from datetime import datetime, timezone, timedelta

_engines = OrderedDict()
_engine_lock = threading.Lock()


def parse_time(text, allow_ocr_dot=False):
    # A joined watermark date must contain a two-digit day and hour. Decimal
    # time separators are accepted only directly after a complete OCR date.
    separator = r"[:.]" if allow_ocr_dot else ":"
    date = r"(?<!\d)(\d{4})[年./:-](\d{1,2})[月./:-]"
    match = re.search(date + r"(\d{2})(\d{2})" + separator + r"(\d{2})(?::(\d{2}))?(?!\d)", text)
    if not match:
        match = re.search(date + r"(\d{1,2})日?(?:[ T]+(\d{1,2})" + separator + r"(\d{2})(?::(\d{2}))?)?(?!\d)", text)
    if not match:
        return None
    year, month, day, hour, minute, second = match.groups()
    try:
        value = datetime(int(year), int(month), int(day), int(hour or 0), int(minute or 0), int(second or 0), tzinfo=timezone(timedelta(hours=8)))
    except ValueError:
        return None
    return {"capturedDate": value.date().isoformat(), "capturedAt": value.isoformat() if hour else "", "timePrecision": ("second" if second is not None else "minute") if hour else "date"}


def filename_time(name):
    match = re.search(r"(\d{4})(\d{2})(\d{2})[_-](\d{2})(\d{2})(\d{2})?", name)
    if not match:
        return ""
    y, m, d, h, minute, second = match.groups()
    result = parse_time(f"{y}-{m}-{d} {h}:{minute}:{second or '00'}")
    return result["capturedAt"] if result else ""


def parse_coordinates(text):
    """Require labels or directions; arbitrary numbers are not coordinate evidence."""
    found = {}
    number = r"([+-]?(?=[0-9OoIl]*[0-9])[0-9OoIl]+(?:\.[0-9OoIl]+)?)"
    angle = number + r"\s*(?:[°度]\s*(?:(\d+(?:\.\d+)?)\s*['′分](?:\s*(\d+(?:\.\d+)?)\s*[\"″秒])?)?)?"
    patterns = [
        (r"(?<![0-9A-Za-z.°'′\"″])(?P<direction>[NSEW北南东西])\s*" + angle + r"(?![0-9A-Za-z.])", True),
        (r"(?<![0-9A-Za-z.])" + angle + r"\s*(?P<direction>[NSEW北南东西])(?![A-Za-z])", False),
    ]
    matched_spans = []
    for pattern, prefix in patterns:
        for match in re.finditer(pattern, text, re.IGNORECASE):
            if any(match.start() < end and match.end() > start for start, end in matched_spans):
                continue
            matched_spans.append(match.span())
            direction = match.group("direction").upper()
            values = list(match.groups())
            values = values[1:] if prefix else values[:-1]
            degrees, minutes, seconds = values
            degrees = float(degrees.upper().translate(str.maketrans({"O":"0", "I":"1", "L":"1"})))
            if minutes and float(minutes) >= 60 or seconds and float(seconds) >= 60:
                continue
            value = abs(degrees) + float(minutes or 0) / 60 + float(seconds or 0) / 3600
            if direction in ("S", "W", "南", "西"):
                value = -value
            key = "latitude" if direction in ("N", "S", "北", "南") else "longitude"
            found.setdefault(key, []).append(value)
    for label, key in ((r"(?:纬度|\bLatitude\b)", "latitude"), (r"(?:经度|\bLongitude\b)", "longitude")):
        for match in re.finditer(label + r"\s*[:：]?\s*" + number + r"(?![0-9A-Za-z.])", text, re.IGNORECASE):
            start_value, end_value = match.span(1)
            if any(start_value < end and end_value > start for start, end in matched_spans):
                continue
            value = float(match.group(1).upper().translate(str.maketrans({"O":"0", "I":"1", "L":"1"})))
            found.setdefault(key, []).append(value)
    output = {}
    for key, limit in (("latitude", 90), ("longitude", 180)):
        values = found.get(key, [])
        if values and all(math.isfinite(v) and abs(v) <= limit for v in values) and max(values) - min(values) < 0.00001:
            output[key] = values[0]
    return output if len(output) == 2 else {}


def _exif(image):
    raw = image.getexif()
    data = {}
    gps = raw.get_ifd(34853) if 34853 in raw else {}
    def angle(parts):
        return float(parts[0]) + float(parts[1]) / 60 + float(parts[2]) / 3600
    try:
        if 2 in gps and 4 in gps:
            lat, lon = angle(gps[2]), angle(gps[4])
            data["latitude"] = -lat if gps.get(1) in ("S", b"S") else lat
            data["longitude"] = -lon if gps.get(3) in ("W", b"W") else lon
            if abs(data["latitude"]) > 90 or abs(data["longitude"]) > 180:
                data.pop("latitude")
                data.pop("longitude")
    except (ValueError, TypeError, ZeroDivisionError, IndexError):
        pass
    details = raw.get_ifd(34665) if 34665 in raw else raw
    original = str(details.get(36867, raw.get(306, "")))
    data["originalTime"] = original
    data["offsetTimeOriginal"] = str(details.get(36881, ""))
    parsed = parse_time(original)
    if parsed:
        offset = data["offsetTimeOriginal"]
        if parsed["capturedAt"] and re.fullmatch(r"[+-]\d{2}:\d{2}", offset):
            try:
                parsed["capturedAt"] = datetime.fromisoformat(parsed["capturedAt"][:-6] + offset).isoformat()
            except ValueError:
                pass
        data.update(parsed)
    return data


def _engine_configuration(options):
    settings = (options.get("intraOpThreads", 1), options.get("interOpThreads", 1),
                options.get("detLimitSideLen", 736), options.get("detLimitType", "min"))
    maximum = os.cpu_count() or 1
    if any(type(value) is not int or not 1 <= value <= maximum for value in settings[:2]):
        raise ValueError("OCR线程数须为CPU核数范围内的正整数")
    if type(settings[2]) is not int or not 320 <= settings[2] <= 1536:
        raise ValueError("OCR检测尺寸须为320至1536的整数")
    if settings[3] not in ("min", "max"):
        raise ValueError("OCR检测缩放模式须为min或max")
    capacity = options.get("modelCacheSize", 2)
    if type(capacity) is not int or capacity not in (1, 2):
        raise ValueError("OCR模型缓存容量须为1或2")
    if type(options.get("singlePass", False)) is not bool:
        raise ValueError("singlePass须为布尔值")
    return settings


def _trim_model_cache(capacity, timings):
    # The caller holds _engine_lock for cache changes and inference.
    while len(_engines) > capacity:
        _engines.popitem(last=False)
        timings["cacheEvictions"] = timings.get("cacheEvictions", 0) + 1


def _recognize(image, options):
    settings = _engine_configuration(options)
    capacity = options.get("modelCacheSize", 2)
    import numpy as np
    with _engine_lock:
        timings = options.get("_timings", {})
        timings["cacheCapacity"] = capacity
        _trim_model_cache(capacity, timings)
        try:
            engine = _engines.get(settings)
            if engine is None:
                timings["cacheMisses"] = timings.get("cacheMisses", 0) + 1
                # Release the least recently used instance before allocating a new one.
                _trim_model_cache(capacity - 1, timings)
                initialized = perf_counter()
                try:
                    from rapidocr import RapidOCR
                except ImportError:
                    from rapidocr_onnxruntime import RapidOCR
                    engine = RapidOCR()
                else:
                    engine = RapidOCR(params={
                        "EngineConfig.onnxruntime.intra_op_num_threads": settings[0],
                        "EngineConfig.onnxruntime.inter_op_num_threads": settings[1],
                        "Det.limit_side_len": settings[2],
                        "Det.limit_type": settings[3],
                    })
                _engines[settings] = engine
                timings["initializationMs"] = round(timings.get("initializationMs", 0)
                                                     + (perf_counter() - initialized) * 1000, 2)
                timings["initializations"] = timings.get("initializations", 0) + 1
            else:
                timings["cacheHits"] = timings.get("cacheHits", 0) + 1
                _engines.move_to_end(settings)
            pixels = np.asarray(image)
            started = perf_counter()
            try:
                result = engine(pixels)
            except Exception:
                # A lazy model initialization failure must be retried with a fresh instance.
                del _engines[settings]
                timings["cacheInvalidations"] = timings.get("cacheInvalidations", 0) + 1
                raise
            timings["inferenceMs"] = round(timings.get("inferenceMs", 0) + (perf_counter() - started) * 1000, 2)
            timings["passes"] = timings.get("passes", 0) + 1
        finally:
            timings["cacheSize"] = len(_engines)
    if isinstance(result, tuple):
        rows = result[0] or []
        return [(row[0], row[1], float(row[2])) for row in rows]
    texts = getattr(result, "txts", None)
    if texts is None:
        return []
    return list(zip(result.boxes, texts, result.scores))


def _recognize_region(image, left, upper, options, timings, scale_x=1.0, scale_y=1.0):
    rows = _recognize(image, {**options, "_timings": timings})
    texts, boxes, scores, warnings = [], [], [], []
    for box, text, score in rows:
        texts.append(str(text))
        scores.append(float(score))
        if float(score) < float(options.get("minConfidence", 0.8)):
            warnings.append("水印文字置信度偏低，请核查识别值")
        boxes.append([[float(point[0]) * scale_x + left,
                       float(point[1]) * scale_y + upper] for point in box])
    text = "\n".join(texts)
    try:
        coordinates = parse_coordinates(text)
    except (ValueError, TypeError, OverflowError):
        coordinates = {}
        warnings.append("坐标文本解析失败，请核查原始识别文字")
    person = re.search(r"(?:拍摄人|\bPhotographer\b)\s*[:：]\s*([^\n]+)", text, re.IGNORECASE)
    address = re.search(r"(?:地[ \t\u3000、·]*点|\bAddress\b)[ \t\u3000]*[:：][ \t\u3000]*([^\r\n]+)", text, re.IGNORECASE)
    return {"text": text, "boxes": boxes, "scores": scores, "warnings": warnings,
            "coordinates": coordinates, "date": parse_time(text, allow_ocr_dot=True),
            "collector": person.group(1).strip() if person else "",
            "address": address.group(1).strip() if address else ""}


def _read_region(image, left, upper, options, timings, scale_x=1.0, scale_y=1.0):
    maximum = options.get("maxImageSide", 0)
    resize = bool(maximum and max(image.size) > maximum)
    detector_max = options.get("detLimitType", "min") == "max"
    if resize or detector_max:
        from PIL import Image
        if detector_max:
            timings["detectorMaxRegions"] = timings.get("detectorMaxRegions", 0) + 1
        reduced = image
        try:
            if resize:
                started = perf_counter()
                timings["resizedRegions"] = timings.get("resizedRegions", 0) + 1
                ratio = maximum / max(image.size)
                reduced = image.resize((max(1, round(image.width * ratio)),
                                        max(1, round(image.height * ratio))), Image.Resampling.LANCZOS)
                timings["resizeMs"] = timings.get("resizeMs", 0) + round((perf_counter() - started) * 1000, 2)
            recognized = _recognize_region(reduced, left, upper, options, timings,
                                            scale_x * image.width / reduced.width,
                                            scale_y * image.height / reduced.height)
            if options.get("singlePass", False):
                return recognized
            if (recognized["coordinates"] and recognized["date"] and recognized["collector"]
                    and recognized["address"] and not recognized["warnings"]):
                return recognized
        except Exception:
            if options.get("singlePass", False):
                raise
            pass
        if resize:
            timings["resizeFallbacks"] = timings.get("resizeFallbacks", 0) + 1
        if detector_max:
            timings["detectorFallbacks"] = timings.get("detectorFallbacks", 0) + 1
            options = {**options, "detLimitType": "min", "detLimitSideLen": 736, "maxImageSide": 0}
    return _recognize_region(image, left, upper, options, timings, scale_x, scale_y)


def _apply_region(result, recognized):
    result["warnings"].extend(recognized["warnings"])
    result["ocr"]["boxes"].extend(recognized["boxes"])
    result["ocr"]["scores"].extend(recognized["scores"])
    result["ocr"]["text"] += recognized["text"] + "\n"
    if not result["coordinateSource"] and recognized["coordinates"]:
        result.update(recognized["coordinates"])
        result["coordinateSource"] = "ocr"
    parsed = recognized["date"]
    if not result["capturedDate"] and parsed:
        result.update(parsed)
        result["timeSource"] = "ocr"
        if parsed["capturedAt"] and re.search(r"\d{4}[年./:-]\d{1,2}[月./:-]\d{2}(?:[ T]+)?\d{2}\.\d{2}(?!\d)", recognized["text"]):
            result["warnings"].append("水印时间分隔符识别为小数点，已按时分解释，识别置信度需人工核查")
    if recognized["collector"]:
        result["originalCollectorName"] = recognized["collector"]
    if recognized["address"]:
        result["address"] = recognized["address"]


def _watermark_candidate(image, options, timings):
    from PIL import Image
    width, height = image.size
    top = int(height * (0.55 if width > height else 0.65))
    right = max(1, int(width * (0.60 if width > height else 0.70)))
    region = image.crop((0, top, right, height))
    original_width, original_height = region.size
    if max(region.size) > 1280:
        ratio = 1280 / max(region.size)
        region = region.resize((max(1, round(original_width * ratio)),
                                max(1, round(original_height * ratio))), Image.Resampling.LANCZOS)
    recognized = _read_region(region, 0, top, options, timings,
                              original_width / region.width, original_height / region.height)
    recognized["clipped"] = any(point[0] >= right - 8 or point[1] <= top + 8
                                for box in recognized["boxes"] for point in box)
    return recognized


def _compact_candidate(image, options, timings):
    from PIL import Image
    width, height = image.size
    top, right = int(height * 0.76), int(width * 0.72)
    if width >= height or right < 320 or height - top < 128:
        timings["compactSkipped"] = timings.get("compactSkipped", 0) + 1
        return None
    timings["compactAttempts"] = timings.get("compactAttempts", 0) + 1
    started = perf_counter()
    try:
        region = image.crop((0, top, right, height))
        original_width, original_height = region.size
        maximum = options.get("maxImageSide", 0)
        if maximum and max(region.size) > maximum:
            resized = perf_counter()
            ratio = maximum / max(region.size)
            region = region.resize((max(1, round(original_width * ratio)),
                                    max(1, round(original_height * ratio))), Image.Resampling.LANCZOS)
            timings["resizedRegions"] = timings.get("resizedRegions", 0) + 1
            timings["resizeMs"] = round(timings.get("resizeMs", 0) + (perf_counter() - resized) * 1000, 2)
        timings["detectorMaxRegions"] = timings.get("detectorMaxRegions", 0) + 1
        recognized = _recognize_region(region, 0, top, {**options, "detLimitType": "max"}, timings,
                                        original_width / region.width, original_height / region.height)
        recognized["clipped"] = any(point[0] <= 8 or point[0] >= right - 8
                                    or point[1] <= top + 8 or point[1] >= height - 8
                                    for box in recognized["boxes"] for point in box)
        return recognized
    finally:
        timings["compactMs"] = round(timings.get("compactMs", 0) + (perf_counter() - started) * 1000, 2)


def analyze_photo(path, original_name, options=None):
    from PIL import Image, ImageOps
    options = options or {}
    engine_settings = _engine_configuration(options)
    single_pass = options.get("singlePass", False)
    profile = options.get("regionProfile", "standard")
    if profile not in ("standard", "watermark", "compact"):
        raise ValueError("OCR裁剪模式须为standard、watermark或compact")
    maximum = options.get("maxImageSide", 0)
    if type(maximum) is not int or not 0 <= maximum <= 4096:
        raise ValueError("OCR图片长边须为0至4096的整数，0表示原尺寸")
    timings = {"initializationMs": 0, "initializations": 0, "inferenceMs": 0, "passes": 0,
               "singlePass": single_pass, "manualReviewNeeded": False,
               "cacheHits": 0, "cacheMisses": 0, "cacheEvictions": 0, "cacheInvalidations": 0,
               "cacheCapacity": options.get("modelCacheSize", 2), "cacheSize": 0,
               "maxImageSide": maximum, "resizeMs": 0, "resizedRegions": 0, "resizeFallbacks": 0,
               "detLimitType": engine_settings[3], "detLimitSideLen": engine_settings[2],
               "detectorMaxRegions": 0, "detectorFallbacks": 0}
    if profile == "compact":
        timings.update(compactAttempts=0, compactFallbacks=0, compactSkipped=0,
                       compactClipRejections=0, compactMs=0, compactMatched=False,
                       compactDetLimitType="max", compactDetLimitSideLen=engine_settings[2])
    with _engine_lock:
        _trim_model_cache(timings["cacheCapacity"], timings)
        timings["cacheSize"] = len(_engines)
    started = perf_counter()
    result = {"longitude": None, "latitude": None, "coordinateSource": "", "capturedAt": "", "capturedDate": "", "timePrecision": "date", "timeSource": "", "originalCollectorName": "", "address": "", "exif": {}, "ocr": {"text": "", "boxes": [], "scores": [], "engine": "RapidOCR", "modelVersion": str(options.get("modelVersion", "unspecified"))}, "filenameTime": filename_time(original_name), "warnings": [], "errors": []}
    with Image.open(path) as original:
        try:
            result["exif"] = _exif(original)
        except (ValueError, TypeError, KeyError, OSError) as error:
            result["warnings"].append("EXIF读取异常，请人工核查")
        image = ImageOps.exif_transpose(original).convert("RGB")
    timings["decodeMs"] = round((perf_counter() - started) * 1000, 2)
    result["ocr"]["timings"] = timings
    exif = result["exif"]
    if "latitude" in exif and "longitude" in exif:
        result.update({key: exif[key] for key in ("latitude", "longitude")})
        result["coordinateSource"] = "exif"
    if exif.get("capturedDate"):
        result.update({key: exif[key] for key in ("capturedAt", "capturedDate", "timePrecision")})
        result["timeSource"] = "exif"
        if not exif.get("offsetTimeOriginal"):
            result["warnings"].append("EXIF无时区，按北京时间解释，请核查")
    if not result["coordinateSource"] or not result["capturedDate"] or options.get("forceOcr"):
        width, height = image.size
        top = int(height * (0.55 if width > height else 0.65))
        right = int(width * (0.65 if width > height else 0.78))
        regions = []
        try:
            candidate = None
            if profile == "compact":
                try:
                    recognized = _compact_candidate(image, options, timings)
                    if recognized is not None:
                        if recognized["clipped"] and not single_pass:
                            timings["compactClipRejections"] += 1
                        if (recognized["coordinates"] and recognized["date"]
                                and recognized["collector"] and recognized["address"]
                                and not recognized["warnings"] and not recognized["clipped"]):
                            candidate = recognized
                            timings["compactMatched"] = True
                        elif single_pass:
                            candidate = recognized
                except Exception:
                    if single_pass:
                        raise
                    pass
                if timings["compactAttempts"] and candidate is None:
                    timings["compactFallbacks"] += 1
            if profile == "watermark":
                timings["watermarkMatched"] = False
                try:
                    recognized = _watermark_candidate(image, options, timings)
                    if (recognized["coordinates"] and recognized["date"]
                            and recognized["collector"] and recognized["address"]
                            and not recognized["warnings"] and not recognized["clipped"]):
                        candidate = recognized
                        timings["watermarkMatched"] = True
                    elif single_pass:
                        candidate = recognized
                except Exception:
                    if single_pass:
                        raise
                    # A template failure retains the existing ROI and full-image path.
                    pass
            if candidate is not None:
                if single_pass and candidate.get("clipped"):
                    candidate["warnings"].append("文字接近识别区域边缘，请对照原图手工核查")
                _apply_region(result, candidate)
            else:
                regions = [(image.crop((0, top, right, height)), 0, top), (image, 0, 0)]
            for region, left, upper in regions:
                _apply_region(result, _read_region(region, left, upper, options, timings))
                if single_pass or result["coordinateSource"] and result["capturedDate"]:
                    break
        except Exception as error:
            result["warnings"].append("OCR处理失败，请人工填写缺失字段（" + type(error).__name__ + "）")
    if not result["coordinateSource"]:
        result["warnings"].append("未识别坐标")
    if not result["capturedDate"]:
        result["warnings"].append("缺少真实拍摄日期，请人工确认")
    if result["filenameTime"] and result["capturedDate"] and not result["filenameTime"].startswith(result["capturedDate"]):
        result["warnings"].append("文件名日期与拍摄日期冲突")
    if single_pass:
        if not result["originalCollectorName"]:
            result["warnings"].append("未识别采集人，请手工填写")
        if not result["address"]:
            result["warnings"].append("未识别地点")
    timings["manualReviewNeeded"] = bool(result["warnings"] or not result["coordinateSource"]
                                         or not result["capturedDate"] or not result["originalCollectorName"]
                                         or not result["address"])
    return result
