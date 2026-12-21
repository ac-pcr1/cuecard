/**
 * Pictures for the fake OBS (sim/fake-obs.mjs). NOT part of the app.
 *
 * A fictional TV station's holiday lunch: a blue branded wall with two monitors, a speaker with a mic,
 * round tables of staff in sweaters and Santa hats, and a gift-wrapping contest at two red-clothed tables.
 * Holding, Slides, Presenter, Wide, Two-shot and "Presenter + Zoom" are drawn; anything else returns null
 * and the fake OBS falls back to its colour-bar test pattern.
 *
 * The camera scenes show the room through the fake camera: the view follows where fake-bolin-http.mjs is
 * pointing (GET /sim/position at SIM_CAMERA_URL, default http://127.0.0.1:8081), so recalling a preset
 * pans, tilts and zooms the picture. demo/presets.mjs places each preset on a part of this room.
 */
const uri = (svg) => 'data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64')
const CAMERA_URL = process.env.SIM_CAMERA_URL ?? 'http://127.0.0.1:8081'
let camPos = { pan: 0, tilt: 0, zoom: 0 }
setInterval(() => {
  fetch(CAMERA_URL + '/sim/position', { signal: AbortSignal.timeout(400) })
    .then((r) => r.json())
    .then((p) => { if (Number.isFinite(p.pan)) camPos = p })
    .catch(() => { /* no camera sim running: the view stays at home */ })
}, 250).unref()

const A = 'font-family="Arial,sans-serif"'

