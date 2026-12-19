// Shared UI: design tokens, accessibility basics, busy buttons and the in-app dialogs
// (uiConfirm / uiPrompt / uiAlert replace the browser's confirm / prompt / alert).
//   uiConfirm(msg, {ok, danger}) -> Promise<boolean>     uiPrompt(msg, value, {password}) -> Promise<string|null>     uiAlert(msg) -> Promise<void>
//   uiBusy(button, label, fn) -> runs fn() with the button locked and showing label; restores it after
(() => {
  const css = document.createElement('style')
  css.textContent = `
  :root { --dur-feedback:100ms; --dur-ui:200ms; --touch:44px; --focus:#3b82f6; }
  /* visible keyboard focus everywhere */
  :focus-visible { outline:2px solid var(--focus); outline-offset:2px; }
  /* every control is at least a finger wide and tall; checkboxes get a bigger box and a bigger label area */
  button, select { min-height:var(--touch); }
  input:not([type=checkbox]):not([type=range]):not([type=color]):not([type=hidden]) { min-height:var(--touch); }
  input[type=checkbox] { width:22px !important; height:22px !important; min-height:0 !important; flex:none; }
  label:has(> input[type=checkbox]) { display:inline-flex; align-items:center; gap:8px; min-height:var(--touch); padding-right:6px; }
  /* press and busy feedback within 100 ms */
  button { transition:transform var(--dur-feedback), opacity var(--dur-feedback); }
  button:active:not(:disabled) { transform:scale(.97); }
  button[aria-busy=true] { opacity:.7; cursor:progress; pointer-events:none; }
  button[aria-busy=true]::after { content:''; display:inline-block; width:.8em; height:.8em; margin-left:.5em; border:2px solid currentColor; border-right-color:transparent; border-radius:50%; animation:uiSpin .8s linear infinite; vertical-align:-.1em; }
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
})()
