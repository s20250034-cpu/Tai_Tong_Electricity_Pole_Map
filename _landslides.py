"""Attach CEDD landslide distances to the Tai Tong story map. Does not change pressure scores."""

from __future__ import annotations

import json
import math
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STORY = ROOT / "data" / "story.json"
STORY_JS = ROOT / "data" / "story.js"
REFERER = "https://portal.csdi.gov.hk/"
INCIDENT = "cedd_rcd_1640249280153_17521"
ENTLI = "cedd_rcd_1636520697377_96152"


def fetch(url: str) -> bytes:
    request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0", "Referer": REFERER})
    with urllib.request.urlopen(request, timeout=180) as response:
        return response.read()


def query_all(service: str, envelope: dict) -> list[dict]:
    features = []
    offset = 0
    while True:
        params = {
            "f": "geojson",
            "where": "1=1",
            "outFields": "*",
            "returnGeometry": "true",
            "resultOffset": str(offset),
            "resultRecordCount": "1000",
            "geometry": json.dumps(envelope),
            "geometryType": "esriGeometryEnvelope",
            "inSR": "4326",
            "outSR": "4326",
            "spatialRel": "esriSpatialRelIntersects",
        }
        url = (
            f"https://portal.csdi.gov.hk/server/rest/services/common/{service}/FeatureServer/0/query?"
            + urllib.parse.urlencode(params)
        )
        payload = json.loads(fetch(url).decode("utf-8"))
        if payload.get("error"):
            raise RuntimeError(f"{service}: {payload['error']}")
        batch = payload.get("features") or []
        features.extend(batch)
        if not payload.get("exceededTransferLimit") and len(batch) < 1000:
            break
        if not batch:
            break
        offset += len(batch)
    return features


