// Shared UI: design tokens, accessibility basics, busy buttons and the in-app dialogs
// (uiConfirm / uiPrompt / uiAlert replace the browser's confirm / prompt / alert).
//   uiConfirm(msg, {ok, danger}) -> Promise<boolean>     uiPrompt(msg, value, {password}) -> Promise<string|null>     uiAlert(msg) -> Promise<void>
//   uiBusy(button, label, fn) -> runs fn() with the button locked and showing label; restores it after
(() => {
  const css = document.createElement('style')
  css.textContent = `
  :root { color-scheme:dark; --dur-feedback:100ms; --dur-ui:200ms; --touch:44px; --focus:#3b82f6; }
  /* visible keyboard focus everywhere */
  :focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
  /* every control is at least a finger wide and tall; checkboxes get a bigger box and a bigger label area */
  button, select { min-height:var(--touch); }
  input:not([type=checkbox]):not([type=range]):not([type=color]):not([type=hidden]) { min-height:var(--touch); }
  /* design rule: a horizontal slider never stretches across the window (long drags are hard to aim); vertical faders keep their height */
  input[type=range]:not(.fader) { max-width:320px; }
  input[type=checkbox] { width:22px !important; height:22px !important; min-height:0 !important; flex:none; }
  label:has(> input[type=checkbox]) { display:inline-flex; align-items:center; gap:8px; min-height:var(--touch); padding-right:6px; }
  /* press and busy feedback within 100 ms */
  button { transition:transform var(--dur-feedback), opacity var(--dur-feedback); }
  button:active:not(:disabled) { transform:scale(.97); }
  button[aria-busy=true] { opacity:.7; cursor:progress; pointer-events:none; }
  button[aria-busy=true]::after { content:''; display:inline-block; width:.8em; height:.8em; margin-left:.5em; border:2px solid currentColor; border-right-color:transparent; border-radius:50%; animation:uiSpin .8s linear infinite; vertical-align:-.1em; }
  /* header badges keep their place when hidden, so neighbours do not bounce (not on the operator page, where space is tighter) */
  body:not(:has(#layout)) .tag[hidden] { display:inline-block !important; visibility:hidden; }
  /* header links (back to the operator page, Help, ...) look the same on every page: no blue or purple link colours */
  header:not(#status) a.pill, header:not(#status) a.pill:visited { color:inherit; text-decoration:none; padding:6px 12px; font-size:13px; min-height:0; }
  @keyframes uiSpin { to { transform:rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { *, *::before, *::after { animation:none !important; transition:none !important; scroll-behavior:auto !important; } }
  .uiBack { position:fixed; inset:0; background:#000a; z-index:1000; display:flex; align-items:center; justify-content:center; padding:16px; }
  .uiBox { position:relative; background:#161c24; color:#e8edf3; border:1px solid #2c3a4a; border-radius:12px; padding:18px; width:min(440px,100%); box-shadow:0 12px 40px #000c; font:16px system-ui,sans-serif; }
  .uiBox p { margin:0 0 14px; padding-right:32px; white-space:pre-line; line-height:1.4; }
  .uiBox input { width:100%; box-sizing:border-box; font-size:18px; padding:10px; margin:0 0 14px; background:#0d1218; color:#e8edf3; border:1px solid #2c3a4a; border-radius:8px; }
  .uiBox .uiBtns { display:flex; gap:10px; justify-content:flex-end; }
  .uiBox button { min-height:var(--touch); min-width:90px; font-size:16px; padding:0 16px; border-radius:8px; border:1px solid #2c3a4a; background:#222c38; color:#e8edf3; cursor:pointer; }
  .uiBox button.uiOk { background:#1e3a8a; border-color:#3b82f6; font-weight:700; }
  .uiBox button.uiDanger { background:#7a1f1b; border-color:#e5484d; }
  .uiBox button.uiX { position:absolute; top:6px; right:6px; min-width:var(--touch); padding:0; font-size:22px; background:transparent; border-color:transparent; }`
  document.head.appendChild(css)

  // Updates an element's contents in place. The room state arrives every second, and rebuilding a list each time swapped
  // the button under the operator's finger for a new one, so the press was lost. Elements that are still there are kept.
  window.uiHTML = (el, html) => {
    if (el._html === html) return
    el._html = html
    const t = document.createElement('template'); t.innerHTML = html
    morph(el, t.content)
  }
  function morph(old, next) {
    const a = [...old.childNodes], b = [...next.childNodes]
    b.forEach((n, i) => {
      const o = a[i]
      if (!o) return old.appendChild(n)
      // a busy button restores its own label when done, so it is replaced rather than updated underneath
      if (o.nodeType !== n.nodeType || o.nodeName !== n.nodeName || (o.nodeType === 1 && o.getAttribute('aria-busy') === 'true')) return old.replaceChild(n, o)
      if (o.nodeType !== 1) { if (o.nodeValue !== n.nodeValue) o.nodeValue = n.nodeValue; return }
      for (const { name } of [...o.attributes]) if (!n.hasAttribute(name)) o.removeAttribute(name)
      for (const { name, value } of [...n.attributes]) if (o.getAttribute(name) !== value) { o.setAttribute(name, value); if (name === 'value') o.value = value }
      morph(o, n)
    })
    for (const extra of a.slice(b.length)) extra.remove()
  }

  // Simple or Advanced is this screen's own choice; the app's stored mode is what a new screen starts with.
  window.uiView = (stored) => /(?:^|;\s*)cc_view=(simple|advanced)\b/.exec(document.cookie)?.[1] ?? (stored === 'advanced' ? 'advanced' : 'simple')
  window.uiSetView = (m) => { document.cookie = `cc_view=${m}; Path=/; Max-Age=31536000; SameSite=Lax` }

  window.uiBusy = async (btn, label, fn) => {
    if (!btn || btn.getAttribute('aria-busy') === 'true') return
    const old = btn.innerHTML, w = btn.offsetWidth
    btn.setAttribute('aria-busy', 'true'); if (label) { btn.style.minWidth = w + 'px'; btn.textContent = label }
    try { return await fn() } finally { btn.removeAttribute('aria-busy'); btn.style.minWidth = ''; btn.innerHTML = old }
  }

  let seq = 0
  function dialog(msg, { input, value = '', password = false, ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
    return new Promise((resolve) => {
      const opener = document.activeElement
      const back = document.createElement('div'); back.className = 'uiBack'
      const box = document.createElement('div'); box.className = 'uiBox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true')
      const id = 'uiMsg' + ++seq; box.setAttribute('aria-labelledby', id)
      const p = document.createElement('p'); p.id = id; p.textContent = msg; box.appendChild(p)
      const x = document.createElement('button'); x.className = 'uiX'; x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u00d7'; box.appendChild(x)
      let inp = null
      if (input) { inp = document.createElement('input'); inp.type = password ? 'password' : 'text'; inp.value = value; inp.autocomplete = 'off'; inp.setAttribute('aria-labelledby', id); box.appendChild(inp) }
      const btns = document.createElement('div'); btns.className = 'uiBtns'
      const c = document.createElement('button'); c.type = 'button'; c.textContent = cancel
      const o = document.createElement('button'); o.type = 'button'; o.textContent = ok; o.className = 'uiOk' + (danger ? ' uiDanger' : '')
      if (cancel) btns.appendChild(c); btns.appendChild(o); box.appendChild(btns); back.appendChild(box)
      const done = (v) => { document.removeEventListener('keydown', key, true); back.remove(); try { opener?.focus() } catch {} resolve(v) }
      const cancelled = () => done(input ? null : false)
      const key = (e) => {
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cancelled() }
        else if (e.key === 'Enter' && (input || e.target === o)) { e.preventDefault(); done(input ? inp.value : true) }
        else if (e.key === 'Tab') { // keep focus inside the dialog
          const f = [...box.querySelectorAll('button, input')].filter((n) => !n.disabled)
          const first = f[0], last = f[f.length - 1]
          if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
          else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
          else if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus() }
        }
      }
      c.onclick = cancelled; x.onclick = cancelled
      o.onclick = () => done(input ? inp.value : true)
      back.addEventListener('mousedown', (e) => { if (e.target === back) cancelled() })
      document.addEventListener('keydown', key, true)
      document.body.appendChild(back)
      ;(inp || o).focus(); inp?.select()
    })
  }
  window.uiConfirm = (msg, o = {}) => dialog(msg, o)
  window.uiPrompt = (msg, value = '', o = {}) => dialog(msg, { ...o, input: true, value })
  window.uiAlert = (msg) => dialog(msg, { cancel: '', ok: 'Got it' }).then(() => {})

  // Joystick: drag the knob. 8 directions, dead zone in the middle, speed grows with how far you push and ramps up the longer you hold.
  // opts: { maxSpeed(): number, move(pan, tilt, speed): Promise, enabled(): boolean }
  window.uiJoystick = (joy, o) => {
    if (!document.getElementById('joyCss')) {
      const st = document.createElement('style'); st.id = 'joyCss'
      st.textContent = '.joy{flex:none;width:clamp(110px,21vh,190px);height:clamp(110px,21vh,190px);border-radius:50%;background:radial-gradient(circle,#2a2f36 0 62%,#1d2127 63% 100%);border:2px solid var(--line);position:relative;touch-action:none;user-select:none;-webkit-user-select:none;margin:4px auto}.joy i{position:absolute;left:50%;top:50%;width:30%;height:30%;margin:-15% 0 0 -15%;border-radius:50%;background:#5b6472;border:2px solid #8b95a5;box-shadow:0 2px 8px #0008;pointer-events:none;transition:background var(--dur-feedback,100ms)}.joy.held i{background:#2f6df0;border-color:#a9c4ff}.joy.held{border-color:var(--accent)}.joy span{position:absolute;color:var(--muted);font-size:12px;pointer-events:none;opacity:.7}.joy .u{top:6px;left:calc(50% - 5px)}.joy .d{bottom:6px;left:calc(50% - 5px)}.joy .l{left:8px;top:calc(50% - 9px)}.joy .r{right:8px;top:calc(50% - 9px)}.joyLbl{flex:none;text-align:center;font-size:12px;font-weight:700;letter-spacing:.08em;color:var(--muted);text-transform:uppercase}.joyCap{flex:none;text-align:center;font-size:12px;color:var(--muted);margin-bottom:8px}'
      document.head.appendChild(st)
    }
    joy.classList.add('joy'); joy.setAttribute('role', 'application'); joy.setAttribute('aria-label', 'Camera joystick. Drag to move.')
    joy.innerHTML = '<span class="u">&#9650;</span><span class="d">&#9660;</span><span class="l">&#9664;</span><span class="r">&#9654;</span><i></i>'
    joy.insertAdjacentHTML('beforebegin', '<div class="joyLbl" data-joy-for>' + (o.label || 'Head') + '</div>'); joy.insertAdjacentHTML('afterend', '<div class="joyCap" data-joy-for>' + (o.caption || 'pan \u00b7 tilt') + '</div>')
    const grp = [joy.previousElementSibling, joy.nextElementSibling]
    new MutationObserver(() => grp.forEach((g) => (g.hidden = getComputedStyle(joy).display === 'none'))).observe(document.body, { attributes: true, attributeFilter: ['class'] })
    const knob = joy.querySelector('i'); let st = null
    const send = () => {
      if (!st) return
      if (o.analog) { // proportional: small dead zone, then a squared curve so gentle pushes are slow and fine; the server eases changes
        const m = Math.max(0, (st.raw - 0.12) / 0.88), k = st.raw > 0 ? (m * m) / st.raw : 0
        const x = Math.round(st.nx * k * 100) / 100, y = Math.round(st.ny * k * 100) / 100, key = x + ',' + y
        if (key === st.last && Date.now() - st.at < 400) return
        st.last = key; st.at = Date.now(); o.analog(x, y, o.maxSpeed()); return
      }
      const held = (Date.now() - st.t0) / 1000, ramp = Math.min(1, 0.35 + held / 1.5)
      const sp = Math.max(1, Math.round(o.maxSpeed() * st.mag * ramp)), key = st.pan + ',' + st.tilt + ',' + sp
      if (key === st.last && Date.now() - st.at < 300) return
      st.last = key; st.at = Date.now(); o.move(st.pan, st.tilt, sp)
    }
    const upd = (e) => {
      const r = joy.getBoundingClientRect(), R = r.width / 2, K = knob.offsetWidth / 2
      let dx = e.clientX - (r.left + R), dy = e.clientY - (r.top + R); const d = Math.hypot(dx, dy)
      if (d > R - K) { dx *= (R - K) / d; dy *= (R - K) / d }
      knob.style.transform = `translate(${dx}px,${dy}px)`
      const mag = Math.min(1, d / (R - K))
      st.raw = mag; st.nx = dx / (R - K); st.ny = -dy / (R - K)
      if (!o.analog && mag < 0.2) { st.pan = 0; st.tilt = 0; st.mag = 0; st.t0 = Date.now(); return }
      const a = Math.atan2(-dy, dx) * 180 / Math.PI
      st.pan = Math.abs(a) < 67.5 ? 1 : Math.abs(a) > 112.5 ? -1 : 0
      st.tilt = a > 22.5 && a < 157.5 ? 1 : a < -22.5 && a > -157.5 ? -1 : 0
      st.mag = mag
    }
    const end = () => { if (!st) return; clearInterval(st.timer); st = null; joy.classList.remove('held'); knob.style.transform = ''; if (o.analog) o.analog(0, 0, o.maxSpeed()); else o.move(0, 0, 1) }
    joy.addEventListener('pointerdown', (e) => { if (!o.enabled()) return; joy.setPointerCapture(e.pointerId); joy.classList.add('held'); st = { pan: 0, tilt: 0, mag: 0, raw: 0, nx: 0, ny: 0, t0: Date.now(), last: '', at: 0 }; upd(e); send(); st.timer = setInterval(send, 150) })
    joy.addEventListener('pointermove', (e) => { if (st) { upd(e); send() } })
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) joy.addEventListener(ev, end)
    addEventListener('blur', end); document.addEventListener('visibilitychange', end)
  }

  // press-and-hold controls (camera, joystick, mute) must not pop the browser's right-click / long-press menu
  document.addEventListener('contextmenu', (e) => { if (e.target.closest && e.target.closest('button, .joy, [role=button], input[type=range]')) e.preventDefault() })
  { const st = document.createElement('style'); st.textContent = 'button,.joy,input[type=range]{-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}'; document.head.appendChild(st) }

  // Info panel: uiPanel(title, html) -> { el, close, update(html) }. html must already be escaped. Esc, x and backdrop close it.
  window.uiPanel = (title, html, { onClose } = {}) => {
    const opener = document.activeElement
    const back = document.createElement('div'); back.className = 'uiBack'
    const box = document.createElement('div'); box.className = 'uiBox'; box.style.width = 'min(560px,100%)'; box.style.maxHeight = '90vh'; box.style.overflow = 'auto'
    box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true'); box.setAttribute('aria-label', title)
    const x = document.createElement('button'); x.className = 'uiX'; x.type = 'button'; x.setAttribute('aria-label', 'Close'); x.textContent = '\u00d7'
    const body = document.createElement('div'); body.innerHTML = html
    box.appendChild(x); box.appendChild(body); back.appendChild(box)
    const close = () => { document.removeEventListener('keydown', key, true); back.remove(); try { opener?.focus() } catch {} onClose?.() }
    const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close() } else if (e.key === 'Tab') {
      const f = [...box.querySelectorAll('button, a[href], input')].filter((n) => !n.disabled), first = f[0], last = f[f.length - 1]
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus() }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus() }
      else if (!box.contains(document.activeElement)) { e.preventDefault(); first.focus() }
    } }
    x.onclick = close; back.addEventListener('mousedown', (e) => { if (e.target === back) close() })
    document.addEventListener('keydown', key, true); document.body.appendChild(back); x.focus()
    return { el: box, close, update: (h) => { if (h !== body.dataset.h) { body.dataset.h = h; body.innerHTML = h; return true } return false } }
  }
})()

