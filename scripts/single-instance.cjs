// Single-instance handling for the standalone binary.
//
// build-sea.mjs concatenates this file between dotenv-loader.cjs and the Nitro
// bundle, so everything here shares one module scope with both. Only function
// declarations are added (no top-level const/let), and every name is prefixed
// with `_frontnx`, so the bundle can never shadow or collide with them.
//
// The record file is the mutex: it is written before the server binds, so two
// launches at the same moment cannot both take the port. It also carries the
// token the health/quit endpoints require, which is what makes it safe to shut
// the other instance down: an HTTP handshake proves identity, and signals are
// only used after that proof. A process that does not answer as FrontNX is
// never killed.

function _frontnxRecordPath(port) {
  return require('path').join(require('os').tmpdir(), `frontnx-${port}.json`)
}

function _frontnxReadRecord(port) {
  try {
    const record = JSON.parse(require('fs').readFileSync(_frontnxRecordPath(port), 'utf8'))
    return record && record.app === 'frontnx' ? record : null
  } catch {
    return null
  }
}

function _frontnxWriteRecord(port, token) {
  const record = { app: 'frontnx', pid: process.pid, port, token, startedAt: Date.now() }
  try {
    require('fs').writeFileSync(_frontnxRecordPath(port), JSON.stringify(record), { mode: 0o600 })
  } catch {
    // A read-only temp dir only costs us the duplicate-launch guard.
  }
  return record
}

// Only removes the record when this process still owns it, so an instance that
// is shutting down can never delete the record its replacement just wrote.
function _frontnxRemoveRecord(port, token) {
  const record = _frontnxReadRecord(port)
  if (record && record.token !== token) return
  try {
    require('fs').unlinkSync(_frontnxRecordPath(port))
  } catch {
    // Missing or already removed: nothing to do.
  }
}

function _frontnxAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means it exists but belongs to another user.
    return Boolean(error && error.code === 'EPERM')
  }
}

function _frontnxTargetHost(host) {
  if (!host || host === '0.0.0.0' || host === '::' || host === '[::]') return '127.0.0.1'
  return host
}

function _frontnxPortBusy(port, host, timeoutMs = 800) {
  const net = require('net')
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: _frontnxTargetHost(host) })
    let settled = false
    const done = (busy) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(busy)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => done(true))
    socket.once('timeout', () => done(true))
    socket.once('error', (error) => {
      // Nothing listening is the only answer that means "free"; anything else
      // (permission denied, unroutable address) is treated as occupied so we
      // fail closed instead of starting a second server.
      done(!error || (error.code !== 'ECONNREFUSED' && error.code !== 'EHOSTUNREACH'))
    })
  })
}

function _frontnxRequest(port, method, pathname, token, timeoutMs = 2000) {
  const http = require('http')
  return new Promise((resolve) => {
    const request = http.request(
      {
        host: '127.0.0.1',
        port,
        method,
        path: pathname,
        timeout: timeoutMs,
        headers: { authorization: `Bearer ${token}`, connection: 'close' },
      },
      (response) => {
        let body = ''
        response.setEncoding('utf8')
        response.on('data', (chunk) => { body += chunk })
        response.on('end', () => {
          let json = null
          try { json = JSON.parse(body) } catch {
            // Non-JSON body means the peer is not this app.
          }
          resolve({ status: response.statusCode, json })
        })
      },
    )
    request.on('timeout', () => { request.destroy(); resolve({ status: 0 }) })
    request.on('error', () => resolve({ status: 0 }))
    request.end()
  })
}

async function _frontnxWaitUntil(check, timeoutMs, intervalMs = 150) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return true
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }
  return false
}

function _frontnxOffer(pid, signal) {
  try {
    process.kill(pid, signal)
    return true
  } catch {
    return false
  }
}

