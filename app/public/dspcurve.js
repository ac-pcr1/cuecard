/* Curve maths for the console page's EQ, compressor and gate graphs. Plain script: the page loads it, the tests run it too.
 * The EQ is drawn as the combined response of the high-pass and three bands (standard biquads at 48 kHz); the DLZ does not publish its
 * filter design, so these are the usual textbook shapes (peaking bell, 2nd-order high-pass), checked against the DLZ's own picture.
 * The compressor/gate "knee" key is 0..1; a soft knee here is up to 12 dB wide (a guess, shown only as a smoothing). */
var DspCurve = (function () {
  var FS = 48000
  function biquad(type, f, gain, q) {
    var w0 = 2 * Math.PI * Math.min(f, FS / 2 - 1) / FS, c = Math.cos(w0), a = Math.sin(w0) / (2 * q)
    if (type === 'hp') return { b: [(1 + c) / 2, -(1 + c), (1 + c) / 2], a: [1 + a, -2 * c, 1 - a] }
    var A = Math.pow(10, gain / 40)
    return { b: [1 + a * A, -2 * c, 1 - a * A], a: [1 + a / A, -2 * c, 1 - a / A] }
  }
  function magDb(bq, f) {
    var w = 2 * Math.PI * f / FS, c1 = Math.cos(w), s1 = Math.sin(w), c2 = Math.cos(2 * w), s2 = Math.sin(2 * w)
    var nr = bq.b[0] + bq.b[1] * c1 + bq.b[2] * c2, ni = -(bq.b[1] * s1 + bq.b[2] * s2)
    var dr = bq.a[0] + bq.a[1] * c1 + bq.a[2] * c2, di = -(bq.a[1] * s1 + bq.a[2] * s2)
    return 10 * Math.log10((nr * nr + ni * ni) / (dr * dr + di * di))
  }
  /** One band's gain at f. band: {freq, gain, q}. */
  function bandDb(band, f) { return magDb(biquad('peak', band.freq, band.gain, band.q), f) }
  function hpDb(freq, f) { return magDb(biquad('hp', freq, 0, Math.SQRT1_2), f) }
  /** Combined response at f. eq: { hp: {freq, on}, bands: [{freq, gain, q, on}] }. Bypassed parts are left out. */
  function eqDb(eq, f) {
    var db = 0
    if (eq.hp && eq.hp.on) db += hpDb(eq.hp.freq, f)
    for (var i = 0; i < eq.bands.length; i++) if (eq.bands[i].on) db += bandDb(eq.bands[i], f)
    return db
  }
  /** Compressor output level (dB) for input x (dB): threshold t, ratio r, knee 0..1, make-up gain g. */
  function compOut(x, t, r, knee, g) {
    var w = Math.max(0, knee) * 12, y
    if (w > 0 && x > t - w / 2 && x < t + w / 2) y = x + (1 / r - 1) * Math.pow(x - t + w / 2, 2) / (2 * w)
    else y = x <= t ? x : t + (x - t) / r
    return y + g
  }
  /** Gate output level for input x: below the threshold the signal drops by `depth` (negative dB). */
  function gateOut(x, t, depth, knee) {
    var w = Math.max(0, knee) * 12
    if (w > 0 && x > t - w / 2 && x < t + w / 2) return x + depth * Math.pow((t + w / 2 - x) / w, 2)
    return x >= t ? x : x + depth
  }
  /** The ratio that puts the compressor curve through (0 dB in, y out) with threshold t and make-up g (hard-knee maths). */
  function ratioFor(y, t, g) { var d = y - g - t; return d <= 0.05 ? 20 : Math.max(1, Math.min(20, -t / d)) }
  var api = { biquad: biquad, magDb: magDb, bandDb: bandDb, hpDb: hpDb, eqDb: eqDb, compOut: compOut, gateOut: gateOut, ratioFor: ratioFor }
  return api
})()
if (typeof module !== 'undefined') module.exports = DspCurve