// Wording and the mode bar. Wording is one table (/copy.json) with a simple and an advanced text per message;
// the Simple / Advanced toggle picks which one is shown. uiT(key, {values}) returns the text.
;(() => {
  let table = {}, mode = 'simple'
  window.uiT = (key, vars = {}) => { const e = table[key]; return e ? e[mode].replace(/\{(\w+)\}/g, (_, n) => vars[n] ?? '') : key }
  const css = document.createElement('style')
  css.textContent = `
  :root { --modebar:26px; }
  html { padding-top:var(--modebar); box-sizing:border-box; }
  #modeBar { position:fixed; top:0; left:0; right:0; height:var(--modebar); z-index:2000; display:flex; align-items:center; justify-content:center; gap:10px;
    font:600 13px/1 system-ui, -apple-system, "Segoe UI", sans-serif; letter-spacing:.02em; white-space:nowrap; overflow:hidden; padding:0 8px; }
  #modeBar span { overflow:hidden; text-overflow:ellipsis; }
  #modeBar.dry { background:#7c4a03; color:#ffe7b3; }
  #modeBar.lost { background:#b91c1c; color:#fff; }
  #modeBar.ctl { background:#14532d; color:#bbf7d0; }
  #modeBar.watch { background:repeating-linear-gradient(135deg,#b45309 0 14px,#92400e 14px 28px); color:#fff; }
  #modeBar button { min-height:0; height:20px; padding:0 10px; font-size:12px; border-radius:10px; border:1px solid #fff8; background:#0006; color:#fff; cursor:pointer; }`
  document.head.appendChild(css)
  const bar = document.createElement('div')
  bar.id = 'modeBar'; bar.setAttribute('role', 'status')
  document.body.prepend(bar)
  let last = '', who = null, testing = ''
  const paint = () => {
    if (!who) return
    const w = who, key = [w.control, w.pinAvailable, w.via, mode, testing, Object.keys(table).length].join('|')
    if (key === last) return
    last = key
    bar.className = w.control ? 'ctl' : 'watch'
    const t = document.createElement('span')
    t.textContent = w.control ? '\u25CF ' + uiT('bar.control', { via: w.via ? uiT('bar.control.' + w.via) : '' }).replace(/ \u2013 $/, '') : uiT('bar.watch')
    if (testing) { // rehearsal and dry run look like a live show otherwise: say so at the top of every page
      if (w.control) bar.className = 'dry'
      t.textContent = testing + ' \u00b7 ' + t.textContent
    }
    bar.replaceChildren(t)
    if (w.control && w.via === 'pin') {
      const l = document.createElement('button'); l.textContent = uiT('btn.lock')
      l.onclick = async () => { await fetch('/api/lock', { method: 'POST' }); location.reload() }
      bar.appendChild(l)
    }
    if (!w.control && w.pinAvailable) {
      const b = document.createElement('button'); b.textContent = uiT('btn.unlock')
      b.onclick = async () => {
        const pin = await uiPrompt('Control PIN', '', { password: true }); if (!pin) return
        const r = await fetch('/api/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) }).then((x) => x.json())
        if (r.ok) location.reload(); else await uiAlert(r.reason || 'Wrong PIN')
      }
      bar.appendChild(b)
    }
  }
  const check = async () => {
    if (document.hidden) return
    try {
      const [w, m, c] = await Promise.all([fetch('/api/whoami').then((r) => r.json()), fetch('/api/mode').then((r) => r.json()), Object.keys(table).length ? Promise.resolve(null) : fetch('/copy.json').then((r) => r.json())])
      if (c) table = Object.fromEntries(Object.entries(c).filter(([k, v]) => !k.startsWith('_') && v && v.simple !== undefined))
      mode = uiView(m.mode); testing = m.rehearsal ? 'REHEARSAL: nothing is sent' : m.dryRun ? 'DRY RUN: nothing is sent to the mixer' : ''; who = w; paint(); say()
    } catch { last = ''; who = null; bar.className = 'lost'; bar.textContent = 'Cannot reach Cue Card: this screen is out of date' }
  }
  // Static page text: a span with a data-say attribute shows the simple or advanced wording for the current mode.
  const say = () => document.querySelectorAll('[data-say]').forEach((el) => { const e = table[el.dataset.say]; if (e && el._said !== mode) { el._said = mode; el.innerHTML = e[mode] } })
  new MutationObserver(say).observe(document.documentElement, { childList: true, subtree: true })
  window.uiRefreshWording = check
  check(); setInterval(check, 2500); document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
})()

// ---- several cameras: every /api/camera call carries ?cam=<id> for the camera chosen here (empty = the first)
window.CAM = localStorage.getItem('cam') || ''
{
  const f = window.fetch.bind(window)
  window.fetch = (u, o) => f(typeof u === 'string' && window.CAM && u.startsWith('/api/camera') ? u + (u.includes('?') ? '&' : '?') + 'cam=' + encodeURIComponent(window.CAM) : u, o)
}
window.uiCamPicker = (box, cameras, onChange) => {
  if (!box) return
  cameras = cameras || []
  if (window.CAM && !cameras.some((c) => c.id === window.CAM)) window.CAM = ''
  const cur = window.CAM || cameras[0]?.id
  box.hidden = cameras.length < 2
  const h = cameras.map((c) => `<button type="button" data-cid="${c.id}" class="${c.id === cur ? 'on' : ''}" title="${(c.status || '')}${c.active === true ? ', on air' : ''}">${c.label.replace(/[<>&"]/g, '')}${c.active === true ? ' \u25CF' : ''}</button>`).join('')
  if (box.dataset.h !== h) { box.dataset.h = h; box.innerHTML = h }
  if (!box._wired) { box._wired = true; box.addEventListener('click', (e) => { const b = e.target.closest('[data-cid]'); if (!b) return; window.CAM = b.dataset.cid; try { localStorage.setItem('cam', window.CAM) } catch {} box.dataset.h = ''; onChange && onChange() }) }
}
{ const st = document.createElement('style'); st.textContent = '.cpick{display:flex;gap:6px;flex-wrap:wrap;margin:6px 0}.cpick[hidden]{display:none}.cpick button.on{background:var(--accent,#3b6fd4);border-color:var(--accent,#3b6fd4);color:#fff}'; document.head.appendChild(st) }

// Pick then confirm: one dropdown, and once a value is chosen an inline "Load X? [Load] [Cancel]" appears.
//   uiPick(select, {verb, question(value, label), run(value), done(value, label), danger, track})
//   track:true remembers the last loaded value and asks nothing when it is re-picked. Returns {set(value), reset()}.
(() => {
  const css = document.createElement('style')
  css.textContent = `
  .pickask { display:inline-flex; align-items:center; gap:8px; flex-wrap:wrap; } .pickask[hidden] { display:none; }
  .pickask .pq { font-size:14px; }
  .pickask button.go { background:#1e3a8a; border:1px solid #3b82f6; color:#fff; font-weight:700; }
  .pickask button.go.danger { background:#7f1d1d; border-color:#ef4444; }
  .pickdone { font-size:13px; color:var(--muted,#8b939c); }`
  document.head.appendChild(css)
  window.uiPick = (sel, o) => {
    const ask = document.createElement('span'); ask.className = 'pickask'; ask.hidden = true
    ask.innerHTML = '<span class="pq"></span><button type="button" class="go"></button><button type="button">Cancel</button>'
    const done = document.createElement('span'); done.className = 'pickdone'; done.setAttribute('role', 'status')
    const anchor = sel.closest('label') || sel
    anchor.after(ask); ask.after(done)
    const [pq, go, no] = [ask.querySelector('.pq'), ask.querySelector('.go'), ask.querySelector('button:not(.go)')]
    const verb = o.verb || 'Load'; go.textContent = verb; go.classList.toggle('danger', !!o.danger)
    let cur = o.track ? sel.value : null, timer
    const label = () => sel.selectedOptions[0]?.textContent || sel.value
    const hide = () => { ask.hidden = true }
    sel.addEventListener('change', () => {
      done.textContent = ''
      if (sel.value === '') return hide()
      if (o.track && sel.value === cur) return hide()
      pq.textContent = o.question ? o.question(sel.value, label()) : `${verb} \u201c${label()}\u201d?`
      ask.hidden = false
    })
    no.onclick = () => { if (o.track) sel.value = cur; else if (o.reset) sel.value = ''; hide(); sel.focus() }
    ask.addEventListener('keydown', (e) => { if (e.key === 'Escape') no.onclick() })
    go.onclick = async () => {
      const v = sel.value, l = label(); hide()
      try {
        const r = await o.run(v)
        if (r === false) { if (o.track) sel.value = cur; else if (o.reset) sel.value = ''; return }
        if (o.track) cur = v
        if (o.reset) sel.value = ''
        done.textContent = o.done ? o.done(v, l) : '\u2713 ' + l + ' loaded'
      } catch { if (o.track) sel.value = cur; else if (o.reset) sel.value = ''; done.textContent = 'Could not load ' + l }
      clearTimeout(timer); timer = setTimeout(() => { done.textContent = '' }, 4000)
    }
    return { busy: () => !ask.hidden, set(v) { sel.value = v; cur = v; hide() }, reset() { hide(); done.textContent = '' } }
  }
})()

// Unlock button for "Watch only" pages: shown while this device has no control and a PIN exists.
// Re-checks every 5 s, so a missed first check (app restarting) or an expired PIN session fixes itself.
window.uiUnlockButton = () => {
  let btn = null
  const check = async () => {
    if (document.hidden) return
    try {
      const w = await fetch('/api/whoami').then((r) => r.json())
      const need = !w.control && w.pinAvailable
      if (need && !btn) {
        btn = document.createElement('button'); btn.className = 'pill'; btn.textContent = 'Unlock'
        btn.onclick = async () => {
          const pin = await uiPrompt('Control PIN', '', { password: true }); if (!pin) return
          const r = await fetch('/api/unlock', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ pin }) }).then((x) => x.json())
          if (r.ok) location.reload(); else await uiAlert(r.reason || 'Wrong PIN')
        }
        ;(document.querySelector('header') || document.body).appendChild(btn)
      } else if (!need && btn) { btn.remove(); btn = null }
    } catch {}
  }
  check(); setInterval(check, 5000); document.addEventListener('visibilitychange', () => { if (!document.hidden) check() })
}

