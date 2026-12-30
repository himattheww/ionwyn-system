export function safeTarget(next, origin) {
  if (!next?.startsWith('/') || !URL.canParse(next, origin)) return '/'
  const url = new URL(next, origin)
  return url.origin === origin ? url.href : '/'
}

export async function sessionState() {
  try {
    const response = await fetch('/hub/api/session', { credentials: 'same-origin' })
    if (response.status === 404) return 'local'
    return response.ok ? 'signed-in' : 'signed-out'
  } catch {
    return 'local'
  }
}

export async function signIn(email, password) {
  const response = await fetch('/hub/api/session', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  })
  const body = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(body.error ?? 'Tidak bisa masuk. Coba lagi.')
  localStorage.setItem(body.storageKey, JSON.stringify(body.session))
}

const accountData = ['cache:', 'beranda:', 'timesheet.bulan:']

export function forgetAccountData(storage) {
  for (const key of Object.keys(storage)) if (accountData.some(prefix => key.startsWith(prefix))) storage.removeItem(key)
}

export async function signOut() {
  const response = await fetch('/hub/api/session', { method: 'DELETE' })
  const body = await response.json().catch(() => ({}))
  if (body.storageKey) localStorage.removeItem(body.storageKey)
  forgetAccountData(localStorage)
}
