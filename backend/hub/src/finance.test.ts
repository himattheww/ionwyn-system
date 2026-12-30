import express, { type ErrorRequestHandler } from 'express'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { financeRoutes } from './finance.ts'

let base = ''
let close = () => {}

beforeAll(async () => {
  const onError: ErrorRequestHandler = (error, _req, res, _next) => void res.status(error.status ?? 500).json({ error: error.message })
  const server = express().use(financeRoutes()).use(onError).listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/hub/api/finance`
  close = () => server.close()
})

afterAll(() => close())

it.each(['', '2026-00', '2026-13', '9999-99', 'abc'])('menolak bulan "%s"', async month => {
  expect((await fetch(`${base}?month=${month}`)).status).toBe(400)
})

it.each(['1', '-'.repeat(36), "1' or '1'='1"])('menolak id transaksi "%s"', async id => {
  const response = await fetch(`${base}/transactions/${encodeURIComponent(id)}`, { method: 'DELETE' })
  expect(response.status).toBe(400)
})
