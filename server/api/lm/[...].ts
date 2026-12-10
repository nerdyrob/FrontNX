import { Readable } from 'node:stream'
import { readRawBodyCapped } from '~/server/utils/read-body'

// Endpoints the browser may reach through this proxy. Each one is appended
// verbatim to NUXT_PUBLIC_LLM_SERVER_BASE_URL, so the base URL alone decides
// which API dialect is spoken:
//   LM Studio  http://host:1234/api/v0/
//   llama-swap http://host:8080/v1/
//   Ollama     http://host:11434/v1/
const ALLOWED_LM_PATHS = new Set([
  'models',
  'chat/completions',
])

export default defineEventHandler(async (event) => {
  const config = useRuntimeConfig()
  const configuredBase = String(config.public.llmServerBaseURL ?? '').trim()

  if (!configuredBase) {
    throw createError({
      statusCode: 500,
      statusMessage: 'LLM server not configured',
      message:
        'Set NUXT_PUBLIC_LLM_SERVER_BASE_URL to the complete API root, '
        + 'e.g. http://localhost:1234/api/v0/ or http://localhost:8080/v1/',
    })
  }

  // Collapse any number of trailing slashes into exactly one so that
  // `${base}${path}` never doubles up or drops a separator. A base URL
  // supplied without the trailing slash therefore still works.
  const base = `${configuredBase.replace(/\/+$/, '')}/`

  const requestUrl = getRequestURL(event)
  const path = requestUrl.pathname
    .replace(/^\/api\/lm\/?/, '')
    .replace(/^\/+|\/+$/g, '')

  // Restrict proxied paths to known-safe endpoints
  if (!ALLOWED_LM_PATHS.has(path)) {
    throw createError({ statusCode: 403, message: `Proxying ${path || '/'} is not allowed` })
  }

  // The base URL is the API root, so the endpoint is appended as-is and no
  // dialect-specific prefixing happens here.
  const target = `${base}${path}${requestUrl.search}`

  const method = event.method

  let body: Record<string, unknown> | undefined
  let bodyRaw: Buffer | undefined
  if (method !== 'GET' && method !== 'HEAD') {
    // Limit proxied request body size while reading (configurable via
    // NUXT_PUBLIC_MAX_PROXY_BODY_BYTES, default 10 MB).
    const maxBody = Number(config.public.maxProxyBodyBytes) || 10 * 1024 * 1024
    const raw = await readRawBodyCapped(event, maxBody)
    if (raw) {
      bodyRaw = raw
      try {
        body = JSON.parse(raw.toString('utf-8')) as Record<string, unknown>
      } catch {
        // Not JSON; forward the raw bytes unchanged.
      }
    }
  }

  checkRateLimit(event)

  try {
    const res = await fetch(target, {
      method,
      headers: { 'Content-Type': 'application/json' },
      // Forward the original raw bytes instead of re-stringifying the parsed
      // body (one less full-size copy per proxied request).
      body: body && bodyRaw ? (bodyRaw as BodyInit) : undefined,
      signal: event.signal || undefined,
    })

    if (!res.ok) {
      const errText = await res.text().catch(() => '')
      throw createError({
        statusCode: res.status,
        statusMessage: res.statusText,
        message: errText || res.statusText,
      })
    }

    // Streaming response for chat completions
    if (body?.stream && res.body) {
      setResponseHeader(event, 'Content-Type', 'text/event-stream')
      setResponseHeader(event, 'Cache-Control', 'no-cache')
      setResponseHeader(event, 'Connection', 'keep-alive')

      const nodeStream = Readable.from(res.body as ReadableStream)
      return sendStream(event, nodeStream)
    }

    const data = await res.json()
    return data
  } catch (err: unknown) {
    const cause = err instanceof Error ? (err.cause as Record<string, unknown> | undefined) : undefined
    if (cause?.code === 'ECONNREFUSED') {
      const name = config.public.llmServerName as string
      throw createError({
        statusCode: 503,
        statusMessage: `${name} not reachable`,
        message: `Cannot connect to ${base}. Make sure ${name} is running.`,
      })
    }
    throw err
  }
})
