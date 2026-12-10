// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServer, type AddressInfo, type Server } from 'node:http'
import { createRequire } from 'node:module'
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const nodeRequire = createRequire(import.meta.url)
const singleInstance = nodeRequire('../../scripts/single-instance.cjs') as {
  _frontnxPrepare: (options: { port: number, host: string }) => Promise<void>
}

// This repo's vitest config runs every spec twice (nuxt and happy-dom), in
// parallel, so ports must not be hard-coded: each test claims its own.
const usedPorts = new Set<number>()
const recordPath = (port: number) => join(tmpdir(), `frontnx-${port}.json`)
const readRecord = (port: number) => JSON.parse(readFileSync(recordPath(port), 'utf8'))

function listen(server: Server, port: number): Promise<void> {
  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, '127.0.0.1', () => resolve())
  })
}

function close(server: Server): Promise<void> {
  return new Promise((resolve) => server.close(() => resolve()))
}

async function freePort(): Promise<number> {
  const probe = createServer()
  await listen(probe, 0)
  const { port } = probe.address() as AddressInfo
  await close(probe)
  usedPorts.add(port)
  return port
}

// A live process that is not FrontNX: it must survive a launch on its port.
function spawnBystander(): ChildProcess {
  return spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' })
}

describe('single-instance handover', () => {
  let exitSpy: ReturnType<typeof vi.spyOn>
  let bystander: ChildProcess | undefined

  beforeEach(() => {
    delete process.env.FRONTNX_INSTANCE_TOKEN
    // _frontnxRefuse ends the process; turn that into a rejection we can assert.
    exitSpy = vi.spyOn(process, 'exit').mockImplementation(((code?: number) => {
      throw new Error(`process.exit(${code})`)
    }) as never)
    vi.spyOn(process.stdout, 'write').mockImplementation(() => true)
    vi.spyOn(process.stderr, 'write').mockImplementation(() => true)
  })

  afterEach(async () => {
    bystander?.kill('SIGKILL')
    bystander = undefined
    vi.restoreAllMocks()
    for (const port of usedPorts) rmSync(recordPath(port), { force: true })
    usedPorts.clear()
  })

  it('claims a free port and records its owner', async () => {
    const port = await freePort()

    await singleInstance._frontnxPrepare({ port, host: '127.0.0.1' })

    const record = readRecord(port)
    expect(record.app).toBe('frontnx')
    expect(record.pid).toBe(process.pid)
    expect(record.port).toBe(port)
    expect(record.token).toBe(process.env.FRONTNX_INSTANCE_TOKEN)
    expect(record.token).toMatch(/^[0-9a-f]{32}$/)
  })

  it('refuses a port held by a process it cannot identify, and leaves it running', async () => {
    const port = await freePort()
    const stranger = createServer((_request, response) => response.end('not frontnx'))
    await listen(stranger, port)

    try {
      await expect(singleInstance._frontnxPrepare({ port, host: '127.0.0.1' }))
        .rejects.toThrow('process.exit(1)')

      expect(exitSpy).toHaveBeenCalledWith(1)
      expect(existsSync(recordPath(port))).toBe(false)
      expect(stranger.listening).toBe(true)
    } finally {
      await close(stranger)
    }
  })

  it('replaces a record left behind by a process that no longer exists', async () => {
    const port = await freePort()
    writeFileSync(recordPath(port), JSON.stringify({
      app: 'frontnx', pid: 999_999, port, token: 'stale', startedAt: 0,
    }))

    await singleInstance._frontnxPrepare({ port, host: '127.0.0.1' })

    const record = readRecord(port)
    expect(record.pid).toBe(process.pid)
    expect(record.token).not.toBe('stale')
  })

  it('does not signal a live process that fails the handshake', async () => {
    const port = await freePort()
    bystander = spawnBystander()
    // A record pointing at an unrelated process, on a port answering without
    // the app's identity: the launch must refuse rather than escalate.
    writeFileSync(recordPath(port), JSON.stringify({
      app: 'frontnx', pid: bystander.pid, port, token: 'not-the-token', startedAt: Date.now(),
    }))

    const impostor = createServer((_request, response) => {
      response.statusCode = 404
      response.end('404 page not found')
    })
    await listen(impostor, port)

    try {
      await expect(singleInstance._frontnxPrepare({ port, host: '127.0.0.1' }))
        .rejects.toThrow('process.exit(1)')

      expect(exitSpy).toHaveBeenCalledWith(1)
      expect(bystander.exitCode).toBeNull()
      expect(bystander.killed).toBe(false)
      // Signals are sent only after a handshake proves identity, so nothing
      // reached the bystander.
      expect(() => process.kill(bystander!.pid!, 0)).not.toThrow()
    } finally {
      await close(impostor)
    }
  })
})
