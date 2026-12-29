import fs from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import net from 'node:net'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const distDir = path.join(__dirname, 'dist')
const port = Number(process.env.PORT || 4173)
const backendOrigin = (process.env.BACKEND_ORIGIN || '').replace(/\/+$/, '')

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
}

function isProxyPath(urlPath) {
  return urlPath.startsWith('/api') || urlPath.startsWith('/socket.io')
}

function proxyHttp(req, res) {
  const targetUrl = new URL(req.url || '/', backendOrigin)
  const client = targetUrl.protocol === 'https:' ? https : http
  const headers = { ...req.headers, host: targetUrl.host }

  const proxyReq = client.request(
    targetUrl,
    { method: req.method, headers },
    (proxyRes) => {
      res.writeHead(proxyRes.statusCode || 502, proxyRes.headers)
      proxyRes.pipe(res)
    },
  )

  proxyReq.on('error', () => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' })
    }
    res.end(JSON.stringify({ message: 'Unable to reach backend service.' }))
  })

  req.pipe(proxyReq)
}

const server = http.createServer((req, res) => {
  let rawPath
  try {
    rawPath = decodeURIComponent((req.url || '/').split('?')[0])
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify({ message: 'Malformed request path.' }))
    return
  }
  if (backendOrigin && isProxyPath(rawPath)) {
    proxyHttp(req, res)
    return
  }

  const safePath = path.normalize(rawPath).replace(/^(\.\.[/\\])+/, '')
  let filePath = path.join(distDir, safePath === '/' ? 'index.html' : safePath)

  if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
    filePath = path.join(distDir, 'index.html')
  }

  const ext = path.extname(filePath).toLowerCase()
  res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' })
  fs.createReadStream(filePath).pipe(res)
})

server.on('upgrade', (req, socket, head) => {
  if (!backendOrigin || !isProxyPath(req.url || '')) {
    socket.destroy()
    return
  }
  const targetUrl = new URL(req.url || '/', backendOrigin)
  const portNum = Number(targetUrl.port || (targetUrl.protocol === 'https:' ? 443 : 80))
  const upstream = targetUrl.protocol === 'https:'
    ? https.request(targetUrl, {
        method: req.method,
        headers: { ...req.headers, host: targetUrl.host },
      })
    : net.connect(portNum, targetUrl.hostname)

  if (targetUrl.protocol === 'https:') {
    const writeUpgradeResponse = (proxyRes) => {
      if (socket.destroyed) return
      const statusLine = `HTTP/1.1 ${proxyRes.statusCode || 502} ${proxyRes.statusMessage || 'Bad Gateway'}\r\n`
      const headerLines = Object.entries(proxyRes.headers)
        .filter(([, v]) => v !== undefined)
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\r\n')
      socket.write(`${statusLine}${headerLines}\r\n\r\n`)
    }
    upstream.on('upgrade', (proxyRes, proxySocket, proxyHead) => {
      writeUpgradeResponse(proxyRes)
      if (proxyHead.length && !socket.destroyed) socket.write(proxyHead)
      proxySocket.pipe(socket)
      socket.pipe(proxySocket)
      proxySocket.on('error', () => socket.destroy())
      socket.on('error', () => proxySocket.destroy())
    })
    upstream.on('response', (proxyRes) => {
      writeUpgradeResponse(proxyRes)
      proxyRes.pipe(socket)
      proxyRes.on('error', () => socket.destroy())
    })
    upstream.on('error', () => socket.destroy())
    socket.on('error', () => upstream.destroy())
    upstream.end()
  } else {
    upstream.on('connect', () => {
      const headerLines = Object.entries({ ...req.headers, host: targetUrl.host })
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(', ') : v}`)
        .join('\r\n')
      upstream.write(`${req.method} ${req.url} HTTP/1.1\r\n${headerLines}\r\n\r\n`)
      if (head.length) upstream.write(head)
      upstream.pipe(socket)
      socket.pipe(upstream)
    })
    upstream.on('error', () => socket.destroy())
  }
})

server.listen(port, '0.0.0.0', () => {
  console.log(`Frontend server listening on 0.0.0.0:${port}`)
})
