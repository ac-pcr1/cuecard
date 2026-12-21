// The six camera presets the demo shows use. Positions are pan/tilt in degrees and zoom in sim units
// (0 = widest, 16384 = tightest), and they match how the fake OBS draws the room (sim/demo-pictures.mjs):
// a station holiday lunch with a speaker at the logo wall, round tables of staff, and a gift-wrap contest.
export const PRESETS = [
  { number: 1, name: 'Wide room',      pan: 0,   tilt: 0,   zoom: 0 },
  { number: 2, name: 'Host',           pan: 27,  tilt: 8,   zoom: 5000 },
  { number: 3, name: 'Speaker',        pan: -37, tilt: 9,   zoom: 6500 },
  { number: 4, name: 'Speaker close',  pan: -37, tilt: 11,  zoom: 11500 },
  { number: 5, name: 'Audience',       pan: 8,   tilt: -14, zoom: 2500 },
  { number: 6, name: 'Contest table',  pan: 95,  tilt: -4,  zoom: 5500 },
]
