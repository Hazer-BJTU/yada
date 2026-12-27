// Embedded in the desktop client. Keep Windows shutdown on the Hub's own
// graceful stop path using a private stdin pipe, without a console or a PID kill.
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'

const [entry, mode, ...args] = process.argv.splice(1)
let keep = mode === 'keep'
let stop
let requested = false
const commands = createInterface({ input: process.stdin })
async function shutdown() {
  requested = true
  if (stop) {
    const finish = stop
    stop = undefined
    commands.close()
    try {
      await finish('YADA')
      process.exit(0)
    } catch {
      process.exit(1)
    }
  }
}
commands.on('line', (command) => {
  if (command === 'stop') void shutdown()
  else keep = command === 'keep'
})
commands.on('close', () => {
  if (!keep) void shutdown()
})
try {
  // Removing the script path from argv prevents the CLI auto-running on import.
  const { main } = await import(pathToFileURL(entry))
  if (typeof main !== 'function') throw Error('unsupported')
  const service = await main(args)
  if (typeof service?.stop !== 'function') throw Error('unsupported')
  stop = service.stop
  if (requested) await shutdown()
  else process.stdout.write('ready\n')
} catch (error) {
  // Never forward provider credentials, arguments, or raw configuration errors.
  const reason = /EADDRINUSE/.test(error.message)
    ? 'busy'
    : error.name === 'ConfigError'
      ? 'config'
      : error.message === 'unsupported'
        ? 'unsupported'
        : 'failed'
  process.stdout.write(reason + '\n', () => process.exit(1))
}