// Standard page header: <header data-help="/help#topic"> gets a round help icon at the far right.
(() => {
  const css = document.createElement('style')
  css.textContent = `
  .helpIcon { margin-left:auto; flex:none; width:34px; height:34px; box-sizing:border-box; border-radius:50%; display:inline-flex; align-items:center; justify-content:center; background:var(--panel2,#1c2025); border:2px solid var(--accent,#3b82f6); color:var(--accent,#3b82f6); text-decoration:none; }
  .helpIcon svg { width:20px; height:20px; fill:none; stroke:currentColor; stroke-width:2; stroke-linecap:round; stroke-linejoin:round; } .helpIcon:hover { background:var(--accent,#3b82f6); color:#fff; }
  header .tag.hideok { display:none; }`
  document.head.appendChild(css)
  document.querySelectorAll('header[data-help]').forEach((h) => {
    const a = document.createElement('a'); a.className = 'helpIcon'; a.href = h.dataset.help; a.title = 'Help and manual'; a.setAttribute('aria-label', 'Help and manual')
    a.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.2a2.8 2.8 0 1 1 4.1 2.5c-.9.5-1.4 1.1-1.4 2.1"/><circle cx="12" cy="17" r=".6" fill="currentColor"/></svg>'
    h.appendChild(a)
  })
})()

