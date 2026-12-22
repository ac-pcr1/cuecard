// Strip setup: the name shown on each strip of the mixer, and which mics take part in the mixer's own AutoMix.
// Self-contained: console.html gives it a container and calls StripSetup.render(container, consoleState, { set, el, confirm, toast }).
// Colours and AutoMix weights are not here: their scales are not known yet (see KEYS.md).
window.StripSetup = (() => {
  const NAME_OK = /^[A-Za-z0-9 .+#_()&-]{0,16}$/
  const busy = new Set()
  let built = ''
  function render(box, c, api) {
    const { set, el, confirm, toast } = api
    const strips = c.strips.filter((s) => s.name !== null && s.kind !== 'master' && s.kind !== 'fx')
    const sig = strips.map((s) => s.id).join()
    if (built !== sig || !box.firstChild) {
      built = sig; box.textContent = ''
      const head = el('div', { cls: 'ss-head' })
      const am = el('button', { cls: 'ctl tog', id: 'ssAutoMix', text: 'AutoMix', title: "The mixer's own AutoMix: shares the mic gain between the people talking" })
      am.onclick = async () => {
        const on = !!window.StripSetup._c.autoMix
        if (!on && !(await confirm("Turn on the mixer's AutoMix? It starts lowering the mics that are not being used. Only the mics ticked below take part.", { ok: 'Turn on' }))) return
        set('amix', on ? 0 : 1)
      }
      head.append(am, el('span', { cls: 'note', text: 'Names show on the mixer. Tick a mic to include it in AutoMix.' }))
      box.append(head)
      for (const s of strips) {
        const inp = el('input', { type: 'text', maxlength: 16, placeholder: s.label, 'data-name': s.id, 'aria-label': s.label + ' name' })
        const save = () => {
          const v = inp.value.trim()
          if (!NAME_OK.test(v)) { toast('Names: up to 16 letters, digits, spaces and . + # _ ( ) & -'); return }
          busy.delete(s.id)
          if (v !== (window.StripSetup._c.strips.find((x) => x.id === s.id)?.name ?? '')) set(`${s.id}.name`, v)
        }
        inp.addEventListener('input', () => busy.add(s.id))
        inp.addEventListener('change', save)
        inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') inp.blur() })
        const row = el('div', { cls: 'ss-row', 'data-id': s.id }, [el('label', { text: s.label }), inp])
        if (s.autoMix !== null) {
          const cb = el('input', { type: 'checkbox', 'data-amix': s.id, 'aria-label': s.label + ' in AutoMix' })
          cb.onchange = () => set(`${s.id}.amix`, cb.checked ? 1 : 0)
          row.append(el('label', { cls: 'ss-am' }, [cb, document.createTextNode(' AutoMix')]))
        }
        box.append(row)
      }
    }
    window.StripSetup._c = c
    const am = box.querySelector('#ssAutoMix'); if (am) { am.classList.toggle('on', !!c.autoMix); am.disabled = c.autoMix === null }
    for (const s of strips) {
      const inp = box.querySelector(`[data-name="${s.id}"]`)
      if (inp && !busy.has(s.id) && document.activeElement !== inp) inp.value = s.name || ''
      const cb = box.querySelector(`[data-amix="${s.id}"]`); if (cb) cb.checked = !!s.autoMix
    }
  }
  return { render, NAME_OK, _c: null }
})()
