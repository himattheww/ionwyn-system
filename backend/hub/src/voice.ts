import express, { Router } from 'express'
import { freeGaps, isDate, type Item, type PlannerSettings } from '../../jadwal/core/src/index.ts'
import { db } from './db.ts'
import { scheduleStore } from './schedule.ts'

type FinanceBody = { type: 'expense' | 'income' | 'transfer'; amount: number; pos?: string; category?: string; account?: string; to?: string; unplanned?: boolean; note: string }
type TimesheetBody = { action: 'entry'; date: string; type: 'masuk' | 'keluar' | 'kegiatan' | 'absen'; time?: number; text?: string; kind?: 'sakit' | 'izin' | 'cuti' }
type FoodBody = { date: string; name: string; kcal: number; protein_g: number }
type ScheduleBody = { title: string; date: string; startTime?: string; durationMin: number; kind: 'fixed' | 'flexible'; module: string }

export type VoiceAction =
  | { kind: 'finance'; summary: string; body: FinanceBody }
  | { kind: 'timesheet'; summary: string; body: TimesheetBody }
  | { kind: 'schedule'; summary: string; body: ScheduleBody }
  | { kind: 'food'; summary: string; body: FoodBody }
  | { kind: 'weight'; summary: string; date: string; body: { kg: number } }
  | { kind: 'agenda'; from: string; to: string; free: boolean }

export type KnownFood = { name: string; kcal: number; protein_g: number }
export type VoiceContext = { today: string; now: string; pos: string[]; accounts: string[]; foods: KnownFood[]; date?: string }

const aliases: Record<string, string[]> = {
  makan: ['makan', 'minum', 'kopi', 'jajan', 'sarapan', 'makan siang', 'makan malam', 'snack', 'gofood', 'grabfood', 'shopeefood', 'warteg', 'nasi', 'galon'],
  transportasi: ['transport', 'bensin', 'ojek', 'ojol', 'gojek', 'grab', 'goride', 'grabbike', 'parkir', 'tol', 'kereta', 'krl', 'mrt', 'lrt', 'busway', 'transjakarta', 'taksi', 'bus', 'angkot'],
  kos: ['kos', 'kost', 'kosan', 'sewa kamar'],
  'kebutuhan pribadi': ['sabun', 'sampo', 'shampo', 'odol', 'skincare', 'potong rambut', 'cukur', 'laundry', 'obat'],
  'ai subscription': ['claude', 'chatgpt', 'langganan ai', 'artificial intelligence', 'a i', 'subscription', 'subskripsi'],
  'cicilan garmin': ['garmin']
}