// Page menu: the control pages (Console, Camera, Wireless, Setup, ...) share one list. On a wide window it is a rail on the left;
// on a narrow one the same list opens from a Menu button in the header. The operator page has its own header menu and no rail.
;(() => {
  const here = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/'
  if (here === '/' || here === '/index' || here === '/presenter' || here === '/countdown' || here === '/mix' || here === '/help') return
  const I = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`
  const ITEMS = [
    { href: '/?operator=1', label: 'Run show', icon: I('<path d="M7 4v16l13-8z"/>') },
    { href: '/console', label: 'Console', icon: I('<path d="M5 4v16M12 4v16M19 4v16"/><circle cx="5" cy="9" r="2" fill="currentColor"/><circle cx="12" cy="15" r="2" fill="currentColor"/><circle cx="19" cy="8" r="2" fill="currentColor"/>') },
    { href: '/camera', label: 'Camera', icon: I('<path d="M4 8h3l1.5-2h7L17 8h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>') },
    { href: '/wireless', label: 'Wireless', icon: I('<path d="M12 20v-9"/><circle cx="12" cy="9" r="2"/><path d="M7.5 13.5a6 6 0 0 1 0-9M16.5 13.5a6 6 0 0 0 0-9"/>') },
    { href: '/countdown-look', label: 'Countdown look', icon: I('<circle cx="12" cy="13" r="7.5"/><path d="M12 9v4l3 2M9.5 3h5"/>') },
    { href: '/devices', label: 'Setup', icon: I('<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>') },
    { href: '/help', label: 'Help', icon: I('<circle cx="12" cy="12" r="9.5"/><path d="M9.3 9.2a2.8 2.8 0 1 1 4.1 2.5c-.9.5-1.4 1.1-1.4 2.1"/>') },
  ]
  const isHere = (it) => it.href.split('?')[0] === here
  const list = () => ITEMS.map((it) => `<a href="${it.href}"${isHere(it) ? ' aria-current="page"' : ''}>${it.icon}<span>${it.label}</span></a>`).join('')
  const css = document.createElement('style')
  css.textContent = `
  #pageRail { position:fixed; left:0; top:0; bottom:0; width:176px; z-index:20; background:var(--panel,#1a1d21); border-right:1px solid var(--line,#33383f); padding:12px 8px; display:none; flex-direction:column; gap:2px; overflow:auto; }
  #pageRail .rt { padding:6px 10px 12px; font-size:11px; font-weight:700; letter-spacing:.09em; color:var(--muted,#8b939c); }
  #pageRail a, #pageMenu a { display:flex; align-items:center; gap:10px; padding:10px; min-height:var(--touch,44px); border-radius:8px; color:inherit; text-decoration:none; font-size:14px; }
  #pageRail a:hover, #pageMenu a:hover { background:var(--panel2,#23272c); }
  #pageRail a[aria-current], #pageMenu a[aria-current] { background:var(--panel2,#23272c); font-weight:700; box-shadow:inset 3px 0 0 var(--accent,#3b82f6); }
  #pageRail svg, #pageMenu svg { width:20px; height:20px; flex:none; fill:none; stroke:var(--accent,#3b82f6); stroke-width:1.8; stroke-linecap:round; stroke-linejoin:round; }
  #pageMenuWrap { position:relative; display:inline-block; } #pageMenu { position:absolute; left:0; top:110%; z-index:30; width:220px; background:var(--panel,#1a1d21); border:1px solid var(--accent,#3b82f6); border-radius:12px; padding:6px; box-shadow:0 12px 32px #000c; } #pageMenu[hidden] { display:none; }
  @media (min-width:1100px) { #pageRail { display:flex; } body.hasRail { padding-left:176px; } #pageMenuWrap { display:none; } }`
  document.head.appendChild(css)
  const rail = document.createElement('nav'); rail.id = 'pageRail'; rail.setAttribute('aria-label', 'Pages'); rail.innerHTML = '<div class="rt">CUE CARD</div>' + list()
  const mount = () => {
    document.body.classList.add('hasRail'); document.body.appendChild(rail)
    const h = document.querySelector('header')
    if (h) {
      const w = document.createElement('span'); w.id = 'pageMenuWrap'
      w.innerHTML = '<button id="pageMenuBtn" type="button" aria-haspopup="true" aria-expanded="false">Menu &#9662;</button><div id="pageMenu" hidden>' + list() + '</div>'
      h.insertBefore(w, h.firstChild)
      const btn = w.querySelector('#pageMenuBtn'), menu = w.querySelector('#pageMenu')
      const set = (open) => { menu.hidden = !open; btn.setAttribute('aria-expanded', String(open)) }
      btn.onclick = (e) => { e.stopPropagation(); set(menu.hidden) }
      document.addEventListener('click', () => set(false))
      document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { set(false); btn.focus() } })
    }
  }
  if (document.body) mount(); else document.addEventListener('DOMContentLoaded', mount)
})()

