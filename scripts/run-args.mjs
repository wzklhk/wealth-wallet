export function parseRunArgs(argv) {
  const positional = []
  const overrides = Object.create(null)
  for (const arg of argv) {
    const separator = arg.indexOf('=')
    // Leave command options such as demo --language=en intact.
    if (separator < 0 || arg.startsWith('-')) {
      positional.push(arg)
      continue
    }
    const key = arg.slice(0, separator)
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) throw Error('Expected KEY=VALUE with a valid environment variable name')
    overrides[key] = arg.slice(separator + 1)
  }
  const [command = 'default', ...args] = positional
  return { command, args, overrides }
}
