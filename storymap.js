(function initDashboard() {
  const COLOR = { low: "#3d7ed8", medium: "#f0a202", high: "#e23d3d" };
  const STATUS = { low: "正常", medium: "留意", high: "有問題" };
  const MAPS_KEY = "AIzaSyA4P0k_kY59L1yvHJMCKK__bY_RmXoGbEQ";
  const left = document.getElementById("left");
  const right = document.getElementById("right");
  const mapTitle = document.getElementById("map-title");
  const streetView = document.getElementById("street-view");
  const streetTitle = document.getElementById("street-title");
  const streetPano = document.getElementById("street-pano");
  const streetNote = document.getElementById("street-note");

  function loadMaps() {
    if (window.google && google.maps && google.maps.StreetViewService) {
      return Promise.resolve();
    }
    if (!loadMaps.promise) {
      loadMaps.promise = new Promise((resolve, reject) => {
        window.initStoryStreet = () => resolve();
        const script = document.createElement("script");
        script.src = `https://maps.googleapis.com/maps/api/js?key=${MAPS_KEY}&language=zh-HK&region=HK&v=weekly&callback=initStoryStreet`;
        script.onerror = () => reject(new Error("街景載入失敗"));
        document.head.appendChild(script);
      });
    }
    return loadMaps.promise;
  }

  function headingToward(from, to) {
    const lat1 = from.lat * Math.PI / 180;
    const lat2 = to.lat * Math.PI / 180;
    const delta = (to.lng - from.lng) * Math.PI / 180;
    const y = Math.sin(delta) * Math.cos(lat2);
    const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(delta);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function streetViewpointUrl(lat, lng, heading) {
    const viewpoint = `${Number(lat).toFixed(6)},${Number(lng).toFixed(6)}`;
    let url = `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${encodeURIComponent(viewpoint)}&pitch=10&fov=75`;
    if (Number.isFinite(heading)) {
      url += `&heading=${Math.round(heading)}`;
    }
    return url;
  }

  function findStreetPano(pole) {
    const service = new google.maps.StreetViewService();
    const points = [{ lat: pole.lat, lng: pole.lng }];
    [70, 140].forEach((meters) => {
      for (let step = 0; step < 8; step += 1) {
        const bearing = step * Math.PI / 4;
        points.push({
          lat: pole.lat + (Math.cos(bearing) * meters) / 111320,
          lng: pole.lng + (Math.sin(bearing) * meters) / (111320 * Math.cos(pole.lat * Math.PI / 180)),
        });
      }
    });
    return Promise.all(points.map((point) => new Promise((resolve) => {
      service.getPanorama({
        location: point,
        radius: 40,
        source: google.maps.StreetViewSource.OUTDOOR,
        preference: google.maps.StreetViewPreference.NEAREST,
      }, (data, status) => {
        if (status !== "OK" || !data || !data.location || !data.location.pano || !data.location.latLng) {
          resolve(null);
          return;
        }
        if (!Array.isArray(data.links) || !data.links.length || !String(data.copyright || "").includes("Google")) {
          resolve(null);
          return;
        }
        const panoPos = { lat: data.location.latLng.lat(), lng: data.location.latLng.lng() };
        const north = (panoPos.lat - pole.lat) * 111320;
        const east = (panoPos.lng - pole.lng) * 111320 * Math.cos(pole.lat * Math.PI / 180);
        resolve({ pano: data.location.pano, panoPos, distance: Math.hypot(north, east) });
      });
    }))).then((found) => found.filter(Boolean).sort((a, b) => a.distance - b.distance)[0] || null);
  }

  function aimedStreetUrl(pole, best) {
    if (!best) {
      return streetViewpointUrl(pole.lat, pole.lng);
    }
    const heading = Math.round(headingToward(best.panoPos, pole));
    const viewpoint = `${best.panoPos.lat.toFixed(6)},${best.panoPos.lng.toFixed(6)}`;
    return "https://www.google.com/maps/@?api=1&map_action=pano"
      + `&pano=${encodeURIComponent(best.pano)}`
      + `&viewpoint=${encodeURIComponent(viewpoint)}`
      + `&heading=${heading}&pitch=12&fov=70`;
  }

  document.getElementById("street-close").addEventListener("click", () => {
    streetView.hidden = true;
  });
  streetView.addEventListener("click", (event) => {
    if (event.target === streetView) {
      streetView.hidden = true;
    }
  });

  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));
  }

  const storyPromise = window.__STORY__
    ? Promise.resolve(window.__STORY__)
    : fetch("data/story.json").then((response) => {
      if (!response.ok) {
        throw new Error("讀不到圖層");
      }
      return response.json();
    });
  storyPromise.then(render)
    .catch((error) => {
      left.innerHTML = `<p class="loading">${escapeHtml(error.message)}</p>`;
      right.innerHTML = `<p class="loading">圖層資料要和這個頁面放在同一個資料夾。</p>`;
    });

  function render(story) {
    const stats = story.stats;
    const polesData = story.poles.features.map((feature) => feature.properties);
    const problems = polesData
      .filter((item) => item.pressure === "high")
      .sort((a, b) => b.pressure_score - a.pressure_score);

    left.innerHTML = `
      <h2>圖例</h2>
      <ul class="legend">
        <li><i class="dot" style="background:#e23d3d"></i>高，兩項都有</li>
        <li><i class="dot" style="background:#f0c400"></i>中，只有一項</li>
        <li><i class="dot" style="background:#2f9e4f"></i>低，兩項都沒有</li>
        <li><i class="dot tower"></i>大電塔</li>
      </ul>
      <ul class="layers">
        <li><label><input type="checkbox" id="combine-risk">疊加風險</label></li>
        <li><label><input type="checkbox" id="notice-open">提前通知</label></li>
        <li><label><input type="checkbox" data-layer="towers" checked>大電塔</label></li>
        <li><label><input type="checkbox" data-layer="slopes">已登記斜坡</label></li>
        <li><label><input type="checkbox" data-layer="landslides">山泥傾瀉</label></li>
        <li><label><input type="checkbox" data-layer="bbq">香港郊野燒烤場</label></li>
        <li><label><input type="checkbox" data-layer="veb">鄰近鄉村範圍</label></li>
        <li><label><input type="checkbox" data-layer="landuse">2026 土地利用</label></li>
        <li><label><input type="checkbox" data-layer="labels" checked>中文地名</label></li>
        <li><label><input type="checkbox" data-layer="imagery">衛星底圖</label></li>
      </ul>
    `;

    const map = L.map("map", { zoomControl: true }).setView([story.center.lat, story.center.lng], 16);
    map.createPane("landuse");
    const landusePane = map.getPane("landuse");
    landusePane.style.zIndex = "210";
    landusePane.style.pointerEvents = "none";
    map.createPane("places");
    map.getPane("places").style.zIndex = "230";
    const basemap = L.tileLayer("https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/basemap/WGS84/{z}/{x}/{y}.png", {
      maxZoom: 20,
      attribution: "地圖：地政總署",
    }).addTo(map);
    const imagery = L.tileLayer("https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/imagery/WGS84/{z}/{x}/{y}.png", {
      maxZoom: 20,
      attribution: "衛星：地政總署",
    });
    const labels = L.tileLayer("https://mapapi.geodata.gov.hk/gs/api/v1.0.0/xyz/label/hk/tc/WGS84/{z}/{x}/{y}.png", {
      maxZoom: 20,
      pane: "places",
      attribution: "地名：地政總署",
    }).addTo(map);
    const landuse = L.layerGroup();
    let landuseOverlay = null;
    let landuseToken = 0;
    let landuseTimer = 0;
    function refreshLanduse(attempt) {
      if (!map.hasLayer(landuse)) {
        return;
      }
      if (!attempt) {
        landuseToken += 1;
      }
      const token = landuseToken;
      const size = map.getSize();
      if (size.x < 2 || size.y < 2) {
        return;
      }
      const bounds = map.getBounds();
      const nw = map.options.crs.project(bounds.getNorthWest());
      const se = map.options.crs.project(bounds.getSouthEast());
      const ratio = Math.min(2, window.devicePixelRatio || 1);
      const scale = Math.min(1, 1800 / (size.x * ratio), 1800 / (size.y * ratio));
      const width = Math.max(1, Math.round(size.x * ratio * scale));
      const height = Math.max(1, Math.round(size.y * ratio * scale));
      const bbox = [nw.x, se.y, se.x, nw.y].map((n) => n.toFixed(2)).join(",");
      const url = "https://portal.csdi.gov.hk/server/rest/services/common/pland_rcd_1634024370851_27769/MapServer/export"
        + `?bbox=${bbox}&bboxSR=3857&imageSR=3857&size=${width},${height}`
        + "&format=png32&transparent=true&layers=show:0&dpi=96&f=image";
      const img = new Image();
      img.onload = () => {
        if (token !== landuseToken || !map.hasLayer(landuse)) {
          return;
        }
        const next = L.imageOverlay(url, bounds, {
          opacity: 0.55,
          interactive: false,
          pane: "landuse",
          className: "landuse-sheet",
        });
        next.addTo(landuse);
        if (landuseOverlay) {
          landuse.removeLayer(landuseOverlay);
        }
        landuseOverlay = next;
      };
      img.onerror = () => {
        if (token !== landuseToken || !map.hasLayer(landuse)) {
          return;
        }
        if (attempt < 2) {
          window.setTimeout(() => refreshLanduse(attempt + 1), 600);
        }
      };
      img.src = url;
    }
    map.on("moveend", () => {
      if (!map.hasLayer(landuse)) {
        return;
      }
      window.clearTimeout(landuseTimer);
      landuseTimer = window.setTimeout(() => refreshLanduse(0), 80);
    });

    const slopes = L.geoJSON(story.slopes, {
      style: { color: "#c9842a", weight: 1, fillColor: "#e2a15a", fillOpacity: 0.25 },
      onEachFeature(feature, layer) {
        const props = feature.properties;
        layer.bindPopup(`<b>已登記斜坡</b><br>${escapeHtml(props.SLOPE_NO || "")}<br>${escapeHtml(props.LOCATION || "")}`);
      },
    });
    const veb = L.geoJSON(story.veb, {
      style: { color: "#2d8aa8", weight: 1.5, dashArray: "4 4", fillOpacity: 0.05 },
      onEachFeature(feature, layer) {
        layer.bindPopup(`<b>認可鄉村範圍</b><br>${escapeHtml(feature.properties.Title_TraditionalChinese)}`);
      },
    });
    const bbq = L.geoJSON(story.bbq, {
      pointToLayer: (feature, latlng) => L.circleMarker(latlng, {
        radius: 6, color: "#fff", weight: 1, fillColor: "#d4534e", fillOpacity: 1,
      }),
      onEachFeature(feature, layer) {
        layer.bindPopup(`<b>${escapeHtml(feature.properties.SITE_NAME_TC)}</b><br>${escapeHtml(feature.properties.COUNTRY_PARK_TC)}`);
      },
    });
    const landslides = L.geoJSON(story.landslides, {
      pointToLayer(feature, latlng) {
        const incident = feature.properties.kind === "incident";
        return L.circleMarker(latlng, {
          radius: incident ? 7 : 5,
          color: "#fff",
          weight: 1.5,
          fillColor: incident ? "#6b2d5c" : "#8a5a2a",
          fillOpacity: 0.95,
        });
      },
      onEachFeature(feature, layer) {
        const props = feature.properties;
        if (props.kind === "incident") {
          layer.bindPopup(
            `<b>已報告山泥傾瀉</b><br>${escapeHtml(props.no)}<br>${escapeHtml(props.date || "沒有日期")}`
            + `<br>${escapeHtml(props.where)}<br>紀錄規模 ${escapeHtml(props.scale || "沒有")}`,
          );
          return;
        }
        const slope = props.slope == null ? "沒有" : `${props.slope} 度`;
        layer.bindPopup(
          `<b>天然山坡山泥傾瀉冠部</b><br>${escapeHtml(props.no)}<br>${escapeHtml(props.year)} 年`
          + `<br>斜度 ${escapeHtml(slope)}<br>痕跡長 ${escapeHtml(props.length)} 米`,
        );
      },
    });
    const towers = L.geoJSON(story.towers, {
      pointToLayer(feature, latlng) {
        return L.marker(latlng, {
          icon: L.divIcon({
            className: "tower-pin",
            html: `<div class="tower-mark"><b>大電塔 ${escapeHtml(feature.properties.id)}</b><i></i></div>`,
            iconSize: [72, 36],
            iconAnchor: [36, 36],
          }),
          zIndexOffset: 500,
        });
      },
      onEachFeature(feature, layer) {
        const props = feature.properties;
        const latText = feature.geometry.coordinates[1].toFixed(6);
        const lngText = feature.geometry.coordinates[0].toFixed(6);
        layer.bindPopup(
          `<div class="pole-pop">`
          + `<strong>大電塔 ${escapeHtml(props.id)}</strong>`
          + `<p>400kV 高壓電塔，不是村內電線杆。村心${escapeHtml(props.bearing)}方約 ${props.meters} 米，靠近${escapeHtml(props.near)}。</p>`
          + `<table>`
          + `<tr><th>座標</th><td>${latText}, ${lngText}</td></tr>`
          + `</table>`
          + `</div>`,
          { className: "pole-popup", maxWidth: 300 },
        );
      },
    }).addTo(map);

    const houses = L.geoJSON(story.houses, {
      style: { color: "#8a6a3b", weight: 1, fillColor: "#e6c48a", fillOpacity: 0.45 },
      onEachFeature(feature, layer) {
        const props = feature.properties;
        layer.bindPopup(`<b>${escapeHtml(props.kind || "建築物")}</b><br>${escapeHtml(props.name || "沒有名稱")}<br>這是建築物資料，不是住戶姓名。`);
      },
    });

    const markers = {};
    const poles = L.geoJSON(story.poles, {
      pointToLayer(feature, latlng) {
        return L.circleMarker(latlng, combinedStyle(feature.properties));
      },
      onEachFeature(feature, layer) {
        const props = feature.properties;
        markers[props.id] = layer;
        const latText = feature.geometry.coordinates[1].toFixed(6);
        const lngText = feature.geometry.coordinates[0].toFixed(6);
        layer.bindPopup(
          `<div class="pole-pop">`
          + `<strong>電線杆 ${escapeHtml(props.id)} · ${STATUS[props.pressure]}</strong>`
          + `<p>${escapeHtml(props.why)}</p>`
          + `<p>${escapeHtml(props.notice || "")}</p>`
          + `<table>`
          + `<tr><th>地政編號</th><td>${escapeHtml(props.ib1000)}</td></tr>`
          + `<tr><th>座標</th><td>${latText}, ${lngText}</td></tr>`
          + `<tr><th>分數</th><td>${props.pressure_score}</td></tr>`
          + `<tr><th>最近斜坡</th><td>${props.slope_m == null ? "沒有" : `${props.slope_m} 米`}</td></tr>`
          + `<tr><th>最近山泥傾瀉</th><td>${props.incident_m == null ? "沒有" : `${props.incident_m} 米`}</td></tr>`
          + `<tr><th>事故編號</th><td>${escapeHtml(props.incident_no || "沒有")}</td></tr>`
          + `<tr><th>疊加</th><td>${props.combined === "both" ? "高，兩項都有" : props.combined === "one" ? "中，只有一項" : "低，兩項都沒有"}</td></tr>`
          + `<tr><th>最近村屋</th><td>${props.house_m == null ? "沒有" : `${props.house_m} 米`}</td></tr>`
          + `<tr><th>最近燒烤場</th><td>${props.bbq_m == null ? "沒有" : `${props.bbq_m} 米`}</td></tr>`
          + `<tr><th>最近電線杆</th><td>${props.nn_m == null ? "沒有" : `${props.nn_m} 米`}</td></tr>`
          + `<tr><th>鄉村界</th><td>${props.in_village ? "十八鄉大棠界內" : "界外"}</td></tr>`
          + `</table>`
          + `<button type="button" class="view-pole" data-view="${escapeHtml(props.id)}">查看這個電線桿</button>`
          + `</div>`,
          { className: "pole-popup", maxWidth: 320, autoPanPadding: [24, 24] },
        );
        layer.on("click", () => showPole(props.id));
        if (props.combined === "both") {
          layer.bindTooltip(`雙高 ${props.id}`, {
            permanent: true,
            direction: "top",
            className: "problem-tip",
            offset: [0, -6],
          });
        }
      },
    }).addTo(map);

    const groups = { slopes, veb, towers, bbq, labels, landuse, imagery, landslides, houses };
    function setLayer(key, visible) {
      const layer = groups[key];
      const box = left.querySelector(`input[data-layer="${key}"]`);
      if (key === "imagery") {
        if (visible) {
          if (map.hasLayer(basemap)) {
            map.removeLayer(basemap);
          }
          imagery.addTo(map);
          imagery.bringToBack();
        } else {
          if (map.hasLayer(imagery)) {
            map.removeLayer(imagery);
          }
          if (!map.hasLayer(basemap)) {
            basemap.addTo(map);
            basemap.bringToBack();
          }
        }
      } else if (key === "landuse") {
        if (visible) {
          if (!map.hasLayer(landuse)) {
            landuse.addTo(map);
          }
          refreshLanduse(0);
        } else {
          window.clearTimeout(landuseTimer);
          landuseToken += 1;
          if (landuseOverlay) {
            landuse.removeLayer(landuseOverlay);
            landuseOverlay = null;
          }
          if (map.hasLayer(landuse)) {
            map.removeLayer(landuse);
          }
        }
      } else if (visible && !map.hasLayer(layer)) {
        layer.addTo(map);
        if (key === "landslides" || key === "houses") {
          poles.bringToFront();
        }
        if (key === "labels") {
          labels.bringToFront();
        }
      } else if (!visible && map.hasLayer(layer)) {
        map.removeLayer(layer);
      }
      if (box) {
        box.checked = visible;
      }
    }

    function setStandingTip(marker, text) {
      const current = marker.getTooltip();
      if (!text) {
        if (current) {
          marker.unbindTooltip();
        }
        return;
      }
      if (!current) {
        marker.bindTooltip(text, {
          permanent: true,
          direction: "top",
          className: "problem-tip",
          offset: [0, -6],
        });
        return;
      }
      marker.setTooltipContent(text);
      marker.openTooltip();
    }

    function showProblemsOnly(onlyProblems) {
      if (combineOn) {
        return;
      }
      poles.eachLayer((marker) => {
        const props = marker.feature.properties;
        const level = props.pressure;
        const visible = !onlyProblems || level !== "low";
        const style = onlyProblems ? storyPoleStyle(props) : combinedStyle(props);
        marker.setStyle({
          ...style,
          opacity: visible ? 1 : 0,
          fillOpacity: visible ? 1 : 0,
        });
        const tip = onlyProblems && visible && level === "high"
          ? `有問題 ${props.id}`
          : (!onlyProblems && props.combined === "both" ? `雙高 ${props.id}` : "");
        setStandingTip(marker, tip);
      });
    }

    function fitAll() {
      map.invalidateSize();
      map.fitBounds(L.featureGroup([poles, towers]).getBounds().pad(0.14));
    }

    function fitProblems() {
      map.invalidateSize();
      const group = L.featureGroup(problems.map((item) => markers[item.id]));
      map.fitBounds(group.getBounds().pad(0.45));
    }

    function problemList() {
      return `
        <h2>有問題的電線杆</h2>
        <div class="counts">
          <div class="count high"><b>${stats.levels.high}</b><span>有問題</span></div>
          <div class="count medium"><b>${stats.levels.medium}</b><span>留意</span></div>
          <div class="count"><b>${stats.levels.low}</b><span>正常</span></div>
        </div>
        <ul class="pole-list">
          ${problems.map((item) => `
            <li><button type="button" data-pole="${item.id}">
              <strong>杆 ${item.id}</strong>
              <small>分數 ${item.pressure_score} · 斜坡 ${item.slope_m} 米 · 事故 ${item.incident_m} 米</small>
            </button></li>
          `).join("")}
        </ul>
        <p class="loading">紅色標籤是要先巡的 ${stats.levels.high} 支。橙色是留意。藍色是正常。等級來自位置推斷，還未用鏡頭逐支覆核。</p>
        <p class="loading">${escapeHtml(stats.landslide.note)}</p>
      `;
    }

    function notesPanel() {
      return `
        <div class="note">
          <h2>說明</h2>
          <p>133 支電線杆來自地政總署 iB1000，都在大棠村心 400 米內。紅色「有問題」是分數 45 或以上的 ${stats.levels.high} 支：${problems.map((item) => item.id).join("、")}。</p>
          <h3>怎樣判定有問題</h3>
          <ul>
            <li>靠近已登記斜坡會加分。</li>
            <li>靠近大欖郊野公園的大棠燒烤場會加分。</li>
            <li>離開其他電線杆較遠會加分。</li>
          </ul>
          <h3>山泥傾瀉核對</h3>
          <p>${escapeHtml(stats.landslide.note)} 左邊可打開「山泥傾瀉」：紫色是土木工程拓展署已報告的事故，棕色是天然山坡山泥傾瀉冠部。</p>
          <h3>提前通知</h3>
          <p>${escapeHtml(stats.notice.note)} 左邊勾選「提前通知」會列出要先打招呼的杆，並畫出旁邊的建築物。</p>
          <h3>疊加風險</h3>
          <p>${escapeHtml(stats.combined.note)} 左邊勾選「疊加風險」後，紅色是兩項都有，黃色是只有一項，綠色是兩項都沒有。</p>
          <h3>分布</h3>
          <p>杆與杆平均相距 ${stats.mean_nn_m} 米，最近鄰指數 ${stats.nn_ratio}。村心以南的中或高壓力佔 ${Math.round(stats.medium_or_high_south * 100)}%，以北佔 ${Math.round(stats.medium_or_high_north * 100)}%。</p>
          <h3>局限</h3>
          <p>這不是鏡頭已經看到的樹患。CSDI 的郊野公園層是名稱點，所以用公園內的燒烤場代表東南邊緣。大電塔是 400kV 高壓塔，和村內電線杆不同。查看電線杆時的街景是地政總署街景 360，拍攝點在行車路上。</p>
        </div>
      `;
    }

    function layerPanel() {
      return `
        <div class="note">
          <h2>圖層</h2>
          <ul>
            <li>電線杆：地政總署 iB1000</li>
            <li>斜坡：土木工程拓展署已登記人造斜坡</li>
            <li>山泥傾瀉：土木工程拓展署已報告事故，以及天然山坡山泥傾瀉資料增訂目錄</li>
            <li>村屋：地政總署建築物。樓宇和臨時構築物用來判斷要不要提前通知村民，公廁和學校不算住戶</li>
            <li>燒烤場：漁農自然護理署，位於大欖郊野公園</li>
            <li>鄉村範圍：地政總署認可鄉村範圍</li>
            <li>土地利用：規劃署 2021 年格網</li>
            <li>大電塔 A 至 D：平台實地對位的 400kV 高壓塔</li>
          </ul>
          <p>在左邊勾選圖層。底圖預設是地政總署彩色地圖。</p>
        </div>
      `;
    }

    const panels = {
      spread: problemList,
      problem: problemList,
      layers: layerPanel,
      notes: notesPanel,
    };
    const polesById = Object.fromEntries(story.poles.features.map((feature) => [feature.properties.id, {
      ...feature.properties,
      lat: feature.geometry.coordinates[1],
      lng: feature.geometry.coordinates[0],
    }]));
    let currentTab = "spread";
    let currentPoleId = "";
    const streetDock = document.getElementById("street-dock");
    const streetReturn = document.getElementById("street-return");
    const streetTitle = document.getElementById("street-dock-title");
    const streetNoteDock = document.getElementById("street-dock-note");
    const STREETSCAPE_KEY = "3967f8f365694e0798af3e7678509421";
    let streetscape = null;
    let streetscapePromise = null;
    let panoPack = null;
    let walkHeading = 0;
    const panoReady = (window.__PANOS__
      ? Promise.resolve(window.__PANOS__)
      : fetch("data/panos.json").then((response) => response.json()))
      .then((data) => {
        panoPack = data;
      });
    proj4.defs(
      "EPSG:2326",
      "+proj=tmerc +lat_0=22.31213333333334 +lon_0=114.1785555555556 +k=1 +x_0=836694.05 +y_0=819069.8 +ellps=intl +towgs84=-162.619,-276.959,-161.764,0.067753,-2.24365,-1.15883,-1.09425 +units=m +no_defs",
    );
    const originalFetch = window.fetch.bind(window);

    function recordToPano(row) {
      return {
        panoId: row[3],
        layerId: row[9],
        panoName: row[4],
        url: panoPack.urls[row[8]],
        z: row[2],
        rotationX: row[5],
        rotationY: row[6],
        rotationZ: row[7],
        geom: JSON.stringify({ type: "Point", coordinates: [row[0], row[1], row[2]] }),
      };
    }

    function nearestRecord(lat, lng) {
      const found = nearbyRecords(lat, lng, 1, 80);
      return found[0] || null;
    }

    function nearbyRecords(lat, lng, limit, radius) {
      if (!panoPack) {
        return [];
      }
      const found = [];
      for (const row of panoPack.panos) {
        const distance = distanceMeters(lat, lng, row[1], row[0]);
        if (distance <= radius) {
          found.push({ row, distance });
        }
      }
      found.sort((a, b) => a.distance - b.distance);
      return found.slice(0, limit).map((item) => item.row);
    }

    function requestLatLng(body) {
      if (!Number.isFinite(body.x) || !Number.isFinite(body.y)) {
        return null;
      }
      if (Math.abs(body.x) <= 180 && Math.abs(body.y) <= 90) {
        return { lng: body.x, lat: body.y };
      }
      const [lng, lat] = proj4("EPSG:2326", "EPSG:4326", [body.x, body.y]);
      return { lng, lat };
    }

    window.fetch = async (input, init) => {
      const url = typeof input === "string" ? input : (input && input.url) || "";
      if (String(url).includes("GetFeatureInfo") && String(url).includes("VMMS_PT")) {
        const response = await originalFetch(input, init);
        const data = await response.json();
        if (data.features && data.features.length) {
          return new Response(JSON.stringify(data), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        const bbox = new URL(url, window.location.href).searchParams.get("BBOX");
        const parts = bbox ? bbox.split(",").map(Number) : [];
        const point = parts.length === 4
          ? { lng: (parts[0] + parts[2]) / 2, lat: (parts[1] + parts[3]) / 2 }
          : null;
        const row = point ? nearestRecord(point.lat, point.lng) : null;
        const features = row ? [{
          type: "Feature",
          geometry: { type: "Point", coordinates: [row[0], row[1], row[2]] },
          properties: {},
        }] : [];
        return new Response(JSON.stringify({ type: "FeatureCollection", features }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      if (String(url).includes("/sys/pano/search/nearby")) {
        let body = {};
        try {
          body = JSON.parse((init && init.body) || "{}");
        } catch (error) {
          body = {};
        }
        const point = panoPack ? requestLatLng(body) : null;
        const rows = point ? nearbyRecords(point.lat, point.lng, 15, 30) : [];
        return new Response(JSON.stringify({
          msg: "Success",
          code: 0,
          data: rows.map(recordToPano),
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return originalFetch(input, init);
    };

    function meters(value) {
      return value == null ? "沒有" : `${value} 米`;
    }

    function distanceMeters(aLat, aLng, bLat, bLng) {
      const earth = 6371000;
      const p1 = aLat * Math.PI / 180;
      const p2 = bLat * Math.PI / 180;
      const dLat = (bLat - aLat) * Math.PI / 180;
      const dLng = (bLng - aLng) * Math.PI / 180;
      const h = Math.sin(dLat / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dLng / 2) ** 2;
      return 2 * earth * Math.asin(Math.min(1, Math.sqrt(h)));
    }

    function showPoleData(pole, extra) {
      const status = STATUS[pole.pressure];
      right.innerHTML = `
        <button type="button" class="back-list" data-back>返回名單</button>
        <h2 class="pole-head">電線杆 ${escapeHtml(pole.id)}</h2>
        <p class="pole-status ${pole.pressure}">${status}</p>
        <p class="visit-alert${pole.tell || pole.inspect_tell ? "" : " is-quiet"}">${escapeHtml(pole.notice || "")}</p>
        <button type="button" class="view-pole" data-view="${escapeHtml(pole.id)}">查看這個電線桿</button>
        <h3>情況</h3>
        <p class="pole-why">${escapeHtml(pole.why)}</p>
        <table class="pole-data">
          <tr><th>狀態</th><td>${status}</td></tr>
          <tr><th>分數</th><td>${pole.pressure_score}</td></tr>
          <tr><th>地政編號</th><td>${escapeHtml(pole.ib1000)}</td></tr>
          <tr><th>最近斜坡</th><td>${meters(pole.slope_m)}</td></tr>
          <tr><th>最近村屋</th><td>${pole.house_m == null ? "沒有" : `${meters(pole.house_m)} · ${escapeHtml(pole.house_kind || "")} ${escapeHtml(pole.house_name || "")}`}</td></tr>
          <tr><th>最近山泥傾瀉</th><td>${meters(pole.incident_m)}</td></tr>
          <tr><th>事故編號</th><td>${escapeHtml(pole.incident_no || "沒有")}</td></tr>
          <tr><th>植被項</th><td>${pole.veg_risk ? "有，沿用原來的有問題或留意" : "沒有，原來是正常"}</td></tr>
          <tr><th>山泥傾瀉項</th><td>${pole.slide_risk ? "有，事故 100 米內" : "沒有，事故超過 100 米"}</td></tr>
          <tr><th>疊加</th><td>${pole.combined === "both" ? "高，兩項都有" : pole.combined === "one" ? "中，只有一項" : "低，兩項都沒有"}</td></tr>
          <tr><th>最近燒烤場</th><td>${meters(pole.bbq_m)}</td></tr>
          <tr><th>最近電線杆</th><td>${meters(pole.nn_m)}</td></tr>
          <tr><th>鄉村界</th><td>${pole.in_village ? "十八鄉大棠界內" : "界外"}</td></tr>
          <tr><th>座標</th><td>${pole.lat.toFixed(6)}, ${pole.lng.toFixed(6)}</td></tr>
        </table>
        <p class="loading">${escapeHtml(extra)}</p>
      `;
    }

    function showPole(id) {
      if (pilotOn) {
        const found = polesById[id];
        if (found) {
          visitPilot(found);
        }
        return;
      }
      const pole = polesById[id];
      const marker = markers[id];
      if (!pole || !marker) {
        return;
      }
      currentPoleId = id;
      map.setView(marker.getLatLng(), 18);
      showPoleData(pole, "這是位置推斷，還沒有用鏡頭逐支覆核。按「查看這個電線桿」會把街景放到中間。");
      marker.openPopup();
    }

    function panoBox(lat, lng, meters) {
      const latPad = meters / 111320;
      const lngPad = meters / (111320 * Math.cos(lat * Math.PI / 180));
      return [lng - lngPad, lat - latPad, lng + lngPad, lat + latPad];
    }

    async function nearestPano(lat, lng) {
      for (const radius of [80, 160, 320]) {
        const [west, south, east, north] = panoBox(lat, lng, radius);
        const url = "https://3d.map.gov.hk/geoserver/cite/wfs?service=WFS&version=1.0.0&request=GetFeature"
          + "&typeName=cite:VMMS_PT&outputFormat=application/json&srsName=EPSG:4326"
          + `&bbox=${west},${south},${east},${north},EPSG:4326&maxFeatures=300`;
        const response = await fetch(url);
        if (!response.ok) {
          throw new Error("街景位置查詢失敗");
        }
        const data = await response.json();
        let best = null;
        for (const feature of data.features || []) {
          const [featureLng, featureLat] = feature.geometry.coordinates;
          const distance = distanceMeters(lat, lng, featureLat, featureLng);
          if (!best || distance < best.distance) {
            best = {
              lat: featureLat,
              lng: featureLng,
              distance,
              date: String(feature.properties?.dateStr || "").replace(/Z$/, ""),
            };
          }
        }
        if (best) {
          return best;
        }
      }
      return null;
    }

    async function gotoSpot(sdk, spot) {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        let result = null;
        try {
          result = await sdk.goto(spot.lng, spot.lat);
        } catch (error) {
          result = null;
        }
        const pos = sdk.getPosition();
        if (result && result.status === 1) {
          return { lat: spot.lat, lng: spot.lng };
        }
        if (pos && pos.lat > 22 && pos.lat < 23 && pos.lng > 113 && pos.lng < 115) {
          return pos;
        }
        await new Promise((resolve) => setTimeout(resolve, 400));
      }
      return null;
    }

    function ensureStreetscape() {
      if (streetscape) {
        return Promise.resolve(streetscape);
      }
      if (!streetscapePromise) {
        streetscapePromise = import("https://3d.map.gov.hk/mapviewer/files/mms-api/mms-sdk.module.min.js")
          .then((sdk) => sdk.init({
            containerId: "street-dock-view",
            key: STREETSCAPE_KEY,
          }).then(() => {
            streetscape = sdk;
            sdk.setOnHeadingChangeListener((value) => {
              const heading = typeof value === "number" ? value : Number(value && (value.heading ?? value));
              if (Number.isFinite(heading)) {
                walkHeading = heading;
              }
            });
            return sdk;
          }))
          .catch((error) => {
            streetscapePromise = null;
            throw error;
          });
      }
      return streetscapePromise;
    }

    function aimStreetscape(pole) {
      streetTitle.textContent = `街景 360 · 電線杆 ${pole.id}`;
      streetNoteDock.textContent = "正在對準這支電線杆…";
      showPoleData(pole, "這是位置推斷，還沒有用鏡頭逐支覆核。街景正在放到中間。");
      Promise.all([ensureStreetscape(), nearestPano(pole.lat, pole.lng), panoReady]).then(async ([sdk, spot]) => {
        if (currentPoleId !== pole.id) {
          return;
        }
        const local = nearestRecord(pole.lat, pole.lng);
        const target = local ? {
          lat: local[1],
          lng: local[0],
          distance: distanceMeters(pole.lat, pole.lng, local[1], local[0]),
          date: spot && spot.date,
        } : spot;
        if (!target) {
          streetNoteDock.textContent = "這附近沒有街景 360 拍攝點。";
          showPoleData(pole, "這是位置推斷，還沒有用鏡頭逐支覆核。這附近沒有街景 360 拍攝點。");
          return;
        }
        const arrived = await gotoSpot(sdk, target);
        if (currentPoleId !== pole.id) {
          return;
        }
        if (!arrived) {
          streetNoteDock.textContent = "街景 360 暫時對不準這支杆。";
          showPoleData(pole, "這是位置推斷，還沒有用鏡頭逐支覆核。街景 360 暫時對不準這支杆。");
          return;
        }
        const opened = nearestRecord(target.lat, target.lng);
        if (opened) {
          walkHeading = (-(opened[7] * 180 / Math.PI + 90) % 360 + 360) % 360;
        }
        resizeStreetscape();
        const when = target.date ? `，${target.date}` : "";
        const line = `拍攝點距這支杆約 ${Math.round(target.distance)} 米${when}。拖動可環視，前進後退可沿路移動。`;
        streetNoteDock.textContent = line;
        showPoleData(pole, `這是位置推斷，還沒有用鏡頭逐支覆核。${line}`);
      }).catch(() => {
        if (currentPoleId === pole.id) {
          streetNoteDock.textContent = "街景 360 載入失敗。";
        }
      });
    }

    function resizeStreetscape() {
      const view = document.getElementById("street-dock-view");
      const canvas = view.querySelector("canvas");
      const width = view.clientWidth;
      const height = view.clientHeight;
      if (canvas && width && height) {
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
      }
      window.dispatchEvent(new Event("resize"));
    }

    function setStreetFull(full) {
      streetDock.classList.toggle("is-full", full);
      streetReturn.hidden = !full;
      mapTitle.hidden = full;
      requestAnimationFrame(() => {
        resizeStreetscape();
        map.invalidateSize();
      });
    }

    function openPoleView(id) {
      const pole = polesById[id];
      const marker = markers[id];
      if (!pole || !marker) {
        return;
      }
      currentPoleId = id;
      map.closePopup();
      setStreetFull(true);
      aimStreetscape(pole);
    }

    function bearingDegrees(fromLat, fromLng, toLat, toLng) {
      const lat1 = fromLat * Math.PI / 180;
      const lat2 = toLat * Math.PI / 180;
      const delta = (toLng - fromLng) * Math.PI / 180;
      const y = Math.sin(delta) * Math.cos(lat2);
      const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(delta);
      return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
    }

    function stepStreet(direction) {
      if (!streetscape || !panoPack) {
        return;
      }
      const pos = streetscape.getPosition();
      if (!pos || !Number.isFinite(pos.lat) || Math.abs(pos.lat) < 1) {
        return;
      }
      const heading = (walkHeading + (direction < 0 ? 180 : 0) + 360) % 360;
      let best = null;
      for (const row of panoPack.panos) {
        const distance = distanceMeters(pos.lat, pos.lng, row[1], row[0]);
        if (distance < 2.5 || distance > 22) {
          continue;
        }
        let turn = Math.abs(bearingDegrees(pos.lat, pos.lng, row[1], row[0]) - heading);
        if (turn > 180) {
          turn = 360 - turn;
        }
        if (turn > 55) {
          continue;
        }
        if (!best || distance < best.distance) {
          best = { row, distance };
        }
      }
      if (!best) {
        return;
      }
      walkHeading = (-(best.row[7] * 180 / Math.PI + 90) % 360 + 360) % 360;
      streetscape.goto(best.row[0], best.row[1]);
    }

    const PILOT_PLANTS = [
      { poleId: "008", level: "critical", desc: "雜草過密" },
      { poleId: "021", level: "noncritical", desc: "路邊草叢" },
      { poleId: "036", level: "critical", desc: "枯樹區" },
      { poleId: "047", level: "noncritical", desc: "未修剪樹枝" },
      { poleId: "070", level: "critical", desc: "樹枝靠近電線" },
      { poleId: "088", level: "noncritical", desc: "視線受阻" },
      { poleId: "104", level: "critical", desc: "密集灌木" },
      { poleId: "121", level: "noncritical", desc: "圍欄旁雜草" },
    ];
    const pilotPoles = Object.values(polesById);
    const pilotExplored = new Set();
    let pilotOn = false;
    let pilotMode = "idle";
    let pilotTimer = 0;
    let pilotMoved = false;
    let pilotPos = { lat: story.center.lat, lng: story.center.lng };
    let pilotCurrentId = "";
    map.createPane("pilotFog");
    const pilotFogPane = map.getPane("pilotFog");
    pilotFogPane.style.zIndex = "250";
    pilotFogPane.style.pointerEvents = "none";
    pilotFogPane.style.display = "none";
    const pilotFog = document.createElement("canvas");
    pilotFog.className = "pilot-fog";
    pilotFogPane.appendChild(pilotFog);
    const pilotPlants = L.layerGroup();
    const pilotPlantMarkers = PILOT_PLANTS.map((plant) => {
      const pole = polesById[plant.poleId];
      if (!pole) {
        return null;
      }
      const marker = L.circleMarker([pole.lat, pole.lng + 0.00012], {
        radius: 5,
        color: "#fff",
        weight: 1,
        fillColor: plant.level === "critical" ? "#ff2d2d" : "#ffe14a",
        fillOpacity: 1,
        interactive: false,
      });
      marker.bindTooltip(plant.level === "critical" ? `危急 · ${plant.desc}` : `非危急 · ${plant.desc}`, {
        direction: "right",
        className: "problem-tip",
      });
      return { plant, marker };
    }).filter(Boolean);
    const pilotDrone = L.circleMarker([pilotPos.lat, pilotPos.lng], {
      radius: 9,
      color: "#8ecbff",
      weight: 3,
      fillColor: "#3aa0ff",
      fillOpacity: 0.35,
      pane: "markerPane",
    });

    function pilotMetersToPx(meters, lat) {
      const metersPerPixel = 156543.03392 * Math.cos(lat * Math.PI / 180) / (2 ** map.getZoom());
      return meters / metersPerPixel;
    }

    let combineOn = false;

    function storyPoleStyle(pole) {
      const level = pole.pressure;
      return {
        radius: level === "high" ? 12 : level === "medium" ? 10 : 9,
        color: "#fff",
        weight: 1.5,
        fillColor: COLOR[level],
        fillOpacity: 1,
        opacity: 1,
      };
    }

    function combinedStyle(pole) {
      const level = pole.combined;
      return {
        radius: level === "both" ? 12 : level === "one" ? 10 : 8,
        color: "#fff",
        weight: 1.5,
        fillColor: level === "both" ? "#e23d3d" : level === "one" ? "#f0c400" : "#2f9e4f",
        fillOpacity: 1,
        opacity: 1,
      };
    }

    function applyPoleStyle(pole, marker) {
      if (combineOn || currentTab !== "problem") {
        marker.setStyle(combinedStyle(pole));
        return;
      }
      marker.setStyle(storyPoleStyle(pole));
    }

    function syncCombineView() {
      Object.entries(markers).forEach(([id, marker]) => {
        const pole = polesById[id];
        applyPoleStyle(pole, marker);
        if (combineOn && pole.combined === "both") {
          setStandingTip(marker, `雙高 ${pole.id}`);
          return;
        }
        if (combineOn) {
          setStandingTip(marker, "");
          return;
        }
        setStandingTip(marker, pole.combined === "both" ? `雙高 ${pole.id}` : "");
      });
    }

    function combinePanel() {
      const pack = stats.combined;
      const rows = polesData
        .filter((item) => item.combined !== "none")
        .sort((a, b) => {
          if (a.combined !== b.combined) {
            return a.combined === "both" ? -1 : 1;
          }
          return a.incident_m - b.incident_m;
        });
      return `
        <h2>疊加風險</h2>
        <div class="counts">
          <div class="count high"><b>${pack.both}</b><span>兩項都有</span></div>
          <div class="count medium"><b>${pack.one}</b><span>只有一項</span></div>
          <div class="count"><b>${pack.none}</b><span>兩項都沒有</span></div>
        </div>
        <ul class="pole-list">
          ${rows.map((item) => `
            <li><button type="button" data-pole="${item.id}">
              <strong>杆 ${item.id}</strong>
              <small>${item.combined === "both" ? "高" : "中"} · 事故 ${item.incident_m} 米 · 原來${STATUS[item.pressure]}</small>
            </button></li>
          `).join("")}
        </ul>
        <p class="loading">${escapeHtml(pack.note)}</p>
      `;
    }

    function setCombine(on) {
      combineOn = on;
      refreshLegend();
      if (pilotOn) {
        return;
      }
      syncCombineView();
      if (currentTab === "spread" || currentTab === "problem") {
        right.innerHTML = on ? combinePanel() : panels[currentTab]();
        mapTitle.textContent = on ? "大棠村 · 疊加風險" : (currentTab === "problem" ? "大棠村 · 有問題的電線杆" : "大棠村電線杆分布");
      }
      if (!on && currentTab === "problem") {
        showProblemsOnly(true);
      }
    }

    function syncPilotPoleStyles() {
      Object.entries(markers).forEach(([id, marker]) => {
        const pole = polesById[id];
        if (!pole || !pilotOn) {
          if (pole) {
            applyPoleStyle(pole, marker);
          }
          return;
        }
        const lit = pilotExplored.has(id);
        const resultColor = pole.pressure === "high" ? "#e23d3d" : pole.pressure === "medium" ? "#f0c400" : "#2f9e4f";
        marker.setStyle(lit
          ? { radius: 8, color: "#ffffff", weight: 2, fillColor: resultColor, fillOpacity: 1, opacity: 1 }
          : { radius: 6, color: "#f4f6f1", weight: 2, fillColor: "#101418", fillOpacity: 0, opacity: 1 });
      });
    }

    function drawPilotFog() {
      if (!pilotOn) {
        return;
      }
      const size = map.getSize();
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      pilotFog.width = Math.max(1, Math.round(size.x * ratio));
      pilotFog.height = Math.max(1, Math.round(size.y * ratio));
      pilotFog.style.width = `${size.x}px`;
      pilotFog.style.height = `${size.y}px`;
      L.DomUtil.setPosition(pilotFog, map.containerPointToLayerPoint([0, 0]));
      const ctx = pilotFog.getContext("2d");
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, size.x, size.y);
      ctx.fillStyle = "rgba(8, 12, 16, 0.92)";
      ctx.fillRect(0, 0, size.x, size.y);
      ctx.globalCompositeOperation = "destination-out";
      pilotPoles.forEach((pole) => {
        if (!pilotExplored.has(pole.id)) {
          return;
        }
        const point = map.latLngToContainerPoint([pole.lat, pole.lng]);
        const outer = pilotMetersToPx(85, pole.lat);
        const inner = Math.min(outer * 0.45, Math.max(10, pilotMetersToPx(28, pole.lat)));
        const glow = ctx.createRadialGradient(point.x, point.y, inner, point.x, point.y, outer);
        glow.addColorStop(0, "rgba(0,0,0,1)");
        glow.addColorStop(0.58, "rgba(0,0,0,0.9)");
        glow.addColorStop(1, "rgba(0,0,0,0)");
        ctx.fillStyle = glow;
        ctx.beginPath();
        ctx.arc(point.x, point.y, outer, 0, Math.PI * 2);
        ctx.fill();
      });
      ctx.globalCompositeOperation = "source-over";
    }

    function stopPilotTimer() {
      if (pilotTimer) {
        clearInterval(pilotTimer);
        pilotTimer = 0;
      }
    }

    function setPilotTooltips(visible) {
      Object.entries(markers).forEach(([id, marker]) => {
        const pole = polesById[id];
        if (!pole || pole.pressure !== "high" || !marker.getTooltip()) {
          return;
        }
        if (visible) {
          marker.openTooltip();
        } else {
          marker.closeTooltip();
        }
      });
    }

    function paintPilot() {
      const statusEl = document.getElementById("pilot-status");
      if (!statusEl) {
        return;
      }
      const total = pilotPoles.length;
      const done = pilotExplored.size;
      const percent = total === 0 ? 0 : Math.round((done / total) * 100);
      const critical = PILOT_PLANTS.filter((plant) => plant.level === "critical" && pilotExplored.has(plant.poleId)).length;
      const noncritical = PILOT_PLANTS.filter((plant) => plant.level === "noncritical" && pilotExplored.has(plant.poleId)).length;
      const statusText = pilotMode === "running"
        ? "巡檢中"
        : pilotMode === "paused"
          ? "已暫停"
          : pilotMode === "done"
            ? "巡檢完成"
            : "待命";
      statusEl.textContent = statusText;
      statusEl.className = `pole-status ${pilotMode === "done" ? "low" : pilotMode === "paused" ? "medium" : "high"}`;
      document.getElementById("pilot-percent").textContent = `${percent}%`;
      document.getElementById("pilot-progress").style.width = `${percent}%`;
      document.getElementById("pilot-poles").textContent = `${String(done).padStart(2, "0")} / ${String(total).padStart(2, "0")}`;
      document.getElementById("pilot-critical").textContent = String(critical);
      document.getElementById("pilot-noncritical").textContent = String(noncritical);
      document.getElementById("pilot-gps").textContent = pilotMoved
        ? `${pilotPos.lat.toFixed(6)}, ${pilotPos.lng.toFixed(6)}`
        : "尚未定位";
      const finished = total > 0 && done >= total;
      document.querySelector("[data-pilot='start']").disabled = pilotMode === "running" || finished;
      document.querySelector("[data-pilot='pause']").disabled = pilotMode !== "running";
      document.querySelector("[data-pilot='step']").disabled = pilotMode === "paused" || finished;
    }

    function renderPilotPanel() {
      right.innerHTML = `
        <button type="button" class="back-list" data-pilot="exit">返回故事地圖</button>
        <h2 class="pole-head">飛手地圖</h2>
        <p class="pole-why">未巡的電線杆都是空心點。巡到之後才標出模擬結果：有問題紅色、留意黃色、正常綠色。</p>
        <p class="pole-status high" id="pilot-status">待命</p>
        <div class="pilot-track" aria-hidden="true"><span id="pilot-progress"></span></div>
        <table class="pole-data">
          <tr><th>進度</th><td id="pilot-percent">0%</td></tr>
          <tr><th>已巡</th><td id="pilot-poles">00 / 00</td></tr>
          <tr><th>危急植被</th><td id="pilot-critical">0</td></tr>
          <tr><th>非危急植被</th><td id="pilot-noncritical">0</td></tr>
          <tr><th>座標</th><td id="pilot-gps">尚未定位</td></tr>
        </table>
        <div class="pilot-actions">
          <button type="button" data-pilot="start">開始巡檢</button>
          <button type="button" data-pilot="pause">暫停巡檢</button>
          <button type="button" data-pilot="step">巡下一支</button>
          <button type="button" data-pilot="reset">重置</button>
        </div>
        <p class="loading" id="pilot-note">植被標記是巡檢示例，不是鏡頭覆核結果。</p>
      `;
      paintPilot();
    }

    function syncPilotPlants() {
      pilotPlants.clearLayers();
      pilotPlantMarkers.forEach(({ plant, marker }) => {
        if (pilotExplored.has(plant.poleId)) {
          marker.addTo(pilotPlants);
        }
      });
      if (pilotOn && !map.hasLayer(pilotPlants)) {
        pilotPlants.addTo(map);
      }
    }

    function visitPilot(pole) {
      pilotPos = { lat: pole.lat, lng: pole.lng };
      pilotMoved = true;
      pilotCurrentId = pole.id;
      pilotExplored.add(pole.id);
      pilotDrone.setLatLng(pilotPos);
      if (!map.hasLayer(pilotDrone)) {
        pilotDrone.addTo(map);
      }
      syncPilotPlants();
      map.panTo(pilotPos);
      if (pilotPoles.length > 0 && pilotExplored.size >= pilotPoles.length) {
        pilotMode = "done";
        stopPilotTimer();
      }
      const plant = PILOT_PLANTS.find((item) => item.poleId === pole.id);
      const note = document.getElementById("pilot-note");
      const resultName = pole.pressure === "high" ? "有問題，紅色" : pole.pressure === "medium" ? "留意，黃色" : "正常，綠色";
      if (note) {
        note.textContent = plant
          ? `電線杆 ${pole.id}：${resultName}。另有示例植被「${plant.desc}」，不是鏡頭覆核結果。`
          : `電線杆 ${pole.id}：${resultName}。這是模擬巡檢結果，依位置推斷，不是鏡頭覆核。`;
      }
      syncPilotPoleStyles();
      drawPilotFog();
      paintPilot();
    }

    function nextPilotPole() {
      let best = null;
      let bestDistance = Infinity;
      pilotPoles.forEach((pole) => {
        if (pilotExplored.has(pole.id)) {
          return;
        }
        const distance = distanceMeters(pilotPos.lat, pilotPos.lng, pole.lat, pole.lng);
        if (distance < bestDistance) {
          bestDistance = distance;
          best = pole;
        }
      });
      return best;
    }

    function stepPilot() {
      if (!pilotOn || pilotMode === "paused") {
        return;
      }
      const pole = nextPilotPole();
      if (!pole) {
        pilotMode = pilotPoles.length ? "done" : "idle";
        stopPilotTimer();
        paintPilot();
        return;
      }
      visitPilot(pole);
    }

    function resetPilot() {
      stopPilotTimer();
      pilotMode = "idle";
      pilotMoved = false;
      pilotPos = { lat: story.center.lat, lng: story.center.lng };
      pilotExplored.clear();
      pilotCurrentId = "";
      if (map.hasLayer(pilotDrone)) {
        map.removeLayer(pilotDrone);
      }
      syncPilotPlants();
      syncPilotPoleStyles();
      fitAll();
      drawPilotFog();
      const note = document.getElementById("pilot-note");
      if (note) {
        note.textContent = "植被標記是巡檢示例，不是鏡頭覆核結果。";
      }
      paintPilot();
    }

    function refreshLegend() {
      const legend = left.querySelector(".legend");
      if (!legend) {
        return;
      }
      if (pilotOn) {
        legend.innerHTML = `<li><i class="dot" style="background:#fff;box-shadow:inset 0 0 0 2px #8aa0a8"></i>未巡</li>`
          + `<li><i class="dot" style="background:#e23d3d"></i>有問題</li>`
          + `<li><i class="dot" style="background:#f0c400"></i>留意</li>`
          + `<li><i class="dot" style="background:#2f9e4f"></i>正常</li>`;
        return;
      }
      if (combineOn || currentTab !== "problem") {
        legend.innerHTML = `<li><i class="dot" style="background:#e23d3d"></i>高，兩項都有</li>`
          + `<li><i class="dot" style="background:#f0c400"></i>中，只有一項</li>`
          + `<li><i class="dot" style="background:#2f9e4f"></i>低，兩項都沒有</li>`
          + `<li><i class="dot tower"></i>大電塔</li>`;
        return;
      }
      legend.innerHTML = `<li><i class="dot" style="background:${COLOR.high}"></i>有問題</li>`
        + `<li><i class="dot" style="background:${COLOR.medium}"></i>留意</li>`
        + `<li><i class="dot" style="background:${COLOR.low}"></i>正常</li>`
        + `<li><i class="dot tower"></i>大電塔</li>`;
    }

    function setLegend(pilot) {
      refreshLegend();
      if (pilot) {
        const legend = left.querySelector(".legend");
        legend.innerHTML = `<li><i class="dot" style="background:#fff;box-shadow:inset 0 0 0 2px #8aa0a8"></i>未巡</li>`
          + `<li><i class="dot" style="background:#e23d3d"></i>有問題</li>`
          + `<li><i class="dot" style="background:#f0c400"></i>留意</li>`
          + `<li><i class="dot" style="background:#2f9e4f"></i>正常</li>`;
      }
    }

    function leavePilot() {
      if (!pilotOn) {
        return;
      }
      stopPilotTimer();
      pilotOn = false;
      pilotFogPane.style.display = "none";
      if (map.hasLayer(pilotDrone)) {
        map.removeLayer(pilotDrone);
      }
      if (map.hasLayer(pilotPlants)) {
        map.removeLayer(pilotPlants);
      }
      document.getElementById("pilot-map-open").classList.remove("is-on");
      document.getElementById("story-map-open").classList.add("is-on");
      refreshLegend();
      syncPilotPoleStyles();
      setPilotTooltips(true);
      const towerBox = left.querySelector('input[data-layer="towers"]');
      if (towerBox && towerBox.checked && !map.hasLayer(towers)) {
        towers.addTo(map);
      }
    }

    function enterPilot() {
      setStreetFull(false);
      pilotOn = true;
      document.getElementById("pilot-map-open").classList.add("is-on");
      document.getElementById("story-map-open").classList.remove("is-on");
      setLegend(true);
      pilotFogPane.style.display = "";
      if (map.hasLayer(towers)) {
        map.removeLayer(towers);
      }
      syncPilotPoleStyles();
      setPilotTooltips(false);
      mapTitle.textContent = "大棠村 · 飛手巡檢";
      map.invalidateSize();
      map.fitBounds(poles.getBounds().pad(0.08));
      renderPilotPanel();
      syncPilotPlants();
      requestAnimationFrame(() => {
        map.invalidateSize();
        drawPilotFog();
      });
    }

    map.on("move zoom resize", drawPilotFog);

    let noticeOn = false;

    function noticePanel() {
      const rows = polesData
        .filter((item) => item.inspect_tell)
        .sort((a, b) => a.house_m - b.house_m);
      const aside = polesData.filter((item) => item.pressure === "high" && !item.inspect_tell);
      return `
        <h2>提前通知</h2>
        <p class="visit-alert">${escapeHtml(stats.notice.note)}</p>
        <ul class="pole-list">
          ${rows.map((item) => `
            <li><button type="button" data-pole="${item.id}">
              <strong>杆 ${item.id}</strong>
              <small>先巡 · 建築物 ${item.house_m} 米 · ${escapeHtml(item.house_kind || "")}</small>
            </button></li>
          `).join("")}
        </ul>
        <p class="loading">${aside.map((item) => `杆 ${item.id} 距離建築物 ${item.house_m} 米，不是貼著屋子。`).join("")}</p>
      `;
    }

    function showTab(name) {
      leavePilot();
      setStreetFull(false);
      document.querySelectorAll(".tab").forEach((button) => {
        button.classList.toggle("active", button.dataset.tab === name);
      });
      currentTab = name;
      refreshLegend();
      if (noticeOn && name !== "spread") {
        noticeOn = false;
        const noticeBox = document.getElementById("notice-open");
        if (noticeBox) {
          noticeBox.checked = false;
        }
        setLayer("houses", false);
      }
      if (noticeOn && name === "spread") {
        right.innerHTML = noticePanel();
        mapTitle.textContent = "大棠村 · 提前通知";
        showProblemsOnly(false);
        fitAll();
        return;
      }
      const showCombined = combineOn && (name === "spread" || name === "problem");
      right.innerHTML = showCombined ? combinePanel() : panels[name]();
      const onlyProblems = name === "problem" && !combineOn;
      showProblemsOnly(onlyProblems);
      if (combineOn) {
        syncCombineView();
      }
      mapTitle.textContent = showCombined
        ? "大棠村 · 疊加風險"
        : onlyProblems ? "大棠村 · 有問題的電線杆" : "大棠村電線杆分布";
      if (onlyProblems) {
        fitProblems();
      } else if (name === "spread") {
        fitAll();
      }
    }

    right.addEventListener("click", (event) => {
      const pilotButton = event.target.closest("[data-pilot]");
      if (pilotButton) {
        const action = pilotButton.dataset.pilot;
        if (action === "exit") {
          showTab(currentTab);
        } else if (action === "start") {
          if (pilotMode === "running" || pilotExplored.size >= pilotPoles.length) {
            return;
          }
          pilotMode = "running";
          stopPilotTimer();
          stepPilot();
          if (pilotMode === "running") {
            pilotTimer = window.setInterval(stepPilot, 650);
          }
        } else if (action === "pause") {
          if (pilotMode !== "running") {
            return;
          }
          pilotMode = "paused";
          stopPilotTimer();
          paintPilot();
        } else if (action === "reset") {
          resetPilot();
        } else if (action === "step") {
          stepPilot();
        }
        return;
      }
      if (event.target.closest("[data-back]")) {
        showTab(currentTab);
        return;
      }
      const button = event.target.closest("button[data-pole]");
      if (!button) {
        return;
      }
      showPole(button.dataset.pole);
    });

    document.addEventListener("click", (event) => {
      const view = event.target.closest(".view-pole");
      if (!view || !view.dataset.view) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      openPoleView(view.dataset.view);
    }, true);

    streetReturn.addEventListener("click", () => {
      setStreetFull(false);
    });

    document.getElementById("street-forward").addEventListener("click", () => stepStreet(1));
    document.getElementById("street-back").addEventListener("click", () => stepStreet(-1));

    document.getElementById("notice-open").addEventListener("change", (event) => {
      noticeOn = event.target.checked;
      setLayer("houses", noticeOn);
      if (noticeOn) {
        right.innerHTML = noticePanel();
        mapTitle.textContent = "大棠村 · 提前通知";
        return;
      }
      showTab(currentTab);
    });

    document.getElementById("combine-risk").addEventListener("change", (event) => {
      setCombine(event.target.checked);
    });

    left.addEventListener("change", (event) => {
      const box = event.target.closest("input[data-layer]");
      if (!box) {
        return;
      }
      setLayer(box.dataset.layer, box.checked);
    });

    document.querySelector(".tabs").addEventListener("click", (event) => {
      const button = event.target.closest("button[data-tab]");
      if (button) {
        showTab(button.dataset.tab);
      }
    });

    document.getElementById("story-map-open").addEventListener("click", () => {
      if (pilotOn) {
        showTab("spread");
      }
    });

    document.getElementById("pilot-map-open").addEventListener("click", () => {
      if (!pilotOn) {
        enterPilot();
      }
    });

    showTab("spread");
  }
})();