// Show bar: the control pages keep the current step, Next and SAFE at the bottom, so opening the console or the camera
// in the middle of a show does not take the show out of reach. The operator page has its own; room screens never get one.
;(() => {
  const here = location.pathname.replace(/\.html$/, '').replace(/\/$/, '') || '/'
  if (!['/console', '/camera', '/wireless', '/devices', '/countdown-look', '/mix', '/help'].includes(here)) return
  const css = document.createElement('style')
  css.textContent = `
  :root { --showbar:64px; }
  html { padding-bottom:var(--showbar); }
  body.lay-one, body.lay-live, body.lay-tune { height:calc(100vh - var(--modebar, 0px) - var(--showbar)); }
  #toast { bottom:calc(var(--showbar) + 16px); }
  details.fine > .fgrid { bottom:calc(var(--showbar) + 16px); }
  #showBar { position:fixed; left:0; right:0; bottom:0; height:var(--showbar); z-index:900; box-sizing:border-box; display:flex; align-items:center; gap:10px; padding:8px 10px;
    background:var(--panel,#1a1d21); border-top:2px solid var(--line,#33383f); font:15px/1.25 system-ui, -apple-system, "Segoe UI", sans-serif; color:var(--text,#e8edf3); }
  #showBar .sbNow { flex:1; min-width:0; } #showBar .sbNow > * { display:block; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #showBar .sbNow small { color:var(--muted,#8b939c); }
  #showBar a, #showBar button { flex:none; min-height:48px; box-sizing:border-box; border-radius:8px; border:1px solid var(--line,#33383f); background:var(--panel2,#23272c); color:inherit; font:700 15px system-ui,sans-serif; padding:0 14px; display:inline-flex; align-items:center; text-decoration:none; cursor:pointer; }
  #showBar [hidden] { display:none; }
  #showBar button:disabled { opacity:.45; cursor:default; }
  #showBar #sbNext { flex:0 1 320px; min-width:120px; background:#14532d; border-color:#22c55e; color:#fff; } #showBar #sbNext span { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  #showBar #sbSafe { min-width:96px; justify-content:center; background:#7a1f1b; border-color:#e5484d; color:#fff; }
  #showBar #sbSafe.on, #showBar #sbSafe.arm { background:#e5484d; }
  @media (max-width:560px) { #showBar { gap:6px; padding:8px 6px; } #showBar a { padding:0 10px; } #showBar #sbNext { flex-basis:110px; min-width:90px; padding:0 8px; } #showBar #sbSafe { min-width:74px; padding:0 8px; } }`
  document.head.appendChild(css)
  const bar = document.createElement('div')
  bar.id = 'showBar'; bar.setAttribute('role', 'region'); bar.setAttribute('aria-label', 'Show controls')
  bar.innerHTML = '<div class="sbNow"><b id="sbTitle">Show</b><small id="sbSub"></small></div><a href="/?operator=1" title="Back to the run of show">Run show</a><button id="sbSafe" type="button">SAFE</button><button id="sbNext" type="button" hidden><span></span></button>'
  document.body.appendChild(bar)
  const $b = (id) => bar.querySelector('#' + id)
  let S = null, armed = 0, note = '', noteUntil = 0
  const send = async (path, body) => {
    const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) }).then((x) => x.json()).catch(() => ({ ok: false, reason: 'Cannot reach Cue Card' }))
    if (r.ok === false || r.error) { note = r.reason || r.error; noteUntil = Date.now() + 5000 }
    const failed = (r.fired || []).filter((f) => !f.ok)
    if (failed.length) { note = 'Did not work: ' + failed.map((f) => f.what).join(', '); noteUntil = Date.now() + 8000 }
    await poll()
  }
  const paint = () => {
    const safe = $b('sbSafe'), next = $b('sbNext')
    if (!S) { $b('sbTitle').textContent = 'Cannot reach Cue Card'; $b('sbSub').textContent = ''; safe.disabled = next.disabled = true; return }
    $b('sbTitle').textContent = S.started ? `${S.index + 1}. ${S.title}` : 'Show not started'
    const left = S.endsAt ? Math.round((S.endsAt - Date.now() + (S.skew || 0)) / 1000) : null
    const time = left === null ? '' : ` \u00b7 ${left < 0 ? '+' : ''}${Math.floor(Math.abs(left) / 60)}:${String(Math.abs(left) % 60).padStart(2, '0')} ${left < 0 ? 'over' : 'left'}`
    $b('sbSub').textContent = note && Date.now() < noteUntil ? note : (S.rehearsal ? 'Rehearsal \u00b7 ' : '') + (S.safeLeft ? `${S.safeLeft} mic${S.safeLeft > 1 ? 's' : ''} still muted by SAFE \u00b7 ` : '') + `Step ${S.started ? S.index + 1 : 0} of ${S.total}` + time
    const arm = armed && Date.now() - armed < 3000
    if (!arm) armed = 0
    safe.disabled = !S.control; safe.classList.toggle('arm', !!arm); safe.classList.toggle('on', S.safe && !arm)
    safe.textContent = arm ? 'TAP AGAIN' : S.safe ? 'SAFE ON' : 'SAFE'
    next.hidden = !S.started
    next.disabled = !S.control || S.nextIndex === null
    next.firstChild.textContent = S.nextIndex === null ? 'Last step' : `Next: ${S.nextIndex + 1}. ${S.nextTitle}`
    next.title = next.firstChild.textContent
  }
  const poll = async () => {
    try { const r = await fetch('/api/showbar').then((x) => x.json()); S = { ...r, skew: Date.now() - r.now } } catch { S = null }
    paint()
  }
  $b('sbNext').onclick = async () => {
    if (!S || S.nextIndex === null) return
    const from = S.index
    if (S.red.length && !S.rehearsal && !await uiConfirm('Next step check is red:\n' + S.red.join('\n') + '\n\nGo anyway?', { ok: 'Go to next step', danger: true })) return
    await send('/api/show/next', { from, started: true })
  }
  $b('sbSafe').onclick = async () => {
    if (S?.safe) {
      if (await uiConfirm("Exit SAFE and stay on this step? It unmutes the mics SAFE muted, puts auto-level back if it was on, and returns to this step's scene.", { ok: 'Resume step' })) await send('/api/safe/resume')
      return
    }
    if (armed && Date.now() - armed < 3000) { armed = 0; await send('/api/safe'); return }
    armed = Date.now(); paint()
  }
  poll(); setInterval(() => { if (!document.hidden) poll() }, 1000)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) poll() })
})()