// Stops the instance described by `record`, gracefully first. Signals are only
// sent after /__frontnx/health proved the process is this app, so a recycled
// PID or an unrelated program on the same port is left alone.
async function _frontnxStop(record, port, host) {
  const health = await _frontnxRequest(port, 'GET', '/__frontnx/health', record.token)
  if (health.status !== 200 || !health.json || health.json.app !== 'frontnx') {
    return { ok: false, reason: 'unidentified' }
  }

  await _frontnxRequest(port, 'POST', '/__frontnx/quit', record.token)
  if (await _frontnxWaitUntil(async () => !(await _frontnxPortBusy(port, host)), 5000)) {
    return { ok: true, how: 'handshake' }
  }

  // The handshake proved identity, so escalating is safe.
  _frontnxOffer(record.pid, 'SIGTERM')
  if (await _frontnxWaitUntil(async () => !(await _frontnxPortBusy(port, host)), 3000)) {
    return { ok: true, how: 'SIGTERM' }
  }

  _frontnxOffer(record.pid, 'SIGKILL')
  if (await _frontnxWaitUntil(async () => !(await _frontnxPortBusy(port, host)), 3000)) {
    return { ok: true, how: 'SIGKILL' }
  }

  return { ok: false, reason: 'stuck' }
}

function _frontnxRefuse(port, record, reason) {
  const pid = record && record.pid
  const lines = ['', `[frontnx] Cannot start: port ${port} is already in use.`]

  if (reason === 'stuck') {
    lines.push(`[frontnx] The instance at pid ${pid} accepted the shutdown request but did not exit.`)
  } else if (pid) {
    lines.push(`[frontnx] The process holding port ${port} (pid ${pid}) is not answering as FrontNX.`)
  } else {
    lines.push(`[frontnx] Another program is listening on port ${port}.`)
  }

  lines.push('[frontnx] FrontNX does not stop processes it cannot identify. Free the port, then start again:')
  lines.push(pid ? `[frontnx]     ${process.platform === 'win32' ? 'taskkill /PID ' + pid + ' /F' : 'kill ' + pid}` : '[frontnx]     (stop the program using the port, or set PORT to another value)')
  lines.push('[frontnx] Set PORT in .env to run two instances side by side.')

  process.stderr.write(lines.join('\n') + '\n')
  process.exit(1)
}

// Runs before the server bundle, so the port is free by the time Nitro listens.
async function _frontnxPrepare({ port, host }) {
  const token = require('crypto').randomBytes(16).toString('hex')
  // Read by server/routes/__frontnx/* to authorise the handshake.
  process.env.FRONTNX_INSTANCE_TOKEN = token

  const record = _frontnxReadRecord(port)
  if (record) {
    if (record.pid !== process.pid && _frontnxAlive(record.pid)) {
      process.stdout.write(`[frontnx] Replacing the running instance on port ${port} (pid ${record.pid})...\n`)
      const result = await _frontnxStop(record, port, host)
      if (!result.ok) _frontnxRefuse(port, record, result.reason)
      process.stdout.write('[frontnx] Previous instance stopped.\n')
    }
    _frontnxRemoveRecord(port, record.token)
  }

  if (await _frontnxPortBusy(port, host)) _frontnxRefuse(port, null, 'busy')

  _frontnxWriteRecord(port, token)

  const cleanup = () => _frontnxRemoveRecord(port, token)
  process.on('exit', cleanup)
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    try {
      process.on(signal, () => { cleanup(); process.exit(0) })
    } catch {
      // Windows lacks SIGHUP; registering the signals it has is enough.
    }
  }
}

// Opens the browser once the server is actually accepting connections, instead
// of on a fixed timer that also fired when the port was never bound.
async function _frontnxOpenWhenReady(host, port, timeoutMs = 30000) {
  if (!(await _frontnxWaitUntil(() => _frontnxPortBusy(port, host), timeoutMs))) return

  const url = `http://${_frontnxTargetHost(host)}:${port}`
  const { execSync } = require('child_process')
  try {
    const command = process.platform === 'win32'
      ? `start "" "${url}"`
      : `xdg-open "${url}" 2>/dev/null || open "${url}" 2>/dev/null || sensible-browser "${url}" 2>/dev/null || true`
    execSync(command, { stdio: 'ignore', timeout: 5000, shell: true })
  } catch {
    // Headless or no browser: the URL was already printed by the server.
  }
}

module.exports = { _frontnxPrepare, _frontnxOpenWhenReady }