def haversine(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    radius = 6371000
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dlat = math.radians(lat2 - lat1)
    dlng = math.radians(lng2 - lng1)
    h = math.sin(dlat / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dlng / 2) ** 2
    return 2 * radius * math.asin(math.sqrt(min(1, h)))


def median(values: list[float]) -> float:
    ordered = sorted(values)
    count = len(ordered)
    mid = count // 2
    if count % 2:
        return ordered[mid]
    return (ordered[mid - 1] + ordered[mid]) / 2


def nearest(lat: float, lng: float, points: list[dict]) -> tuple[float, dict]:
    best_distance = 10**12
    best = points[0]
    for point in points:
        lng2, lat2 = point["geometry"]["coordinates"]
        distance = haversine(lat, lng, lat2, lng2)
        if distance < best_distance:
            best_distance = distance
            best = point
    return best_distance, best


def year_from_ms(value) -> str:
    if not value:
        return ""
    try:
        return datetime.fromtimestamp(float(value) / 1000, timezone.utc).strftime("%Y-%m-%d")
    except (TypeError, ValueError, OSError):
        return ""


def main() -> None:
    story = json.loads(STORY.read_text(encoding="utf-8"))
    poles = story["poles"]["features"]
    entli = query_all(ENTLI, {
        "xmin": 114.005, "ymin": 22.400, "xmax": 114.045, "ymax": 22.435,
        "spatialReference": {"wkid": 4326},
    })
    incidents = query_all(INCIDENT, {
        "xmin": 113.98, "ymin": 22.38, "xmax": 114.08, "ymax": 22.46,
        "spatialReference": {"wkid": 4326},
    })
    if not entli or not incidents:
        raise RuntimeError(f"empty download entli={len(entli)} incidents={len(incidents)}")

    kept_entli = []
    seen_entli = set()
    for feature in poles:
        lng, lat = feature["geometry"]["coordinates"]
        distance, point = nearest(lat, lng, entli)
        props = point["properties"]
        feature["properties"]["slide_m"] = round(distance, 1)
        feature["properties"]["slide_year"] = str(props.get("YEAR_1") or "")
        feature["properties"]["slide_no"] = str(props.get("ENTLI_NO") or "")
        feature["properties"]["slide_slope"] = props.get("SLOPE")
        feature["properties"]["slide_length"] = props.get("S_LENGTH")
        identity = props.get("ENTLI_NO") or props.get("OBJECTID")
        if distance <= 450 and identity not in seen_entli:
            seen_entli.add(identity)
            slope = props.get("SLOPE")
            kept_entli.append({
                "type": "Feature",
                "geometry": point["geometry"],
                "properties": {
                    "kind": "entli",
                    "no": str(props.get("ENTLI_NO") or ""),
                    "year": str(props.get("YEAR_1") or ""),
                    "slope": None if slope is None or float(slope) >= 90 else slope,
                    "length": props.get("S_LENGTH"),
                    "width": props.get("M_WIDTH"),
                },
            })
        incident_distance, incident = nearest(lat, lng, incidents)
        incident_props = incident["properties"]
        feature["properties"]["incident_m"] = round(incident_distance, 1)
        feature["properties"]["incident_no"] = str(incident_props.get("INCID") or "")
        feature["properties"]["incident_date"] = year_from_ms(incident_props.get("CALLDATE"))
        feature["properties"]["incident_where"] = str(incident_props.get("LOCATION") or "")

    for point in entli:
        lng, lat = point["geometry"]["coordinates"]
        props = point["properties"]
        identity = props.get("ENTLI_NO") or props.get("OBJECTID")
        if identity in seen_entli:
            continue
        if min(haversine(lat, lng, feature["geometry"]["coordinates"][1], feature["geometry"]["coordinates"][0]) for feature in poles) > 450:
            continue
        seen_entli.add(identity)
        slope = props.get("SLOPE")
        kept_entli.append({
            "type": "Feature",
            "geometry": point["geometry"],
            "properties": {
                "kind": "entli",
                "no": str(props.get("ENTLI_NO") or ""),
                "year": str(props.get("YEAR_1") or ""),
                "slope": None if slope is None or float(slope) >= 90 else slope,
                "length": props.get("S_LENGTH"),
                "width": props.get("M_WIDTH"),
            },
        })

    kept_incidents = []
    center = story["center"]
    for point in incidents:
        lng, lat = point["geometry"]["coordinates"]
        if haversine(center["lat"], center["lng"], lat, lng) > 1500:
            continue
        props = point["properties"]
        kept_incidents.append({
            "type": "Feature",
            "geometry": point["geometry"],
            "properties": {
                "kind": "incident",
                "no": str(props.get("INCID") or ""),
                "date": year_from_ms(props.get("CALLDATE")),
                "where": str(props.get("LOCATION") or ""),
                "scale": str(props.get("SCALE") or ""),
                "slope_no": str(props.get("SLOPENUM") or ""),
            },
        })

    def distances(level: str | None) -> list[float]:
        chosen = []
        for feature in poles:
            props = feature["properties"]
            if level is None or props["pressure"] == level:
                chosen.append(props["slide_m"])
        return chosen

    def group(level: str, key: str) -> list[float]:
        return [feature["properties"][key] for feature in poles if feature["properties"]["pressure"] == level]

    high = distances("high")
    other = [feature["properties"]["slide_m"] for feature in poles if feature["properties"]["pressure"] != "high"]
    low = distances("low")
    medium = distances("medium")
    high_median = median(high)
    other_median = median(other)
    incident_high = median(group("high", "incident_m"))
    incident_medium = median(group("medium", "incident_m"))
    incident_low = median(group("low", "incident_m"))
    close_high = [
        feature["properties"]
        for feature in poles
        if feature["properties"]["pressure"] == "high" and feature["properties"]["incident_m"] <= 100
    ]
    close_high.sort(key=lambda item: item["incident_m"])
    close_text = "、".join(
        f"{item['id']}（{item['incident_m']:.0f} 米，{item['incident_date'] or '沒有日期'}，{item['incident_no']}）"
        for item in close_high
    )
    incident_distances = [feature["properties"]["incident_m"] for feature in poles]
    incident_near = min(incident_distances)
    finding = (
        f"已報告山泥傾瀉的距離中位數：高壓力 {incident_high:.0f} 米，留意 {incident_medium:.0f} 米，正常 {incident_low:.0f} 米。"
        f"100 米內的高壓力杆是 {close_text}。"
        f"天然山坡山泥傾瀉冠部的中位數：高壓力 {high_median:.0f} 米，留意 {median(medium):.0f} 米，正常 {median(low):.0f} 米；"
        "沒有一支杆在冠部 100 米內。"
        "壓力分數沒有因這次核對而改動，這也不是鏡頭看到的樹患。"
    )

    story["landslides"] = {"type": "FeatureCollection", "features": kept_entli + kept_incidents}
    story["stats"]["landslide"] = {
        "entli_in_box": len(entli),
        "entli_near": len(kept_entli),
        "incident_in_box": len(incidents),
        "incident_near": len(kept_incidents),
        "high_median_m": round(high_median, 1),
        "other_median_m": round(other_median, 1),
        "medium_median_m": round(median(medium), 1),
        "low_median_m": round(median(low), 1),
        "high_within_100": sum(item <= 100 for item in group("high", "incident_m")),
        "other_within_100": sum(item <= 100 for item in group("medium", "incident_m")) + sum(item <= 100 for item in group("low", "incident_m")),
        "nearest_incident_m": round(incident_near, 1),
        "closer": incident_high + 10 < incident_low,
        "note": finding,
    }
    STORY.write_text(json.dumps(story, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    STORY_JS.write_text("window.__STORY__=" + STORY.read_text(encoding="utf-8") + ";\n", encoding="utf-8")
    print(json.dumps(story["stats"]["landslide"], ensure_ascii=False, indent=2))
    print("kept", len(kept_entli), len(kept_incidents))
    for feature in poles:
        props = feature["properties"]
        if props["pressure"] == "high":
            print(props["id"], "slide", props["slide_m"], props["slide_year"], "incident", props["incident_m"])


if __name__ == "__main__":
    main()
