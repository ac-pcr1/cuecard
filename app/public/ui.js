// In-app dialogs (replace the browser's confirm / prompt / alert).
// uiConfirm(msg, {ok, danger}) -> Promise<boolean>; uiPrompt(msg, value, {password}) -> Promise<string|null>; uiAlert(msg) -> Promise<void>
(() => {
  const css = document.createElement('style')
  css.textContent = `
  .uiBack { position:fixed; inset:0; background:#000a; z-index:1000; display:flex; align-items:center; justify-content:center; padding:16px; }
  .uiBox { background:#161c24; color:#e8edf3; border:1px solid #2c3a4a; border-radius:12px; padding:18px; width:min(440px,100%); box-shadow:0 12px 40px #000c; font:16px system-ui,sans-serif; }
  .uiBox p { margin:0 0 14px; white-space:pre-line; line-height:1.4; }
  .uiBox input { width:100%; box-sizing:border-box; font-size:18px; padding:10px; margin:0 0 14px; background:#0d1218; color:#e8edf3; border:1px solid #2c3a4a; border-radius:8px; }
  .uiBox .uiBtns { display:flex; gap:10px; justify-content:flex-end; }
  .uiBox button { min-height:44px; min-width:90px; font-size:16px; padding:0 16px; border-radius:8px; border:1px solid #2c3a4a; background:#222c38; color:#e8edf3; cursor:pointer; }
  .uiBox button.uiOk { background:#1e3a8a; border-color:#3b82f6; font-weight:700; }
  .uiBox button.uiDanger { background:#7a1f1b; border-color:#e5484d; }`
  document.head.appendChild(css)

  function dialog(msg, { input, value = '', password = false, ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
    return new Promise((resolve) => {
      const back = document.createElement('div'); back.className = 'uiBack'
      const box = document.createElement('div'); box.className = 'uiBox'; box.setAttribute('role', 'dialog'); box.setAttribute('aria-modal', 'true')
      const p = document.createElement('p'); p.textContent = msg; box.appendChild(p)
      let inp = null
      if (input) { inp = document.createElement('input'); inp.type = password ? 'password' : 'text'; inp.value = value; inp.autocomplete = 'off'; box.appendChild(inp) }
      const btns = document.createElement('div'); btns.className = 'uiBtns'
      const c = document.createElement('button'); c.textContent = cancel
      const o = document.createElement('button'); o.textContent = ok; o.className = 'uiOk' + (danger ? ' uiDanger' : '')
      if (cancel) btns.appendChild(c); btns.appendChild(o); box.appendChild(btns); back.appendChild(box)
      const done = (v) => { document.removeEventListener('keydown', key, true); back.remove(); resolve(v) }
      const key = (e) => { if (e.key === 'Escape') { e.preventDefault(); done(input ? null : false) } else if (e.key === 'Enter' && (input || e.target === o)) { e.preventDefault(); done(input ? inp.value : true) } }
      c.onclick = () => done(input ? null : false)
      o.onclick = () => done(input ? inp.value : true)
      back.addEventListener('mousedown', (e) => { if (e.target === back && cancel) done(input ? null : false) })
      document.addEventListener('keydown', key, true)
      document.body.appendChild(back)
      ;(inp || o).focus(); inp?.select()
    })
  }
  window.uiConfirm = (msg, o = {}) => dialog(msg, o)
  window.uiPrompt = (msg, value = '', o = {}) => dialog(msg, { ...o, input: true, value })
  window.uiAlert = (msg) => dialog(msg, { cancel: '' }).then(() => {})
})()
