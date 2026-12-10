// Asked to stand down by a newer launch of the same binary. See health.get.ts
// for how the token is issued. The short delay lets this response reach the
// caller before the process disappears.
export default defineEventHandler((event) => {
  const token = process.env.FRONTNX_INSTANCE_TOKEN
  if (!token) throw createError({ statusCode: 404, statusMessage: 'Not Found' })

  if (getRequestHeader(event, 'authorization') !== `Bearer ${token}`) {
    throw createError({ statusCode: 403, statusMessage: 'Forbidden' })
  }

  setTimeout(() => process.exit(0), 200)
  return { ok: true }
})