// The room in world coordinates (2000 x 800). Camera pan 0 / tilt 0 looks at (1000, 400); one pan or tilt
// degree is 8 world units.
const ROOM = (() => {
  let seed = 23
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const hat = (x, y, r) => `<path d="M${x - r} ${y - r * 0.5} Q${x} ${y - r * 2.3} ${x + r * 1.1} ${y - r * 1.8} L${x + r} ${y - r * 0.4}Z" fill="#c4252d"/><rect x="${x - r * 1.05}" y="${y - r * 0.75}" width="${r * 2.1}" height="${r * 0.5}" rx="${r * 0.22}" fill="#fff"/><circle cx="${x + r * 1.1}" cy="${y - r * 1.8}" r="${r * 0.3}" fill="#fff"/>`
  const antlers = (x, y) => `<path d="M${x - 14} ${y - 24} l-10 -26 m10 12 l-14 -4 M${x + 14} ${y - 24} l10 -26 m-10 12 l14 -4" stroke="#6b4a2b" stroke-width="5" fill="none"/>`
  const dots = (x, y) => [[-18, 8], [6, 4], [20, 22], [-8, 30], [14, 50], [-20, 58], [2, 76], [-14, 100], [18, 96]].map(([dx, dy]) => `<circle cx="${x + dx}" cy="${y + 30 + dy}" r="4" fill="#fff" opacity=".85"/>`).join('')
  const person = (x, headY, shirt, hair, extra = '') => `<g><rect x="${x - 34}" y="${headY + 30}" width="68" height="170" rx="16" fill="${shirt}"/><rect x="${x - 26}" y="${headY + 195}" width="22" height="90" fill="#1d2230"/><rect x="${x + 4}" y="${headY + 195}" width="22" height="90" fill="#1d2230"/><circle cx="${x}" cy="${headY}" r="28" fill="#d9a77d"/><path d="M${x - 29} ${headY - 4} A29 29 0 0 1 ${x + 29} ${headY - 4} Q${x} ${headY - 22} ${x - 29} ${headY - 4}Z" fill="${hair}"/>${extra}</g>`

  let s = `<defs><linearGradient id="wall" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2f7fd0"/><stop offset="1" stop-color="#1f5ea8"/></linearGradient><linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#303a4c"/><stop offset="1" stop-color="#161b27"/></linearGradient><radialGradient id="mag" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#ff3b7a" stop-opacity=".55"/><stop offset="1" stop-color="#ff3b7a" stop-opacity="0"/></radialGradient><radialGradient id="blu" cx=".5" cy=".5" r=".5"><stop offset="0" stop-color="#5a8cff" stop-opacity=".5"/><stop offset="1" stop-color="#5a8cff" stop-opacity="0"/></radialGradient><linearGradient id="scr" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#1b78d4"/><stop offset="1" stop-color="#0d3f86"/></linearGradient></defs>`
  // room shell
  s += `<rect width="2000" height="525" fill="#cfd6dd"/><rect width="1400" height="525" fill="url(#wall)"/><rect y="525" width="2000" height="275" fill="url(#floor)"/>`
  s += `<rect width="2000" height="42" fill="#3b414c"/>` + [100, 420, 760, 1100, 1440, 1780].map((x) => `<rect x="${x}" y="12" width="150" height="16" rx="4" fill="#f4f1e6"/>`).join('')
  s += `<rect x="1400" y="42" width="70" height="483" fill="#f2c230"/>`
  s += `<ellipse cx="190" cy="300" rx="320" ry="260" fill="url(#blu)"/><ellipse cx="1010" cy="330" rx="330" ry="240" fill="url(#mag)"/>`
  // garland lights
  s += `<path d="M0 48 Q200 78 400 48 T800 48 T1200 48 T1600 48 T2000 48" fill="none" stroke="#244" stroke-width="3"/>` + Array.from({ length: 50 }, (_, k) => `<circle cx="${k * 40 + 10}" cy="${52 + (k % 2) * 16}" r="6" fill="${['#e8403a', '#3fbf5a', '#f6c744', '#4aa8ff'][k % 4]}"/>`).join('')
  // station logo (fictional): a ring with a big 7 and a small disc
  s += `<circle cx="880" cy="275" r="140" fill="none" stroke="#2557a7" stroke-width="36"/><text x="880" y="352" ${A} font-size="230" font-weight="bold" fill="#2557a7" text-anchor="middle">7</text><circle cx="745" cy="345" r="66" fill="#2a63b4"/><text x="745" y="366" ${A} font-size="58" font-weight="bold" fill="#e8f1ff" text-anchor="middle">HC</text><text x="880" y="468" ${A} font-size="26" font-weight="bold" fill="#2557a7" text-anchor="middle" letter-spacing="6">HARBOUR CITY</text>`
  // wall monitors and speakers
  s += `<rect x="372" y="146" width="276" height="158" rx="6" fill="#0a1020"/><rect x="380" y="154" width="260" height="142" fill="url(#scr)"/><text x="510" y="196" ${A} font-size="24" font-weight="bold" fill="#fff" text-anchor="middle">HAPPY HOLIDAYS</text><rect x="400" y="210" width="100" height="70" fill="#f4f7fa"/><rect x="514" y="210" width="106" height="30" fill="#c4252d"/><rect x="514" y="250" width="106" height="30" fill="#3fbf5a"/>`
  s += `<rect x="1052" y="156" width="250" height="144" rx="6" fill="#0a1020"/><rect x="1060" y="164" width="234" height="128" fill="url(#scr)"/><text x="1177" y="204" ${A} font-size="22" font-weight="bold" fill="#fff" text-anchor="middle">YEAR IN REVIEW</text><rect x="1080" y="220" width="194" height="52" fill="#f4f7fa" opacity=".9"/>`
  s += `<rect x="318" y="118" width="40" height="86" rx="4" fill="#10141c"/><rect x="1314" y="128" width="40" height="86" rx="4" fill="#10141c"/>`
  // Zoom monitor for remote offices on a rolling stand
  s += `<rect x="230" y="300" width="150" height="104" rx="4" fill="#0e1014"/><rect x="236" y="306" width="138" height="88" fill="#1c2430"/>` + [0, 1, 2].flatMap((c) => [0, 1].map((r) => `<rect x="${241 + c * 44}" y="${311 + r * 42}" width="40" height="38" fill="${['#3d6fa3', '#a35a5a', '#5a9a6a', '#8f7a3d', '#6a5a9a', '#3d8f8f'][c + r * 3]}"/>`)).join('') + `<rect x="298" y="404" width="10" height="120" fill="#aab"/><rect x="254" y="520" width="100" height="10" rx="3" fill="#333"/>`
  // chalkboard on the light wall
  s += `<rect x="1560" y="110" width="320" height="230" fill="#1f262b" stroke="#8a6a3a" stroke-width="8"/><path d="M1670 240 h90 l-8 60 h-74z M1760 255 q28 0 28 22 t-28 22" fill="none" stroke="#eee" stroke-width="5"/><text x="1720" y="205" ${A} font-size="34" fill="#eee" text-anchor="middle">HOT COCOA BAR</text>`
  // speaker with a handheld mic (preset 3 frames her, preset 4 is the close-up)
  s += person(700, 330, '#1d2430', '#5a2e1c') + `<rect x="733" y="388" width="8" height="26" rx="3" fill="#222"/><circle cx="737" cy="382" r="9" fill="#444"/>`
  // host in a holiday sweater with a Santa hat (preset 2)
  s += person(1220, 335, '#b3222b', '#2b1d14', dots(1220, 335) + hat(1220, 332, 28))
  // an elf by the pillar
  s += person(1335, 345, '#2e8b3d', '#222', `<polygon points="1308,331 1335,262 1362,331" fill="#2e8b3d"/><circle cx="1335" cy="262" r="6" fill="#fff"/>`)
  // contest tables with gift boxes, mittens and contestants (preset 6)
  for (const tx of [1560, 1780]) {
    s += `<rect x="${tx}" y="482" width="180" height="82" fill="#c8323a"/><rect x="${tx}" y="548" width="180" height="16" fill="#9d2229"/><rect x="${tx + 62}" y="448" width="56" height="36" fill="#2f6fd0"/><rect x="${tx + 86}" y="448" width="8" height="36" fill="#f4f7fa"/><ellipse cx="${tx + 28}" cy="476" rx="16" ry="10" fill="#d83a3a"/><ellipse cx="${tx + 152}" cy="476" rx="16" ry="10" fill="#3a6fd8"/>`
  }
  s += person(1605, 352, '#6a4a2a', '#222', antlers(1605, 352)) + person(1705, 350, '#2a3a5a', '#3a2a1a') + person(1825, 352, '#b3222b', '#222', dots(1825, 352)) + person(1925, 350, '#3a5a3a', '#6b3a22', hat(1925, 350, 28))
  // the audience: rows of seated staff from behind, on yellow and red chairs, with round tables between rows
  const row = (y, hr, x0, step) => {
    for (let x = x0 + rnd() * 10; x < 1960; x += step + rnd() * 12) {
      if (x > 560 && x < 840 && y < 600) continue
      const cx = x.toFixed(0), tone = 22 + Math.floor(rnd() * 28)
      s += `<rect x="${(x - hr - 10).toFixed(0)}" y="${y + hr * 0.4}" width="${(hr + 10) * 2}" height="${hr * 2.6}" rx="8" fill="${rnd() < 0.55 ? '#f2c230' : '#b8242e'}"/><ellipse cx="${cx}" cy="${y + hr + 14}" rx="${hr + 10}" ry="${hr + 4}" fill="hsl(${Math.floor(rnd() * 360)},30%,${tone}%)"/><circle cx="${cx}" cy="${y}" r="${hr}" fill="hsl(${20 + Math.floor(rnd() * 20)},${35 + Math.floor(rnd() * 20)}%,${30 + Math.floor(rnd() * 28)}%)"/>`
      if (rnd() < 0.18) s += hat(x, y, hr)
    }
  }
  row(566, 17, 150, 54)
  for (const tx of [260, 600, 940, 1280, 1620]) s += `<ellipse cx="${tx}" cy="640" rx="125" ry="30" fill="#e8eef5"/><ellipse cx="${tx}" cy="646" rx="125" ry="30" fill="none" stroke="#aab9c8" stroke-width="3"/>`
  row(630, 20, 180, 58)
  row(700, 24, 120, 66)
  return s
})()

