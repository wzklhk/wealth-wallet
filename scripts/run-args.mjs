import { isValidSemver } from './version.mjs'

export const COMMANDS = [
  'default', 'prepare', 'build', 'package', 'release',
  'clean', 'start', 'dev', 'test', 'migrate', 'demo', 'help',
]

export const USAGE = [
  'Usage:',
  '  Windows: .\\run.ps1 <command> [options] [KEY=VALUE ...]',
  '  Linux:   bash run.sh <command> [options] [KEY=VALUE ...]',
  '',
  'Commands:',
  '  dev       Start development server (Vite HMR + API)',
  '  prepare   Install and verify build/runtime dependencies',
  '  build     Build current target (--clean)',
  '  start     Start existing built output without rebuilding',
  '  test      Run automated tests',
  '  package   Package current target (--variant runtime|self-contained|all, --clean)',
  '  release   Build, test, package, and verify release deliverables',
  '            (--target node|python|standalone|android|all, --skip-android, --clean)',
  '  clean     Safely clean managed artifacts',
  '            (--build, --release, --all, --version <semver>, --dry-run)',
  '  migrate   Run database migrations (APP_MODE=server)',
  '  demo      Populate explicit demo data into an empty migrated database',
  '  help      Show this help message',
  '',
  'Configuration precedence: CLI KEY=VALUE > process env > .env > defaults.',
  'Temporary CLI KEY=VALUE overrides apply to this run only and never modify .env.',
].join('\n')

export function parseRunArgs(argv) {
  const positional = []
  const overrides = Object.create(null)
  for (const arg of argv) {
    const separator = arg.indexOf('=')
    // Leave command options such as demo --language=en or --variant=runtime intact.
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

function takeValue(args, index, flag) {
  const current = args[index]
  if (current.startsWith(flag + '=')) {
    const val = current.slice(flag.length + 1)
    if (!val) throw Error(`Missing value for ${flag}`)
    return [val, index]
  }
  const next = args[index + 1]
  if (next === undefined || next.startsWith('-')) {
    throw Error(`Missing value for ${flag}`)
  }
  return [next, index + 1]
}

export function parseCommandOptions(command, args = []) {
  if (['help', '-h', '--help'].includes(command)) return { help: true }
  if (!COMMANDS.includes(command)) {
    throw Error(`Unknown command: ${command}\n\n${USAGE}`)
  }
  if (command !== 'demo' && args.some(a => a === '-h' || a === '--help')) {
    return { help: true }
  }

  if (command === 'demo') {
    return { help: false, demoArgs: args }
  }

  if (['default', 'prepare', 'start', 'dev', 'test', 'migrate'].includes(command)) {
    if (args.length > 0) {
      throw Error(`Unexpected option for ${command}: ${args[0]}\n\n${USAGE}`)
    }
    return { help: false }
  }

  if (command === 'build') {
    let clean = false
    for (const arg of args) {
      if (arg === '--clean') clean = true
      else throw Error(`Invalid option for build: ${arg}`)
    }
    return { help: false, clean }
  }

  if (command === 'package') {
    let clean = false
    let variant = 'all'
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]
      if (arg === '--clean') {
        clean = true
      } else if (arg === '--variant' || arg.startsWith('--variant=')) {
        const [val, nextIdx] = takeValue(args, i, '--variant')
        i = nextIdx
        if (!['runtime', 'self-contained', 'all'].includes(val)) {
          throw Error('--variant must be runtime | self-contained | all')
        }
        variant = val
      } else {
        throw Error(`Invalid option for package: ${arg}`)
      }
    }
    return { help: false, clean, variant }
  }

  if (command === 'release') {
    let clean = false
    let skipAndroid = false
    let target = 'all'
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]
      if (arg === '--clean') {
        clean = true
      } else if (arg === '--skip-android') {
        skipAndroid = true
      } else if (arg === '--target' || arg.startsWith('--target=')) {
        const [val, nextIdx] = takeValue(args, i, '--target')
        i = nextIdx
        if (!['node', 'python', 'standalone', 'android', 'all'].includes(val)) {
          throw Error('--target must be node | python | standalone | android | all')
        }
        target = val
      } else {
        throw Error(`Invalid option for release: ${arg}`)
      }
    }
    if (target === 'android' && skipAndroid) {
      throw Error('Cannot combine --target android with --skip-android')
    }
    return { help: false, clean, skipAndroid, target }
  }

  if (command === 'clean') {
    let buildFlag = false
    let releaseFlag = false
    let allFlag = false
    let dryRun = false
    let version = null
    for (let i = 0; i < args.length; i++) {
      const arg = args[i]
      if (arg === '--build') buildFlag = true
      else if (arg === '--release') releaseFlag = true
      else if (arg === '--all') allFlag = true
      else if (arg === '--dry-run') dryRun = true
      else if (arg === '--version' || arg.startsWith('--version=')) {
        const [val, nextIdx] = takeValue(args, i, '--version')
        i = nextIdx
        if (!isValidSemver(val)) {
          throw Error(`Invalid Semantic Version for --version: ${val}`)
        }
        version = val.trim()
      } else {
        throw Error(`Invalid option for clean: ${arg}`)
      }
    }
    if (version !== null) {
      if (!releaseFlag || buildFlag || allFlag) {
        throw Error('--version requires --release and cannot be combined with --build or --all')
      }
    }
    let mode = 'target'
    if (allFlag || (buildFlag && releaseFlag)) mode = 'all'
    else if (buildFlag) mode = 'build'
    else if (releaseFlag) mode = 'release'
    return { help: false, mode, version, dryRun }
  }

  throw Error(USAGE)
}
