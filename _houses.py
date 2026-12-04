"""Mark poles that sit beside a village building so the map can prompt a household notice."""

from __future__ import annotations

import json
import math
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STORY = ROOT / "data" / "story.json"
STORY_JS = ROOT / "data" / "story.js"
SERVICE = "landsd_rcd_1637211194312_35158"
REFERER = "https://portal.csdi.gov.hk/"
NOTICE_M = 15
DWELLING = {"Tower", "Temporary Structure"}
KIND = {"Tower": "樓宇", "Temporary Structure": "臨時構築物", "Open-sided Structure": "開敞構築物"}


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": REFERER})
    with urllib.request.urlopen(request, timeout=180) as response:
        return response.read()


def query_all(envelope: dict) -> list[dict]:
    features = []
    offset = 0
    while True:
        params = {
            "f": "geojson",
            "where": "Status='Active'",
            "outFields": "BuildingBlockType,BuildingNameTC,TopHeight,BaseHeight",
            "returnGeometry": "true",
            "resultOffset": str(offset),
            "resultRecordCount": "500",
            "geometry": json.dumps(envelope),
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "outSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
        }
        url = (
            f"https://portal.csdi.gov.hk/server/rest/services/common/{SERVICE}/FeatureServer/0/query?"
            + urllib.parse.urlencode(params)
        )
        payload = json.loads(fetch(url).decode("utf-8"))
        if payload.get("error"):
            raise RuntimeError(payload["error"])
        batch = payload.get("features") or []
        features.extend(batch)
        if not payload.get("exceededTransferLimit") and len(batch) < 500:
            break
        if not batch:
            break
        offset += len(batch)
    return features


def rings_of(geometry: dict) -> list[list[list[float]]]:
    kind = geometry["type"]
    coords = geometry["coordinates"]
    if kind == "Polygon":
        return coords
    if kind == "MultiPolygon":
        return [ring for polygon in coords for ring in polygon]
    return []


def inside(lng: float, lat: float, rings: list[list[list[float]]]) -> bool:
    hit = False
    for ring in rings:
        count = 0
        for index, start in enumerate(ring):
            end = ring[(index + 1) % len(ring)]
            x1, y1 = start
            x2, y2 = end
            if (y1 > lat) == (y2 > lat):
                continue
            cross = (x2 - x1) * (lat - y1) / (y2 - y1) + x1
            if lng < cross:
                count += 1
        if count % 2 == 1:
            hit = not hit
    return hit


def to_xy(lat: float, lng: float, lat0: float, lng0: float) -> tuple[float, float]:
    return (
        (lng - lng0) * 111320 * math.cos(math.radians(lat0)),
        (lat - lat0) * 110540,
    )


def segment_distance(lat: float, lng: float, a: list[float], b: list[float]) -> float:
    ax, ay = to_xy(a[1], a[0], lat, lng)
    bx, by = to_xy(b[1], b[0], lat, lng)
    dx, dy = bx - ax, by - ay
    length2 = dx * dx + dy * dy
    if length2 == 0:
        return math.hypot(ax, ay)
    t = max(0.0, min(1.0, - (ax * dx + ay * dy) / length2))
    return math.hypot(ax + dx * t, ay + dy * t)


def distance_to(lat: float, lng: float, geometry: dict) -> float:
    rings = rings_of(geometry)
    if not rings:
        return 10**9
    if inside(lng, lat, rings):
        return 0.0
    best = 10**9
    for ring in rings:
        for index in range(len(ring) - 1):
            best = min(best, segment_distance(lat, lng, ring[index], ring[index + 1]))
    return best


def bbox(geometry: dict) -> tuple[float, float, float, float]:
    points = [point for ring in rings_of(geometry) for point in ring]
    lngs = [point[0] for point in points]
    lats = [point[1] for point in points]
    return min(lngs), min(lats), max(lngs), max(lats)


