// The product page, served the way a CDN will serve it: a folder of static
// files, nothing generated. The board daemon deliberately does not serve this
// — its catch-all route belongs to the app.
//
//   bun run site        → http://127.0.0.1:4748

const ROOT = import.meta.dir
const PORT = Number(process.env.CLAUDO_SITE_PORT ?? 4748)

const server = Bun.serve({
  port: PORT,
  hostname: '127.0.0.1',
  async fetch(request) {
    const { pathname } = new URL(request.url)
    // Never let a path climb out of the folder being served.
    const wanted = pathname === '/' ? '/index.html' : pathname
    const path = `${ROOT}/${wanted.replace(/^\/+/, '')}`
    if (!path.startsWith(`${ROOT}/`) || wanted.includes('..')) return new Response('not found', { status: 404 })

    const file = Bun.file(path)
    if (await file.exists()) return new Response(file)
    return new Response('not found', { status: 404 })
  },
})

console.log(`claudo site → http://127.0.0.1:${server.port}`)
