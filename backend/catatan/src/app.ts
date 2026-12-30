import express, { type ErrorRequestHandler } from 'express'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { ZodError } from 'zod'
import type { Query } from './db.js'
import { apiRouter } from './routes.js'

export function createApp(query: Query, webDist?: string) {
  const app = express()
  app.use(express.json({ limit: '100kb' }))
  app.use('/api', apiRouter(query))
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Endpoint tidak ditemukan.' })
  })

  if (webDist && existsSync(webDist)) {
    app.use(express.static(webDist))
    app.get('/{*path}', (_req, res) => res.sendFile(join(webDist, 'index.html')))
  }

  const handleError: ErrorRequestHandler = (err, _req, res, _next) => {
    if (err instanceof ZodError) return res.status(400).json({ error: err.issues[0].message })
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Body harus JSON yang valid.' })
    if (err.type === 'entity.too.large') return res.status(413).json({ error: 'Catatan terlalu besar.' })
    console.error(err)
    res.status(500).json({ error: 'Terjadi kesalahan di server.' })
  }
  app.use(handleError)
  return app
}
