import express from 'express'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const outside = vi.fn<(url: string, init?: RequestInit) => Response>()
const realFetch = globalThis.fetch
let base = ''
let close = () => {}

beforeAll(async () => {
  Object.assign(process.env, {
    SUPABASE_AUTH_URL: 'https://contoh.supabase.co',
    SUPABASE_AUTH_KEY: 'kunci-uji',
    OWNER_USER_ID: 'pemilik',
    INTERNAL_SECRET: 'rahasia-uji',
    ALERT_TELEGRAM_TOKEN: 'token-uji',
    ALERT_TELEGRAM_CHAT_ID: '1'
  })
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (String(url).startsWith('http://127.0.0.1') ? realFetch(url, init) : outside(String(url), init)))
  const { authRoutes, requireOwner } = await import('../../vercel/auth.ts')
  const app = express().use(authRoutes()).use(requireOwner).get('/data', (_req, res) => res.json({ ok: true }))
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  close = () => server.close()
})

beforeEach(() => {
  outside.mockReset()
  outside.mockImplementation(() => new Response('{}', { status: 401 }))
})

afterAll(() => {
  close()
  vi.unstubAllGlobals()
})

describe('login', () => {
  it('treats a broken cookie as signed out', async () => {
    for (const cookie of ['x=%E0%A4%A', 'ionwyn_access=%', 'ionwyn_refresh=%zz']) {
      expect((await fetch(`${base}/data`, { headers: { cookie } })).status, cookie).toBe(401)
    }
  })

  it('refuses a session that belongs to someone else', async () => {
    outside.mockImplementation(() => Response.json({ id: 'orang-lain' }))
    expect((await fetch(`${base}/data`, { headers: { cookie: 'ionwyn_access=milik-orang-lain' } })).status).toBe(401)
  })

  it('revokes only this session on sign out', async () => {
    outside.mockImplementation(url => (url.includes('/logout') ? new Response(null, { status: 204 }) : Response.json({ id: 'pemilik' })))
    const headers = { cookie: 'ionwyn_access=milikku; ionwyn_refresh=lama' }
    expect((await fetch(`${base}/data`, { headers })).status).toBe(200)
    expect((await fetch(`${base}/hub/api/session`, { method: 'DELETE', headers })).status).toBe(200)
    expect(outside).toHaveBeenLastCalledWith(
      'https://contoh.supabase.co/auth/v1/logout?scope=local',
      expect.objectContaining({ headers: expect.objectContaining({ authorization: 'Bearer milikku' }) })
    )
    outside.mockImplementation(() => new Response('{}', { status: 401 }))
    expect((await fetch(`${base}/data`, { headers })).status).toBe(401)
  })

  it('signs out without calling Supabase when nobody is signed in', async () => {
    expect((await fetch(`${base}/hub/api/session`, { method: 'DELETE' })).status).toBe(200)
    expect(outside).not.toHaveBeenCalled()
  })
})

describe('return address after login', () => {
  const origin = 'https://ionwyn.example'

  it('forgets account data on this device after sign out', async () => {
    const { forgetAccountData } = await import(String(new URL('../../../frontend/hub/lib/session.js', import.meta.url)))
    const kept: Record<string, unknown> = { 'cache:u:accounts': '1', 'beranda:terakhir': '1', 'timesheet.bulan:2026-12': '1', 'timesheet.settings': '1', wake: '1' }
    const storage = Object.defineProperty(kept, 'removeItem', { value: (key: string) => delete kept[key] })
    forgetAccountData(storage)
    expect(Object.keys(kept)).toEqual(['timesheet.settings', 'wake'])
  })

  it('stays on this site', async () => {
    const { safeTarget } = await import(String(new URL('../../../frontend/hub/lib/session.js', import.meta.url)))
    for (const next of [null, '', 'jadwal', 'https://jahat.example', '//jahat.example', '/\\jahat.example', '/\t/jahat.example', '/\n//jahat.example', 'javascript:alert(1)']) {
      expect(safeTarget(next, origin), String(next)).toBe('/')
    }
    expect(new URL(safeTarget('/.//jahat.example', origin), origin).origin).toBe(origin)
    expect(safeTarget('/authorize?client_id=a&state=b', origin)).toBe(`${origin}/authorize?client_id=a&state=b`)
    expect(safeTarget('/#/jadwal/', origin)).toBe(`${origin}/#/jadwal/`)
  })
})

describe('Telegram alerts', () => {
  it('stops after ten different alerts in an hour', async () => {
    const { alert } = await import('./alert.ts')
    outside.mockImplementation(() => new Response('{}'))
    for (let i = 0; i < 30; i++) await alert(`uji ${i}`, 'pesan')
    expect(outside).toHaveBeenCalledTimes(10)
    expect(String(outside.mock.lastCall?.[1]?.body)).toContain('ditahan')
  })
})
