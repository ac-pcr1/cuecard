/**
 * Camera role. Anything that can pan, tilt, zoom and recall presets implements CameraDriver;
 * the rest of the app (cues, preflight, API, page) only knows this interface.
 */
import type { EventEmitter } from 'node:events'

export type Result = { ok: boolean; reason?: string }
export type CameraStatus = 'connected' | 'connecting' | 'down'

export interface CameraDriver extends EventEmitter<{ status: [CameraStatus] }> {
  readonly status: CameraStatus
  connect(): void
  close(): void
  /** Direction -1 / 0 / 1 on each axis, speed in the driver's own units (clamped by the driver). */
  move(pan: -1 | 0 | 1, tilt: -1 | 0 | 1, speed: number): Result
  zoom(dir: -1 | 0 | 1, speed: number): Result
  focus(dir: -1 | 0 | 1): Result
  autoFocus(on: boolean): Result
  home(): Result
  /** Preset numbers are 1-based. */
  recallPreset(n: number): Result
  savePreset(n: number): Result
}
