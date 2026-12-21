// Make a control token for control.tokens in room.json. Prints the token once (give it to the tool as
// CUECARD_TOKEN) and the line to paste into room.json, which holds only the hash.
//   npm run token -- claude read,show.step
import { randomBytes, createHash } from 'node:crypto'
const [name = 'claude', scopes = 'read'] = process.argv.slice(2)
const token = randomBytes(32).toString('base64url')
const entry = { name, sha256: createHash('sha256').update(token).digest('hex'), scope: scopes.split(',').map((s) => s.trim()).filter(Boolean) }
console.log('Token (shown once; set it as CUECARD_TOKEN):\n  ' + token + '\n')
console.log('Add to control.tokens in room.json, then restart the app:\n  ' + JSON.stringify(entry))
