import { readFileSync } from 'node:fs'

/** A text file without its byte-order mark: Windows PowerShell 5 adds one when it saves UTF-8, and JSON.parse refuses it. */
export const readText = (path: string) => readFileSync(path, 'utf8').replace(/^\uFEFF/, '')