const days = ['minggu', 'senin', 'selasa', 'rabu', 'kamis', 'jumat', 'sabtu']
const months = ['januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober', 'november', 'desember']
const datePattern = new RegExp(`(?:(?:tanggal|tgl)\\s+)?\\b(\\d{1,2})\\s+(${months.join('|')})\\b|(?:tanggal|tgl)\\s+(\\d{1,2})\\b`)
const timePattern = /(?:jam|pukul)\s+(setengah\s+)?\d{1,2}([.:]\d{2})?(\s+(pagi|siang|sore|malam))?/g
const rupiah = (n: number) => 'Rp' + n.toLocaleString('id-ID')
const capital = (s: string) => s[0]!.toUpperCase() + s.slice(1)
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const has = (text: string, word: string) => new RegExp(`(^|[^a-z0-9])${escape(word)}($|[^a-z0-9])`).test(text)
const pad = (n: number) => String(n).padStart(2, '0')
const hhmm = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`

function shiftDate(date: string, offset: number) {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + offset)
  return d.toISOString().slice(0, 10)
}

const dayLabel = (date: string, today: string) => {
  if (date === today) return 'hari ini'
  if (date === shiftDate(today, 1)) return 'besok'
  if (date === shiftDate(today, -1)) return 'kemarin'
  const d = new Date(`${date}T00:00:00Z`)
  return `${days[d.getUTCDay()]} ${d.getUTCDate()} ${capital(months[d.getUTCMonth()]!)}`
}

const digitWords: Record<string, number> = { nol: 0, satu: 1, dua: 2, tiga: 3, empat: 4, lima: 5, enam: 6, tujuh: 7, delapan: 8, sembilan: 9 }
const startWords: Record<string, number> = { ...digitWords, sepuluh: 10, sebelas: 11, seratus: 100, seribu: 1_000, sejuta: 1_000_000 }
const scaleWords = new Set(['belas', 'puluh', 'ratus', 'ribu', 'juta'])

export function wordsToDigits(text: string) {
  const tokens = text.split(' ')
  const out: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    if (!(tokens[i]! in startWords)) {
      out.push(tokens[i]!)
      continue
    }
    let total = 0
    let small = 0
    let unit = 0
    for (; i < tokens.length && (tokens[i]! in startWords || scaleWords.has(tokens[i]!)); i++) {
      const word = tokens[i]!
      if (word in digitWords) {
        unit = digitWords[word]!
        small += unit
      } else if (word === 'belas') small += 10
      else if (word === 'puluh') small += unit * 9
      else if (word === 'ratus') small += unit * 99
      else if (word === 'ribu' || word === 'seribu') {
        total += (word === 'seribu' ? 1 : small || 1) * 1_000
        small = 0
      } else if (word === 'juta' || word === 'sejuta') {
        total += (word === 'sejuta' ? 1 : small || 1) * 1_000_000
        small = 0
      } else small += startWords[word]!
      if (!(word in digitWords)) unit = 0
    }
    i--
    out.push(String(total + small))
  }
  return out.join(' ')
}

export function normalize(raw: string) {
  return wordsToDigits(raw
    .toLowerCase()
    .replace(/^\s*(hey|hei|hai|halo)\s+\S+[\s,.!]+/, '')
    .replace(/'/g, '')
    .replace(/[!?;"]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:tolong|coba|mohon|oke|ok|okay|baik|ya|iya|nah|terus|lalu|dan|sekarang|kalau begitu|kalau gitu|kalo gitu)[\s,.]+)+/, ''))
    .replace(/(\d)\s+koma\s+(\d)/g, '$1,$2')
}

const wordAmounts: [RegExp, number][] = [
  [/\bsetengah juta\b/, 500_000],
  [/\bsejuta\b/, 1_000_000],
  [/\bseratus ribu\b/, 100_000],
  [/\bseribu\b/, 1_000]
]

export function findAmount(text: string) {
  const pattern = /(rp\.?\s*)?(\d+(?:[.,]\d+)*)\s*(ribu|rb|k|juta|jt)?(?![a-z0-9])/g
  for (const match of text.matchAll(pattern)) {
    const [whole, currency, digits, unit] = match
    const before = text.slice(0, match.index)
    if (/(jam|pukul|tanggal|tgl|setengah|selama)\s*$/.test(before) || /^[:]/.test(text.slice(match.index! + whole.length))) continue
    if (!unit && !currency && /^\d{1,2}[.:]\d{2}$/.test(digits!)) continue
    const multiplier = unit === 'juta' || unit === 'jt' ? 1_000_000 : unit ? 1_000 : 1
    const grouped = /^\d{1,3}([.,]\d{3})+$/.test(digits!)
    const value = unit && !grouped ? Number(digits!.replace(',', '.')) : Number(digits!.replace(/[.,]/g, ''))
    const amount = Math.round(value * multiplier)
    if (Number.isFinite(amount) && (unit || currency || amount >= 500)) return { amount, text: whole }
  }
  for (const [pattern, amount] of wordAmounts) {
    const match = text.match(pattern)
    if (match) return { amount, text: match[0] }
  }
  return null
}

export function findTime(text: string) {
  const half = text.match(/(?:jam|pukul)\s+setengah\s+(\d{1,2})/)
  let hour: number
  let minute = 0
  let rest: string
  if (half) {
    hour = Number(half[1]) - 1
    minute = 30
    rest = text.slice(half.index! + half[0].length)
  } else {
    const match = text.match(/(?:jam|pukul)\s+(\d{1,2})(?:[.:](\d{2}))?/) ?? text.match(/(?<![\d.,])(\d{1,2})[:.](\d{2})(?![\d.,])/)
    if (!match) return null
    hour = Number(match[1])
    minute = Number(match[2] ?? 0)
    rest = text.slice(match.index! + match[0].length)
  }
  const period = rest.match(/^\s*(pagi|siang|sore|malam)/)?.[1]
  if ((period === 'sore' || period === 'malam') && hour < 12) hour += 12
  if (period === 'siang' && hour <= 6) hour += 12
  if (period === 'malam' && hour === 12) hour = 0
  if (hour > 23 || minute > 59) return null
  return hour * 60 + minute
}

export function findDate(text: string, today: string, fallback = today) {
  if (has(text, 'hari ini') || has(text, 'nanti')) return today
  if (has(text, 'lusa')) return shiftDate(today, 2)
  if (has(text, 'besok')) return shiftDate(today, 1)
  if (has(text, 'kemarin')) return shiftDate(today, -1)
  const spoken = text.match(datePattern)
  if (spoken) {
    const day = Number(spoken[1] ?? spoken[3])
    for (let offset = 0; offset <= 12; offset++) {
      const d = new Date(Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) - 1 + offset, day))
      const date = d.toISOString().slice(0, 10)
      if (d.getUTCDate() === day && date >= today && (!spoken[2] || months[d.getUTCMonth()] === spoken[2])) return date
    }
  }
  const todayIndex = new Date(`${today}T00:00:00Z`).getUTCDay()
  for (const [index, name] of days.entries()) {
    if (has(text, name)) return shiftDate(today, ((index - todayIndex + 7) % 7) || 7)
  }
  return fallback
}

const subscriptionNames = ['ai', 'a i', 'artificial intelligence', 'artificial inteligence', 'artifisial intelijen', 'artifisial inteligensi', 'kecerdasan buatan', 'langganan', 'subscription', 'subskripsi']
const spokenNames = (name: string) => {
  const key = name.toLowerCase()
  return subscriptionNames.includes(key) ? [key, ...subscriptionNames] : [key]
}

function findAccount(text: string, accounts: string[], words: string[]) {
  const candidates = accounts.flatMap(name => spokenNames(name).map(spoken => ({ name, spoken })))
  for (const { name, spoken } of candidates.sort((a, b) => b.spoken.length - a.spoken.length)) {
    const pattern = new RegExp(`(^|[^a-z0-9])(${words.map(escape).join('|')})\\s+((rekening|rek|akun|saldo)\\.?\\s+)?${escape(spoken)}($|[^a-z0-9])`)
    if (pattern.test(text)) return name
  }
  return undefined
}

export function findPos(text: string, pos: string[]) {
  let best: { name: string; length: number } | undefined
  for (const name of pos) {
    const key = name.toLowerCase()
    for (const word of [key, ...(aliases[key] ?? [])]) {
      if (has(text, word) && (!best || word.length > best.length)) best = { name, length: word.length }
    }
  }
  return best?.name
}

function finance(text: string, raw: string, amount: number, ctx: VoiceContext): VoiceAction | string {
  const note = raw.trim().slice(0, 200)
  const from = findAccount(text, ctx.accounts, ['dari', 'pakai', 'pake', 'via', 'lewat'])
  if (/\b(transfer|tf|pindah|pindahkan|pindahin|nabung|menabung|setor)\b/.test(text)) {
    const to = findAccount(text, ctx.accounts, ['ke']) ?? (/\b(nabung|menabung|setor)\b/.test(text) ? ctx.accounts.find(a => /tabungan/i.test(a)) : undefined)
    if (!to) return `Transfer ke rekening mana? Pilihan: ${ctx.accounts.join(', ')}. Contoh: transfer 500 ribu ke Tabungan.`
    const source = from ?? ctx.accounts[0]!
    if (source === to) {
      const other = ctx.accounts.find(a => a !== to) ?? 'Tabungan'
      return from
        ? `Rekening asal dan tujuan sama-sama ${to}. Contoh: transfer 500 ribu dari ${other} ke ${to}.`
        : `Transfer ke ${to} dari rekening mana? Sebutkan asalnya, contoh: transfer 500 ribu dari ${other} ke ${to}.`
    }
    return { kind: 'finance', summary: `Transfer ${rupiah(amount)} dari ${source} ke ${to}`, body: { type: 'transfer', amount, account: source, to, note } }
  }
  if (/\b(gaji|gajian|pemasukan|terima|dapat|dapet|freelance|proyek|project|bonus|bisnis|jualan|thr)\b/.test(text)) {
    const category = /\b(gaji|gajian|thr)\b/.test(text) ? 'gaji' : /\b(freelance|proyek|project)\b/.test(text) ? 'freelance' : /\b(bisnis|jualan)\b/.test(text) ? 'bisnis' : 'lainnya'
    const account = findAccount(text, ctx.accounts, ['ke', 'di']) ?? from ?? ctx.accounts[0]
    return { kind: 'finance', summary: `Pemasukan ${rupiah(amount)} · ${category} · ke ${account}`, body: { type: 'income', amount, category, account, note } }
  }
  const pos = findPos(text, ctx.pos) ?? 'lainnya'
  const unplanned = /\b(dadakan|mendadak|darurat)\b/.test(text)
  const summary = [`Pengeluaran ${rupiah(amount)}`, `pos ${pos}`, from ? `dari ${from}` : 'dari rekening pos', unplanned ? 'dadakan' : ''].filter(Boolean).join(' · ')
  return { kind: 'finance', summary, body: { type: 'expense', amount, pos, ...(from ? { account: from } : {}), unplanned, note } }
}

const moduleOf = (text: string) =>
  /\b(lari|run|gym|renang|olahraga|jogging|workout|latihan|yoga|sepeda)\b/.test(text) ? 'kesehatan'
  : /\b(belajar|kursus|kelas|baca|membaca)\b/.test(text) ? 'belajar'
  : /\b(kerja|meeting|rapat|kantor|klien|client)\b/.test(text) ? 'kerja'
  : /\b(bayar|tagihan|cicilan|nabung)\b/.test(text) ? 'keuangan'
  : 'umum'

const period = '(?:\\s+(pagi|siang|sore|malam))?'
const rangePattern = new RegExp(`(?:(?:jam|pukul)\\s+((?:setengah\\s+)?\\d{1,2}(?:[.:]\\d{2})?)|(?<![\\d.,])(\\d{1,2}[.:]\\d{2}))${period}\\s+(?:sampai|ke)\\s+(?:(?:jam|pukul)\\s+)?((?:setengah\\s+)?\\d{1,2}(?:[.:]\\d{2})?)${period}(?!\\s*(?:menit|jam|\\d))`)

const tidySchedule = (text: string) => text
  .replace(/[,;]|\.(?=\s|$)(?<!s\.d\.)/g, ' ')
  .replace(/\b(wib|wita|wit)\b/g, ' ')
  .replace(/(^|\s)(?:s\s*[./]\s*d\.?|sampai dengan|sampai ke|sampe|sampek|hingga)(?=\s|$)/g, ' sampai ')
  .replace(/\s*[–—]\s*|(?<=\d)\s*-\s*(?=\d)|\s+-\s+/g, ' sampai ')
  .replace(/(?<![\d/])(\d{1,2})\/(\d{1,2})(?:\/\d{2,4})?(?![\d/])/g, (whole, day, month) => (months[month - 1] ? `${day} ${months[month - 1]}` : whole))
  .replace(new RegExp(`(\\d{1,2}\\s+(?:${months.join('|')}))\\s+20\\d{2}\\b`, 'g'), '$1')
  .replace(/\s+/g, ' ')
  .trim()

function waking(text: string, spokenPeriod?: string) {
  const time = findTime(`jam ${text} ${spokenPeriod ?? ''}`)
  return time != null && !spokenPeriod && !/^\d{1,2}[.:]/.test(text) && time >= 30 && time < 300 ? time + 720 : time
}

function findRange(text: string) {
  const match = text.match(rangePattern)
  if (!match) return null
  const [whole, spokenFrom, clockFrom, fromPeriod, to, toPeriod] = match
  const start = waking((spokenFrom ?? clockFrom)!, fromPeriod ?? toPeriod)
  const end = findTime(`jam ${to} ${toPeriod ?? ''}`)
  if (start == null || end == null) return null
  const finish = end > start ? end : end + 720
  return finish > start && finish <= 1440 ? { whole, start, durationMin: finish - start } : null
}

function schedule(raw: string, ctx: VoiceContext): VoiceAction | string {
  const rest = tidySchedule(raw)
  if (/\bsampai(\s+(jam|pukul))?$/.test(rest)) return 'Sampai jam berapa?'
  if (/\b(tanggal|tgl|pada)$/.test(rest)) return 'Tanggal berapa?'
  const date = findDate(rest, ctx.today, ctx.date)
  const undated = rest.replace(datePattern, ' ').trim()
  if (/(?<!\d\s*)\b(jam|pukul|dari|mulai)$/.test(undated)) return 'Jam berapa?'
  const range = findRange(undated)
  const single = undated.match(/(?:jam|pukul)\s+((?:setengah\s+)?\d{1,2}(?:[.:]\d{2})?)(?:\s+(pagi|siang|sore|malam))?/)
  const start = range ? range.start : single ? waking(single[1]!, single[2]) : findTime(undated)
  const timeless = undated
    .replace(range?.whole ?? '', ' ')
    .replace(timePattern, ' ')
    .replace(/(?<![\d.,])\d{1,2}[:.]\d{2}(?![\d.,])/g, ' ')
  const duration = timeless.match(/(?:selama\s+)?(\d{1,3})\s*(menit|jam)\b/)
  const durationMin = range ? range.durationMin : duration ? Number(duration[1]) * (duration[2] === 'jam' ? 60 : 1) : 60
  const title = timeless
    .replace(/(?:selama\s+)?\d{1,3}\s*(menit|jam)\b/g, ' ')
    .replace(/(^|\s)(?:di\s+)?(?:tanggal|tgl|hari|jam)\s+(?:segitu|itu|tersebut)(?=\s|$)/g, ' ')
    .replace(new RegExp(`(^|\\s)(hari ini|nanti|besok|lusa|(hari\\s+)?(${days.join('|')}))(?=\\s|$)`, 'g'), ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:(?:baru|saya|aku|untuk|buat|dari|pada|mulai|ke|di|sampai|:)(?:\s+|$))+/, '')
    .replace(/(?:(?:^|\s+)(?:dari|pada|mulai|ke|di|sampai|untuk))+$/, '')
  if (!title) return 'Judul jadwalnya apa? Contoh: jadwal lari besok jam 6 pagi.'
  if (durationMin < 5 || durationMin > 1440) return 'Durasi jadwal harus 5 menit sampai 24 jam.'
  const name = title[0]!.toUpperCase() + title.slice(1)
  const body: ScheduleBody = { title: name, date, durationMin, kind: start == null ? 'flexible' : 'fixed', module: moduleOf(rest), ...(start == null ? {} : { startTime: hhmm(start) }) }
  return { kind: 'schedule', summary: `Jadwal "${name}" ${dayLabel(date, ctx.today)}${start == null ? ' tanpa jam' : ` jam ${hhmm(start)}${range ? ` sampai ${hhmm(start + durationMin)}` : ''}`}${range ? '' : ` · ${durationMin} menit`}`, body }
}

const decimal = (digits: string) => Number(/^\d{1,3}(\.\d{3})+$/.test(digits) ? digits.replace(/\./g, '') : digits.replace(',', '.'))
const shown = (n: number) => String(n).replace('.', ',')
const pastDay = (text: string, today: string) => (has(text, 'kemarin') ? shiftDate(today, -1) : today)

function weight(text: string, ctx: VoiceContext): VoiceAction | string {
  const match = text.match(/(?<![\d.,])(\d{2,3}(?:[.,]\d{1,2})?)(\s+setengah)?(?![\d.,])/)
  const kg = match ? decimal(match[1]!) + (match[2] ? 0.5 : 0) : 0
  if (kg < 30 || kg > 300) return 'Berapa berat badannya? Contoh: berat badan 71,5.'
  const date = pastDay(text, ctx.today)
  return { kind: 'weight', summary: `Berat badan ${shown(kg)} kg ${dayLabel(date, ctx.today)}`, date, body: { kg } }
}

const mealStart = /^(?:(?:catat|tambah|masuk|log|isi)(?:kan|in|an)?\s+)?(?:tadi\s+)?(?:makanan|makan|sarapan|minuman|minum|ngemil|cemilan)\b/
const kcalPattern = /(\d+(?:[.,]\d+)*)\s*(?:kilo\s*)?(?:kalori|kkal|kcal|kal|cal)\b|(?:kalori(?:nya)?|kkal|kcal)\s+(\d+(?:[.,]\d+)*)/
const proteinPattern = /(\d+(?:[.,]\d+)?)\s*(?:gram|gr|g)?\s*protein(?:nya)?\b|protein(?:nya)?\s+(\d+(?:[.,]\d+)?)\s*(?:gram|gr|g)?(?![a-z])/

function food(text: string, ctx: VoiceContext): VoiceAction | string | null {
  const meal = mealStart.test(text)
  const spoken = text.match(kcalPattern)
  if (!spoken && (!meal || /\b(ribu|rb|juta|jt|rp)\b|\d\s*(rb|k|jt)\b|\brp/.test(text))) return null
  let rest = spoken ? text.replace(spoken[0], ' ') : text
  const protein = rest.match(proteinPattern)
  if (protein) rest = rest.replace(protein[0], ' ')
  let kcal = spoken ? Math.round(decimal((spoken[1] ?? spoken[2])!)) : null
  const bare = kcal == null ? rest.match(/\s(\d{3,4})\s*$/) : null
  if (bare && Number(bare[1]) < 5000) {
    kcal = Number(bare[1])
    rest = rest.slice(0, bare.index)
  }
  const name = rest
    .replace(/^(?:(?:catat|tambah|masuk|log|isi)(?:kan|in|an)?\s+)/, ' ')
    .replace(/(^|\s)(tadi|barusan|hari ini|kemarin)(?=\s|$)/g, ' ')
    .trim()
    .replace(/^(?:makanan|makan|sarapan|minuman|minum|ngemil|cemilan)\b(?:\s+(?:pagi|siang|sore|malam)(?=\s|$))?/, ' ')
    .replace(/[,.:]+(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/(?:\s+|^)(?:dan|dengan|sama|isinya|total|totalnya|sekitar|kira-kira)$/, '')
    .slice(0, 100)
  if (!/[a-z]/.test(name)) return spoken ? 'Makanannya apa? Contoh: makan nasi goreng 500 kalori 20 gram protein.' : null
  if (bare == null && !spoken && findAmount(text)) return null
  const known = ctx.foods.find(f => f.name.toLowerCase() === name)
  if (kcal == null && !known) return `Berapa kalori ${name}? Contoh: makan ${name} 500 kalori 20 gram protein.`
  const total = kcal ?? known!.kcal
  if (total > 5000) return 'Kalorinya terlalu besar, maksimal 5000 sekali catat.'
  const grams = protein ? decimal((protein[1] ?? protein[2])!) : known && known.kcal === total ? known.protein_g : 0
  const date = pastDay(text, ctx.today)
  const title = known?.name ?? capital(name)
  return {
    kind: 'food',
    summary: [`Makanan ${title}`, `${total} kalori`, `protein ${shown(grams)} gram`, date === ctx.today ? '' : 'kemarin'].filter(Boolean).join(' · '),
    body: { date, name: title, kcal: total, protein_g: grams }
  }
}

const planVerbs = '(?:(?:saya|aku|mau|ingin|pengen)\\s+)*(?:(?:menambah|tambah|buat|bikin|masuk|catat|atur|pasang|set)(?:kan|in|an)?\\s+)?'
const planPattern = new RegExp(`^${planVerbs}(?:jadwal(?:kan|in)?|ingat(?:kan|in)|ingetin|reminder|pengingat|agenda)(?=[\\s:,]|$)\\s*(.*)$`)

const looseVerb = /^(?:(?:saya|aku|mau|ingin|pengen)\s+)*(?:(?:menambah|tambah|buat|bikin)(?:kan|in|an)?|(?:masuk|pasang|atur)(?:kan|in|an))\s+/
const dayWord = new RegExp(`\\b(hari ini|nanti|besok|lusa|${days.join('|')})\\b`)
const freeWords = /\b(kosong|luang|senggang)(nya)?\b/
const questionWords = /\b(apa|saja|aja|ada|berapa|saya|aku|gue|untuk|buat|di|yang|dong|ya|sih|lihat|cek|bacakan|bacain|sebutkan|sebutin|kasih tahu|kasih tau|kapan|mana|waktu|jam|hari|dan|atau|tidak|enggak|nggak|gak|penuh|terisi|sibuk|isinya|semua|semuanya|gimana|bagaimana|bisa|ke depan|depan|ini|itu)\b/g
const spanWords = /\b(minggu ini|minggu depan|seminggu|mingguan|(?:7|1) (?:hari|minggu))\b/

function findSpan(text: string, ctx: VoiceContext) {
  const { today } = ctx
  const single = findDate(text, today, ctx.date)
  const span = /\bhari minggu\b/.test(text) ? null : text.match(spanWords)?.[1]
  if (!span) return { from: single, to: single }
  const toSunday = (7 - new Date(`${today}T00:00:00Z`).getUTCDay()) % 7
  if (span === 'minggu ini') return { from: today, to: shiftDate(today, toSunday) }
  if (span === 'minggu depan') return { from: shiftDate(today, toSunday + 1), to: shiftDate(today, toSunday + 7) }
  return { from: today, to: shiftDate(today, 6) }
}

function agenda(text: string, ctx: VoiceContext): VoiceAction | null {
  const free = freeWords.test(text)
  if (!free && !/\b(jadwal|agenda)(ku|nya)?\b/.test(text)) return null
  if (/^(jadwal|agenda)$/.test(text)) return null
  const rest = (free ? text.replace(timePattern, ' ') : text)
    .replace(/\b(jadwal|agenda)(ku|nya)?\b/g, ' ')
    .replace(new RegExp(freeWords, 'g'), ' ')
    .replace(spanWords, ' ')
    .replace(datePattern, ' ')
    .replace(new RegExp(`\\b(hari ini|besok|lusa|kemarin|${days.join('|')})\\b`, 'g'), ' ')
    .replace(questionWords, ' ')
    .replace(/[\s,.]+/g, '')
  return rest === '' ? { kind: 'agenda', ...findSpan(text, ctx), free } : null
}

const MIN_GAP = 30

export function agendaText(span: { from: string; to: string; free: boolean }, clock: { today: string; now: string }, items: Item[], settings: PlannerSettings) {
  const active = items
    .filter(i => i.status !== 'digeser' && i.status !== 'dilewati')
    .sort((a, b) => (a.startTime ?? '99').localeCompare(b.startTime ?? '99'))
  const label = (date: string) => capital(dayLabel(date, clock.today))
  const on = (date: string) => active.filter(i => i.date === date)

  const busy = (list: Item[]) => list
    .map(i => `${i.startTime ? `jam ${i.startTime.slice(0, 5)} ` : ''}${i.title}${i.startTime ? '' : ' tanpa jam'}${i.status === 'selesai' ? ', sudah selesai' : ''}`)
    .join('; ')

  const free = (date: string) => {
    const [h, m] = clock.now.split(':').map(Number)
    const earliest = date === clock.today ? Math.ceil((h! * 60 + m!) / 5) * 5 : 0
    const gaps = freeGaps(items, date, settings)
      .map(gap => ({ start: Math.max(gap.start, earliest), end: gap.end }))
      .filter(gap => gap.end - gap.start >= MIN_GAP)
    if (!gaps.length) return 'sudah tidak ada jam kosong'
    if (!on(date).some(i => i.startTime) && date !== clock.today) return 'kosong seharian'
    return `kosong ${gaps.map(gap => `jam ${hhmm(gap.start)} sampai ${hhmm(gap.end)}`).join(', dan ')}`
  }

  if (span.from === span.to) {
    const list = on(span.from)
    if (span.free) return `${label(span.from)} ${free(span.from)}.${list.length ? ` Terisi: ${busy(list)}.` : ''}`
    return list.length ? `${label(span.from)} ada ${list.length} jadwal: ${busy(list)}.` : `${label(span.from)} tidak ada jadwal.`
  }

  const dates: string[] = []
  for (let date = span.from; date <= span.to; date = shiftDate(date, 1)) dates.push(date)
  const empty = dates.filter(date => !on(date).length)
  if (empty.length === dates.length) return `Semuanya kosong, dari ${dayLabel(span.from, clock.today)} sampai ${dayLabel(span.to, clock.today)}.`
  const filled = dates.filter(date => on(date).length).map(date => `${label(date)} ${span.free ? free(date) : `ada ${busy(on(date))}`}.`)
  return [...filled, empty.length ? `Yang tidak ada jadwal: ${empty.map(date => dayLabel(date, clock.today)).join(', ')}.` : ''].filter(Boolean).join(' ')
}

export function parseCommand(raw: string, ctx: VoiceContext): VoiceAction | string {
  const text = normalize(raw)
  if (!text) return 'Perintahnya kosong.'

  const activity = text.match(/^(?:catat\s+)?kegiatan\s*[:,]?\s*(.*)$/)
  if (activity) {
    const body = activity[1]!.trim()
    if (!body) return 'Isi kegiatannya apa?'
    const value = raw.trim().replace(/^.*?kegiatan\s*[:,]?\s*/i, '').slice(0, 500)
    return { kind: 'timesheet', summary: `Kegiatan hari ini: ${value}`, body: { action: 'entry', date: ctx.today, type: 'kegiatan', text: value } }
  }

  const asked = agenda(text, ctx)
  if (asked) return asked

  const plan = text.match(planPattern)
  if (plan) return schedule(plan[1]!, ctx)

  if (/^(?:(?:catat|isi|update|masuk)(?:kan|in|an)?\s+)?(?:berat(?:\s+badan)?|bb|timbangan)(?:ku|nya)?\b/.test(text)) return weight(text, ctx)

  const eaten = food(text, ctx)
  if (eaten) return eaten

  const money = findAmount(text)
  if (money) return finance(text, raw, money.amount, ctx)

  if (looseVerb.test(text) && (datePattern.test(text) || dayWord.test(text) || findTime(text) != null)) {
    return schedule(text.replace(looseVerb, ' ').replace(/\b(?:ke dalam|ke|di)\s+(?:jadwal|agenda)(?:ku|nya)?\b/, ' '), ctx)
  }

  const leave = text.match(/\b(sakit|izin|ijin|cuti)\b/)
  if (leave) {
    const kind = leave[1] === 'ijin' ? 'izin' : (leave[1] as 'sakit' | 'izin' | 'cuti')
    const date = findDate(text, ctx.today)
    return { kind: 'timesheet', summary: `Absen ${kind} ${dayLabel(date, ctx.today)}`, body: { action: 'entry', date, type: 'absen', kind } }
  }

  const clock = text.match(/\b(masuk|datang|check ?in|pulang|keluar|check ?out)\b/)
  if (clock) {
    const type = /^(masuk|datang|check ?in)$/.test(clock[1]!) ? 'masuk' : 'keluar'
    const date = has(text, 'kemarin') ? shiftDate(ctx.today, -1) : ctx.today
    const [h, m] = ctx.now.split(':').map(Number)
    const time = findTime(text) ?? h! * 60 + m!
    return { kind: 'timesheet', summary: `Absen ${type} ${dayLabel(date, ctx.today)} jam ${hhmm(time)}`, body: { action: 'entry', date, type, time } }
  }

  return 'Belum paham. Contoh: "makan 25 ribu", "makan nasi goreng 500 kalori", "berat badan 71,5", "jadwal minggu ini", "besok kosong jam berapa", "transfer 1 juta ke Tabungan", "absen masuk jam 8", "kegiatan meeting klien", "jadwal lari besok jam 6 pagi".'
}

export function parseBest(texts: string[], ctx: VoiceContext) {
  let first: string | undefined
  for (const text of texts) {
    const result = parseCommand(text, ctx)
    if (typeof result !== 'string') return { action: result, heard: text }
    first ??= result
  }
  return first ?? 'Perintahnya kosong.'
}

const keywords = ['ribu', 'juta', 'rupiah', 'transfer', 'nabung', 'gaji', 'pemasukan', 'dadakan', 'absen', 'masuk', 'pulang', 'kegiatan', 'jadwal', 'ingatkan', 'besok', 'lusa', 'jam', 'setengah', 'sakit', 'izin', 'cuti', 'kalori', 'protein', 'gram', 'berat badan', 'tambahkan jadwal', 'minggu ini', 'minggu depan', 'kosong', 'tanggal']

const json = 'application/json'

function route(action: Exclude<VoiceAction, { kind: 'agenda' }>) {
  if (action.kind === 'finance') return { method: 'POST', path: '/hub/api/quick/expense', type: json }
  if (action.kind === 'schedule') return { method: 'POST', path: '/hub/api/schedule', type: json }
  if (action.kind === 'food') return { method: 'POST', path: '/fit/api/foods', type: json }
  if (action.kind === 'weight') return { method: 'PUT', path: `/fit/api/weights/${action.date}`, type: json }
  return { method: 'POST', path: '/timesheet/api', type: 'text/plain;charset=utf-8' }
}

const jakarta = () => new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Jakarta' })

export function voiceRoutes() {
  const router = Router()
  const lists = async () => {
    const owner = process.env.OWNER_USER_ID
    if (!owner || !process.env.DATABASE_URL) throw Object.assign(new Error('OWNER_USER_ID atau DATABASE_URL belum diisi.'), { status: 500 })
    const [accounts, items, foods] = await Promise.all([
      db()<{ name: string }[]>`select name from public.accounts where user_id = ${owner} and not archived order by sort, created_at`,
      db()<{ name: string }[]>`select name from public.budget_items where user_id = ${owner} and not archived and kind <> 'tabungan' order by sort`,
      db()<KnownFood[]>`select distinct on (lower(name)) name, kcal, protein_g from public.fit_foods order by lower(name), created_at desc`
    ])
    return { accounts: accounts.map(a => a.name), pos: items.map(i => i.name), foods: [...foods] }
  }

  router.get('/hub/api/voice/hints', async (_req, res) => {
    const { accounts, pos, foods } = await lists()
    res.json({ hints: [...new Set([...pos, ...accounts, ...keywords, ...foods.slice(0, 50).map(f => f.name)])] })
  })

  router.post('/hub/api/voice/parse', express.json(), async (req, res) => {
    const { text, alternatives = [], date } = req.body ?? {}
    const valid = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 300
    if (!valid(text) || !Array.isArray(alternatives) || alternatives.length > 10 || !alternatives.every(valid)) {
      return res.status(400).json({ error: 'Isi perintah, maksimal 300 karakter.' })
    }
    if (date !== undefined && (typeof date !== 'string' || !isDate(date))) return res.status(400).json({ error: 'Tanggal harus YYYY-MM-DD.' })
    const now = jakarta()
    const clock = { today: now.slice(0, 10), now: now.slice(11, 16) }
    const result = parseBest([...new Set([text, ...alternatives])], { ...clock, ...(await lists()), date })
    if (typeof result === 'string') return res.status(422).json({ error: result })
    const { action, heard } = result
    if (action.kind !== 'agenda') return res.json({ action: { ...action, send: route(action) }, heard })
    const store = await scheduleStore()
    const [items, settings] = await Promise.all([store.itemsBetween(action.from, action.to), store.settings()])
    const answer = { kind: 'answer', summary: agendaText(action, clock, items, settings), ...(action.from === action.to ? { date: action.from } : {}) }
    res.json({ action: answer, heard })
  })
  return router
}