def round_geometry(geometry: dict) -> dict:
    def pair(point):
        return [round(point[0], 6), round(point[1], 6)]

    if geometry["type"] == "Polygon":
        return {"type": "Polygon", "coordinates": [[pair(point) for point in ring] for ring in geometry["coordinates"]]}
    return {
        "type": "MultiPolygon",
        "coordinates": [[[pair(point) for point in ring] for ring in polygon] for polygon in geometry["coordinates"]],
    }


def main() -> None:
    story = json.loads(STORY.read_text(encoding="utf-8"))
    poles = story["poles"]["features"]
    lngs = [feature["geometry"]["coordinates"][0] for feature in poles]
    lats = [feature["geometry"]["coordinates"][1] for feature in poles]
    pad = 0.0008
    buildings = query_all({
        "xmin": min(lngs) - pad,
        "ymin": min(lats) - pad,
        "xmax": max(lngs) + pad,
        "ymax": max(lats) + pad,
        "spatialReference": {"wkid": 4326},
    })
    prepared = []
    for feature in buildings:
        props = feature["properties"]
        kind = props.get("BuildingBlockType") or ""
        if kind not in DWELLING:
            continue
        box = bbox(feature["geometry"])
        prepared.append((feature, box))

    kept = {}
    buckets = {10: 0, 15: 0, 20: 0, 30: 0}
    for feature in poles:
        lng, lat = feature["geometry"]["coordinates"]
        best = None
        best_distance = 10**9
        for building, box in prepared:
            if lng < box[0] - 0.0004 or lng > box[2] + 0.0004 or lat < box[1] - 0.0004 or lat > box[3] + 0.0004:
                if best_distance < 40:
                    continue
            distance = distance_to(lat, lng, building["geometry"])
            if distance < best_distance:
                best_distance = distance
                best = building
        props = feature["properties"]
        info = best["properties"] if best else {}
        kind = info.get("BuildingBlockType") or ""
        name = info.get("BuildingNameTC") or ""
        height = info.get("TopHeight")
        props["house_m"] = None if best is None else round(best_distance, 1)
        props["house_kind"] = KIND.get(kind, kind)
        props["house_name"] = name
        props["house_height"] = height
        props["notify"] = best is not None and best_distance <= NOTICE_M
        if props["house_m"] is not None:
            for limit in buckets:
                if props["house_m"] <= limit:
                    buckets[limit] += 1
        if props["notify"] and best is not None:
            identity = info.get("BuildingCSUID") or id(best)
            kept[identity] = {
                "type": "Feature",
                "geometry": round_geometry(best["geometry"]),
                "properties": {
                    "kind": props["house_kind"],
                    "name": name,
                    "height": height,
                },
            }

    notice_count = sum(feature["properties"]["notify"] for feature in poles)
    story["houses"] = {"type": "FeatureCollection", "features": list(kept.values())}
    story["stats"]["notice"] = {
        "meters": NOTICE_M,
        "count": notice_count,
        "buckets": buckets,
        "buildings": len(prepared),
        "note": (
            f"地政總署建築物裡，樓宇和臨時構築物當成可能有人住。"
            f"{NOTICE_M} 米內有這種建築物的杆有 {notice_count} 支，點開會提示巡檢前先通知附近村民。"
            "資料沒有住戶姓名，只知道建築物類型和名稱。"
        ),
    }
    text = json.dumps(story, ensure_ascii=False, separators=(",", ":"))
    STORY.write_text(text, encoding="utf-8")
    STORY_JS.write_text("window.__STORY__=" + text + ";\n", encoding="utf-8")
    print("buildings", len(prepared), "kept", len(kept), "notify", notice_count, "buckets", buckets)
    samples = [feature["properties"] for feature in poles if feature["properties"]["notify"]]
    samples.sort(key=lambda item: item["house_m"])
    for item in samples[:12]:
        print(item["id"], item["house_m"], item["house_kind"], item["house_name"], item["pressure"])


if __name__ == "__main__":
    main()