// Face-tracking filter (the OBS filter a show step switches). While it is on the crop eases toward the nearest
// face in frame and zooms in a little; when it is off the crop eases back. The easing is the "flattening":
// the face position jitters a little, the crop does not.
const FACES = [[700, 330], [1220, 335], [1335, 345], [1605, 352], [1705, 350], [1825, 352], [1925, 350]]
const trk = { on: false, x: 0, y: 0, z: 1, t: Date.now() }
export function setTracking(on) { trk.on = !!on }
function trackStep(cx, cy, vw) {
  const now = Date.now(), dt = Math.min(1, (now - trk.t) / 1000); trk.t = now
  const near = FACES.map(([x, y]) => ({ x, y, d: Math.abs(x - cx) })).sort((a, b) => a.d - b.d)[0]
  const live = trk.on && near && near.d < vw * 0.6
  const k = 1 - Math.exp(-dt / 0.9)
  const jitter = Math.sin(now / 430) * 22 + Math.sin(now / 170) * 9
  trk.x += ((live ? near.x + jitter - cx : 0) - trk.x) * k
  trk.y += ((live ? near.y - cy : 0) - trk.y) * k
  trk.z += ((live ? 1.35 : 1) - trk.z) * k
  return trk
}

function camInner(w, h) {
  const { pan, tilt, zoom } = camPos
  const scale = 1 + (zoom / 16384) * 3.5
  const cx0 = 1000 + pan * 8, cy0 = 400 - tilt * 8
  const tk = trackStep(cx0, cy0, 1000 / scale)
  const vw = 1000 / scale / tk.z, vh = (vw * h) / w
  const vx = cx0 + tk.x - vw / 2, vy = cy0 + tk.y - vh / 2
  return `<svg x="0" y="0" width="${w}" height="${h}" viewBox="${vx.toFixed(1)} ${vy.toFixed(1)} ${vw.toFixed(1)} ${vh.toFixed(1)}" preserveAspectRatio="xMidYMid slice">${ROOM}</svg>`
}

