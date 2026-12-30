const sent = new Map<string, number>()
const hourly = 10

export async function alert(key: string, text: string, quietMin = 30) {
  const token = process.env.ALERT_TELEGRAM_TOKEN
  const chatId = process.env.ALERT_TELEGRAM_CHAT_ID
  if (!token || !chatId) return
  const now = Date.now()
  if (now - (sent.get(key) ?? 0) < quietMin * 60_000) return
  for (const [name, time] of sent) if (now - time > 24 * 3_600_000) sent.delete(name)
  const recent = [...sent.values()].filter(time => now - time < 3_600_000).length
  if (recent >= hourly) return
  sent.set(key, now)
  const notice = recent === hourly - 1 ? '\nPeringatan lain ditahan dulu supaya tidak membanjiri chat.' : ''
  try {
    const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text: `Ionwyn System\n${text}${notice}` }),
      signal: AbortSignal.timeout(10_000)
    })
    if (!res.ok) console.error(`Notifikasi Telegram gagal: HTTP ${res.status}`)
  } catch (error) {
    console.error('Notifikasi Telegram gagal:', (error as Error).message)
  }
}
