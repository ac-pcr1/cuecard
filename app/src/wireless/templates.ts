/**
 * TEMPLATES for wireless makes we know the connection details of but not yet the commands. Each is a Protocol
 * (see template.ts) with its command slots EMPTY: the receiver connects, sends nothing and refuses to mute, so a
 * template can never do harm. To finish one: fill in `hello` (what to send/subscribe), `parse` (read replies into
 * battery, RF, mute, name) and `mute`, then drop "template" from its label in wireless.ts. Each slot says what to look up.
 *
 * Connection details are from vendor documentation summaries and are NOT verified against a unit.
 */
import type { Protocol } from './template.js'

/** Sennheiser Sound Control Protocol v1: SL rack / MCR, EW-DX EM 2 / EM 4 (Dante), TCC2. UDP port 45 (TCP optional). No login. */
export const SENNHEISER_SSC1: Protocol = {
  transport: 'udp',
  pollMs: 10_000,
  // TODO(spec "3rd Party API for Sennheiser Products" > Sound Control Protocol): the subscribe message for rx battery,
  // RF and mute (JSON, OSC-style addresses). Subscriptions expire, so this is resent every pollMs.
  hello: () => [],
  parse: () => [], // TODO(spec): reply layout -> { ch, battBars, rfDbm, muted, name }
  mute: () => null, // TODO(spec): the set-mute message for a channel
  eol: '\r\n',
}

/** Sennheiser Evolution Wireless G4 (EM 300/500 G4, SR IEM G4 firmware 1.7.0+): text over UDP port 53212. */
export const SENNHEISER_G4: Protocol = {
  transport: 'udp',
  pollMs: 10_000,
  hello: () => [], // TODO(spec "Evolution Wireless G4 media control protocol"): the "Push" subscribe command
  parse: () => [], // TODO(spec): reply lines (RF level, battery, mute state)
  mute: () => null, // TODO(spec): the mute command, if the receiver has one
}

/** Audio-Technica IP Control: ESW and System 20 PRO on TCP 17200, 3000 series on TCP 17300 (set the port on the receiver).
 * Status alerts also come by UDP 17000; we poll over TCP instead for now (works from Docker). */
export const AUDIO_TECHNICA_IP: Protocol = {
  transport: 'tcp',
  pollMs: 15_000,
  hello: () => [], // TODO(spec "IP Control Protocol Specifications" for the model): read name, battery, RF, mute per channel
  poll: () => [], // TODO(spec): the same reads, repeated
  parse: () => [], // TODO(spec): response strings -> { ch, battBars, rfDbm, muted, name }
  mute: () => null, // TODO(spec): the mute set command
}