function bar(w, h, f, left, right) {
  return `<rect x="0" y="${h - f * 2.2}" width="${w}" height="${f * 2.2}" fill="#000" opacity=".55"/><text x="${f}" y="${h - f * 0.7}" font-family="monospace" font-size="${f}" fill="#9fe3a8">${left}</text><text x="${w - f}" y="${h - f * 0.7}" font-family="monospace" font-size="${f}" fill="#ddd" text-anchor="end">${right}</text>`
}

function cameraView(name, w) {
  const h = Math.round((w * 9) / 16)
  const { pan, tilt, zoom } = camPos
  const f = Math.max(9, Math.round(w / 38))
  const clock = new Date().toLocaleTimeString('en-US', { hour12: false })
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${camInner(w, h)}${bar(w, h, f, `CAM 1 (sim)  P ${pan.toFixed(1)}  T ${tilt.toFixed(1)}  Z ${Math.round(zoom)}${trk.on ? '  TRACK' : ''}`, `${/camera/i.test(name) ? 'CAMERA' : name.toUpperCase()}  ${clock}`)}</svg>`)
}

// The camera on the left and a Zoom gallery of remote offices on the right.
function zoomView(w) {
  const h = Math.round((w * 9) / 16)
  const lw = Math.round(w * 0.62), gx = lw + 4, gw = w - gx
  const f = Math.max(9, Math.round(w / 38))
  const n = Math.floor(Date.now() / 3000) % 8
  const tiles = Array.from({ length: 8 }, (_, k) => {
    const col = k % 2, row = Math.floor(k / 2), tw = (gw - 12) / 2, th = (h - 14 - 24) / 4
    const x = gx + 4 + col * (tw + 4), y = 24 + row * (th + 4)
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${tw.toFixed(1)}" height="${th.toFixed(1)}" fill="${['#3d6fa3', '#a35a5a', '#5a9a6a', '#8f7a3d', '#6a5a9a', '#3d8f8f', '#9a5a7a', '#5a6a8a'][k]}" ${k === n ? 'stroke="#3fe06a" stroke-width="3"' : ''}/><circle cx="${(x + tw / 2).toFixed(1)}" cy="${(y + th * 0.42).toFixed(1)}" r="${(th * 0.2).toFixed(1)}" fill="#e6d2bf"/><rect x="${(x + tw * 0.28).toFixed(1)}" y="${(y + th * 0.64).toFixed(1)}" width="${(tw * 0.44).toFixed(1)}" height="${(th * 0.36).toFixed(1)}" rx="6" fill="#2b2f3a"/><text x="${(x + 4).toFixed(1)}" y="${(y + th - 4).toFixed(1)}" ${A} font-size="${Math.round(f * 0.8)}" fill="#fff">Remote ${k + 1}</text>`
  }).join('')
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${camInner(lw, h).replace('<svg ', `<svg `)}<rect x="${lw}" y="0" width="${w - lw}" height="${h}" fill="#15171c"/><text x="${gx + 6}" y="16" ${A} font-size="${Math.round(f * 0.85)}" fill="#cfd6e0">Zoom - remote offices (8)</text>${tiles}${bar(lw, h, f, 'CAM 1 + ZOOM (sim)', '')}</svg>`)
}

function slideView(w) {
  const h = Math.round((w * 9) / 16)
  const n = Math.floor(Date.now() / 8000) % 4
  const dark = n === 0 || n === 3
  const head = (t) => `<rect width="1280" height="110" fill="#12304a"/><text x="60" y="72" ${A} font-size="44" font-weight="bold" fill="#fff">${t}</text>`
  const foot = `<rect x="60" y="640" width="1160" height="3" fill="${dark ? '#3a5a7a' : '#cfd8e0'}"/><text x="60" y="690" ${A} font-size="22" fill="${dark ? '#9fb8cc' : '#6b7a88'}">Harbour City 7  -  Holiday Lunch</text><text x="1220" y="690" ${A} font-size="22" fill="${dark ? '#9fb8cc' : '#6b7a88'}" text-anchor="end">${n + 1} / 4</text>`
  const flakes = Array.from({ length: 18 }, (_, k) => `<circle cx="${(k * 71 + 40) % 1280}" cy="${(k * 113 + 30) % 640}" r="${3 + (k % 3)}" fill="#fff" opacity=".7"/>`).join('')
  const body = [
    `<rect width="1280" height="720" fill="#12304a"/>${flakes}<rect y="470" width="1280" height="250" fill="#c4252d"/><rect y="470" width="1280" height="14" fill="#fff"/><text x="640" y="300" ${A} font-size="116" font-weight="bold" fill="#fff" text-anchor="middle">Happy Holidays</text><text x="640" y="385" ${A} font-size="44" fill="#9fd6ef" text-anchor="middle">from everyone at Harbour City 7</text><text x="640" y="620" ${A} font-size="34" fill="#fff" text-anchor="middle">Holiday Lunch</text>`,
    head('Our year in review') + ['Number one in the evening news, three quarters running', '12 community Take Action events', 'New streaming newsroom launched in March'].map((t, k) => `<circle cx="100" cy="${230 + k * 130}" r="14" fill="#c4252d"/><text x="140" y="${245 + k * 130}" ${A} font-size="44" fill="#1b2733">${t}</text>`).join(''),
    head('Evening news households (thousands)') + [410, 445, 485, 540].map((v, k) => `<rect x="${200 + k * 250}" y="${620 - v * 0.85}" width="160" height="${v * 0.85}" fill="${k === 3 ? '#c4252d' : '#1d6f8f'}"/><text x="${280 + k * 250}" y="${608 - v * 0.85}" ${A} font-size="32" fill="#1b2733" text-anchor="middle">${v}k</text><text x="${280 + k * 250}" y="636" ${A} font-size="26" fill="#6b7a88" text-anchor="middle">Q${k + 1}</text>`).join(''),
    `<rect width="1280" height="720" fill="#0d3f86"/><text x="640" y="100" ${A} font-size="72" font-weight="bold" fill="#fff" text-anchor="middle">Who's the Grinchiest?</text>` + [0, 1, 2].flatMap((c) => [0, 1].map((r) => `<rect x="${110 + c * 360}" y="${170 + r * 220}" width="330" height="190" rx="10" fill="#c7e03a"/><text x="${275 + c * 360}" y="${290 + r * 220}" ${A} font-size="64" font-weight="bold" fill="#1d3a0a" text-anchor="middle">${[1, 2, 3, 2, 3, 5][c + r * 3]} POINT${[1, 2, 3, 2, 3, 5][c + r * 3] > 1 ? 'S' : ''}</text>`)).join(''),
  ][n]
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="${n === 0 ? '#12304a' : n === 3 ? '#0d3f86' : '#f4f7fa'}"/>${body}${n === 0 || n === 3 ? '' : foot}</svg>`)
}

function holdingView(w) {
  const h = Math.round((w * 9) / 16)
  const t = Date.now() / 1000
  const clock = new Date().toLocaleTimeString('en-US', { hour12: false })
  const snow = Array.from({ length: 46 }, (_, k) => `<circle cx="${((k * 97 + t * (14 + (k % 3) * 6)) % 1300).toFixed(1)}" cy="${((k * 61 + t * (28 + (k % 5) * 12)) % 740).toFixed(1)}" r="${2 + (k % 4)}" fill="#fff" opacity="${0.5 + (k % 3) * 0.17}"/>`).join('')
  const lights = Array.from({ length: 33 }, (_, k) => `<circle cx="${k * 40 + 10}" cy="${24 + (k % 2) * 14}" r="7" fill="${['#e8403a', '#3fbf5a', '#f6c744', '#4aa8ff'][(k + Math.floor(t * 2)) % 4]}"/>`).join('')
  return uri(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 1280 720"><defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#0b1b2b"/><stop offset="1" stop-color="#16456a"/></linearGradient></defs><rect width="1280" height="720" fill="url(#bg)"/>${snow}<path d="M0 30 Q160 60 320 30 T640 30 T960 30 T1280 30" fill="none" stroke="#244" stroke-width="3"/>${lights}<text x="640" y="290" ${A} font-size="112" font-weight="bold" fill="#fff" text-anchor="middle">HOLIDAY LUNCH</text><text x="640" y="370" ${A} font-size="44" fill="#9fd6ef" text-anchor="middle">Harbour City 7  -  we start shortly</text><text x="640" y="660" font-family="monospace" font-size="34" fill="#cfe9f7" text-anchor="middle">${clock}</text></svg>`)
}

/** The picture for a scene or source, or null when this module does not draw it. */
export const demoPicture = (name, w) =>
  /^(presenter|two-shot|wide|camera)$/i.test(name) ? cameraView(name, w)
  : /^presenter \+ zoom$/i.test(name) ? zoomView(w)
  : /^(slides|slides pc)$/i.test(name) ? slideView(w)
  : /^holding$/i.test(name) ? holdingView(w)
  : null
