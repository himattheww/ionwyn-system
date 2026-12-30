import { describe, expect, it } from 'vitest'
import { defaultSettings, type Item } from '../../jadwal/core/src/index.ts'
import { agendaText, findAmount, parseBest, parseCommand, wordsToDigits, type VoiceContext } from './voice.ts'

const ctx: VoiceContext = {
  today: '2026-11-19',
  now: '08:05',
  pos: ['Kos', 'AI subscription', 'Cicilan Garmin', 'Makan', 'Transportasi', 'Kebutuhan pribadi', 'Buffer dadakan'],
  accounts: ['Utama', 'AI', 'Tabungan'],
  foods: [{ name: 'Dada ayam', kcal: 250, protein_g: 45.5 }]
}

const body = (text: string) => {
  const result = parseCommand(text, ctx)
  if (typeof result === 'string') throw new Error(result)
  if (result.kind === 'agenda') throw new Error('agenda')
  return result.body
}

describe('findAmount', () => {
  it.each([
    ['makan 25 ribu', 25_000],
    ['makan 25rb', 25_000],
    ['kopi 18k', 18_000],
    ['bensin Rp20.000', 20_000],
    ['bensin 20.000', 20_000],
    ['kos 2,8 juta', 2_800_000],
    ['gaji 9 jt', 9_000_000],
    ['transfer 1.409.167 ke tabungan', 1_409_167],
    ['nabung sejuta', 1_000_000],
    ['makan seribu', 1_000]
  ])('%s', (text, amount) => {
    expect(findAmount(text.toLowerCase())?.amount).toBe(amount)
  })

  it.each(['absen masuk jam 8', 'pulang 17.30', 'lari 5 km', 'jadwal tanggal 25'])('ignores %s', text => {
    expect(findAmount(text)).toBeNull()
  })
})

describe('parseCommand', () => {
  it('reads an expense with pos alias, account and dadakan flag', () => {
    expect(body('Bensin 20 ribu dari Utama')).toMatchObject({ type: 'expense', amount: 20_000, pos: 'Transportasi', account: 'Utama', unplanned: false })
    expect(body('makan dari utama 25 ribu')).toMatchObject({ type: 'expense', amount: 25_000, pos: 'Makan', account: 'Utama' })
    expect(body('beli obat 35rb dadakan')).toMatchObject({ pos: 'Kebutuhan pribadi', unplanned: true })
    expect(body('makan siang 30 ribu')).toMatchObject({ pos: 'Makan' })
    expect(body('grabfood 45 ribu')).toMatchObject({ pos: 'Makan' })
    expect(body('beli payung 60 ribu')).toMatchObject({ pos: 'lainnya' })
    expect(body('bayar cicilan garmin 1.000.833')).toMatchObject({ pos: 'Cicilan Garmin', amount: 1_000_833 })
  })

  it('reads income and transfers', () => {
    expect(body('gaji 9 juta')).toMatchObject({ type: 'income', category: 'gaji', account: 'Utama' })
    expect(body('dapat freelance 2 juta ke Tabungan')).toMatchObject({ type: 'income', category: 'freelance', account: 'Tabungan' })
    expect(body('transfer 430 ribu ke AI')).toMatchObject({ type: 'transfer', account: 'Utama', to: 'AI' })
    expect(body('nabung 500 ribu')).toMatchObject({ type: 'transfer', to: 'Tabungan' })
    expect(parseCommand('transfer 100 ribu', ctx)).toMatch(/rekening mana/)
    expect(body('Transfer 500.000 dari rekening Tabungan ke rekening utama')).toMatchObject({ type: 'transfer', amount: 500_000, account: 'Tabungan', to: 'Utama' })
    expect(body('pindahkan 200 ribu ke rek AI')).toMatchObject({ account: 'Utama', to: 'AI' })
    expect(parseCommand('Transfer 500.000.000 ke rekening utama', ctx)).toMatch(/Transfer ke Utama dari rekening mana/)
    expect(body('bensin 20 ribu pakai rekening AI')).toMatchObject({ account: 'AI' })
    expect(body('transfer 430 ribu ke rekening artificial intelligence')).toMatchObject({ to: 'AI' })
    expect(body('transfer 430 ribu ke langganan')).toMatchObject({ to: 'AI' })
    expect(parseBest(['transfer 430 ribu ke ayah'], ctx)).toMatch(/rekening mana/)
    expect(parseCommand('transfer 430 ribu ke langganan', { ...ctx, accounts: ['Utama', 'Langganan', 'Tabungan'] })).toMatchObject({ body: { to: 'Langganan' } })
    expect(parseCommand('transfer 430 ribu ke AI', { ...ctx, accounts: ['Utama', 'Langganan', 'Tabungan'] })).toMatchObject({ body: { to: 'Langganan' } })
    const renamed = { ...ctx, accounts: ['Utama', 'Artificial Intelligence', 'Tabungan'] }
    for (const spoken of ['Artificial Intelligence', 'artificial inteligence', 'AI', 'langganan']) {
      expect(parseCommand(`transfer 430 ribu ke rekening ${spoken}`, renamed)).toMatchObject({ body: { to: 'Artificial Intelligence' } })
    }
  })

  it('strips a wake phrase', () => {
    expect(body('Hey Miyon, makan 25 ribu')).toMatchObject({ amount: 25_000, pos: 'Makan' })
  })

  it('reads attendance', () => {
    expect(body('absen masuk')).toEqual({ action: 'entry', date: '2026-11-19', type: 'masuk', time: 8 * 60 + 5 })
    expect(body('pulang jam 5 sore')).toMatchObject({ type: 'keluar', time: 17 * 60 })
    expect(body('pulang 17.30')).toMatchObject({ type: 'keluar', time: 17 * 60 + 30 })
    expect(body('masuk jam setengah 9')).toMatchObject({ type: 'masuk', time: 8 * 60 + 30 })
    expect(body('kemarin pulang jam 18.15')).toMatchObject({ date: '2026-11-18', time: 18 * 60 + 15 })
    expect(body('hari ini sakit')).toMatchObject({ type: 'absen', kind: 'sakit', date: '2026-11-19' })
    expect(body('besok ijin')).toMatchObject({ type: 'absen', kind: 'izin', date: '2026-11-20' })
  })

  it('reads an activity', () => {
    expect(body('Kegiatan: Meeting klien soal invoice')).toMatchObject({ type: 'kegiatan', text: 'Meeting klien soal invoice' })
  })

  it('reads a schedule item', () => {
    expect(body('jadwal lari besok jam 6 pagi')).toEqual({ title: 'Lari', date: '2026-11-20', startTime: '06:00', durationMin: 60, kind: 'fixed', module: 'kesehatan' })
    expect(body('ingatkan bayar kos tanggal 30 selama 15 menit')).toMatchObject({ title: 'Bayar kos', date: '2026-11-30', durationMin: 15, kind: 'flexible', module: 'keuangan' })
    expect(body('jadwal belajar sabtu jam 9')).toMatchObject({ title: 'Belajar', date: '2026-11-21', startTime: '09:00', module: 'belajar' })
  })

  it.each(['tambahkan', 'tambahin', 'tolong tambah', 'bikin', 'buatkan', 'masukkan', 'saya mau tambah'])('adds a schedule with "%s"', verb => {
    expect(body(`${verb} jadwal lari besok jam 6 pagi`)).toMatchObject({ title: 'Lari', date: '2026-11-20', startTime: '06:00' })
  })

  it.each([
    ['jadwal hari ini apa', '2026-11-19', '2026-11-19', false],
    ['jadwalku hari ini', '2026-11-19', '2026-11-19', false],
    ['hari ini ada jadwal apa aja', '2026-11-19', '2026-11-19', false],
    ['jadwal besok', '2026-11-20', '2026-11-20', false],
    ['cek jadwal sabtu', '2026-11-21', '2026-11-21', false],
    ['jadwal minggu ini', '2026-11-19', '2026-11-22', false],
    ['jadwal minggu depan apa aja', '2026-11-23', '2026-11-29', false],
    ['jadwal seminggu ke depan', '2026-11-19', '2026-11-25', false],
    ['cek jadwal minggu ini mana yang kosong dan mana yang enggak', '2026-11-19', '2026-11-22', true],
    ['minggu ini aku kosong kapan', '2026-11-19', '2026-11-22', true],
    ['minggu depan yang kosong mana yang tidak kosong mana', '2026-11-23', '2026-11-29', true],
    ['hari minggu kosong jam berapa', '2026-11-22', '2026-11-22', true],
    ['tanggal 27 kosong jam berapa', '2026-11-27', '2026-11-27', true],
    ['tanggal 27 jam 10 pagi kosong nggak', '2026-11-27', '2026-11-27', true],
    ['jadwal 2 januari', '2027-01-02', '2027-01-02', false]
  ])('reads the agenda question "%s"', (text, from, to, free) => {
    expect(parseCommand(text, ctx)).toEqual({ kind: 'agenda', from, to, free })
  })

  it('adds a schedule on the date that was just discussed', () => {
    const asked = { ...ctx, date: '2026-11-27' }
    const add = (text: string) => parseCommand(text, asked)
    expect(add('tambahkan jadwal meeting klien jam 10 pagi')).toMatchObject({ body: { title: 'Meeting klien', date: '2026-11-27', startTime: '10:00' } })
    expect(add('tambahkan jadwal meeting di hari itu jam 1 siang')).toMatchObject({ body: { title: 'Meeting', date: '2026-11-27', startTime: '13:00' } })
    expect(add('tambahkan jadwal lari besok jam 6 pagi')).toMatchObject({ body: { date: '2026-11-20' } })
    expect(add('tambahkan jadwal lari hari ini jam 5 sore')).toMatchObject({ body: { date: '2026-11-19' } })
  })

  it.each([
    ['tambahkan jadwal kegiatan tanggal 27 jam 10 pagi', '10:00', 60],
    ['tambahkan jadwal kegiatan tanggal 27 jam 10 sampai jam 12', '10:00', 120],
    ['tambahkan jadwal kegiatan tanggal 27 jam 7 sampai 9 malam', '19:00', 120],
    ['tambahkan jadwal kegiatan tanggal 27 jam 10 pagi sampai jam 1 siang', '10:00', 180],
    ['tambahkan jadwal kegiatan tanggal 27 jam 11 sampai 1', '11:00', 120],
    ['tambahkan jadwal kegiatan tanggal 27 jam 10 selama 2 jam', '10:00', 120],
    ['tambahkan jadwal kegiatan 27 november jam 9.30 selama 45 menit', '09:30', 45]
  ])('reads date, time and length of "%s"', (text, startTime, durationMin) => {
    expect(body(text)).toMatchObject({ title: 'Kegiatan', date: '2026-11-27', startTime, durationMin, kind: 'fixed' })
  })

  it.each([
    'jam 1 sampai jam 3', 'jam 1 siang sampai jam 3', 'jam 13.00 sampai 15.00', 'pukul 13.00 - 15.00', '13.00-15.00', '13.00 sampai 15.00', 'jam 13:00 s.d. 15:00', 'jam 13 s/d 15',
    'jam 1 sampai dengan jam 3', 'jam 13–15', 'dari jam 1 sampai jam 3', 'dari pukul 13.00 WIB sampai pukul 15.00 WIB', 'jam 1 ke jam 3', 'jam 1, sampai jam 3.', 'jam satu sampai jam tiga', 'jam 1 selama 2 jam'
  ])('reads the span "%s"', span => {
    for (const day of ['tanggal 2', '2 Januari 2027', 'tanggal 2/1', 'pada hari Sabtu tanggal 2']) {
      expect(body(`tambahkan jadwal meeting ${day} ${span}`), day).toMatchObject({ title: 'Meeting', date: day === 'tanggal 2' || day.startsWith('pada') ? '2026-12-02' : '2027-01-02', startTime: '13:00', durationMin: 120 })
    }
  })

  it.each([
    'oke tambahkan jadwal meeting klien', 'terus tambahkan jadwal meeting klien', 'tambahkan meeting klien', 'tambahkan ke jadwal meeting klien', 'masukkan meeting klien ke jadwal', 'bikin meeting klien', 'buatkan agenda meeting klien'
  ])('adds a schedule when it starts with "%s"', start => {
    expect(body(`${start} tanggal 27 jam 10 sampai jam 12`)).toMatchObject({ title: 'Meeting klien', date: '2026-11-27', startTime: '10:00', durationMin: 120 })
  })

  it('asks for the part that was cut off', () => {
    expect(parseCommand('tambahkan jadwal meeting tanggal 2 jam 1 sampai', ctx)).toBe('Sampai jam berapa?')
    expect(parseCommand('tambahkan jadwal meeting tanggal 2 jam', ctx)).toBe('Jam berapa?')
    expect(parseCommand('tambahkan jadwal meeting tanggal', ctx)).toBe('Tanggal berapa?')
  })

  it('keeps early hours when they are said', () => {
    expect(body('jadwal sahur besok jam 3 pagi')).toMatchObject({ startTime: '03:00' })
    expect(body('jadwal lari besok jam 5')).toMatchObject({ startTime: '05:00' })
    expect(body('masuk jam 8')).toMatchObject({ type: 'masuk', time: 480 })
  })

  it('reads dates with a month name', () => {
    expect(body('jadwal servis motor tanggal 2 januari jam 9 pagi')).toMatchObject({ title: 'Servis motor', date: '2027-01-02', startTime: '09:00' })
    expect(body('jadwal bayar kos tanggal 31')).toMatchObject({ date: '2026-12-31' })
  })

  it.each(['tambah jadwal', 'tambahkan jadwal besok', 'jadwal'])('asks for the title of "%s"', text => {
    expect(parseCommand(text, ctx)).toMatch(/Judul jadwalnya apa/)
  })

  it('reads food with calories and protein', () => {
    const food = { date: '2026-11-19', name: 'Nasi goreng', kcal: 500, protein_g: 20 }
    expect(body('makan nasi goreng 500 kalori 20 gram protein')).toEqual(food)
    expect(body('makan siang nasi goreng 500 kalori protein 20 gram')).toEqual(food)
    expect(body('catat makanan nasi goreng lima ratus kalori dengan protein dua puluh gram')).toEqual(food)
    expect(body('kemarin makan bakso 1.200 kkal')).toMatchObject({ date: '2026-11-18', name: 'Bakso', kcal: 1200, protein_g: 0 })
    expect(body('makan dada ayam')).toMatchObject({ name: 'Dada ayam', kcal: 250, protein_g: 45.5 })
    expect(body('makan nasi goreng 500')).toMatchObject({ name: 'Nasi goreng', kcal: 500 })
    expect(parseCommand('makan nasi goreng', ctx)).toMatch(/Berapa kalori nasi goreng/)
    expect(parseCommand('makan 500 kalori', ctx)).toMatch(/Makanannya apa/)
  })

  it('keeps meals with a price in finance', () => {
    for (const text of ['makan nasi goreng 25 ribu', 'makan nasi goreng 25rb', 'makan bakso Rp20.000', 'makan nasi goreng 25000', 'makan nasi goreng 25.000']) {
      expect(parseCommand(text, ctx), text).toMatchObject({ kind: 'finance', body: { pos: 'Makan' } })
    }
  })

  it('reads body weight', () => {
    expect(parseCommand('berat badan 71,5', ctx)).toEqual({ kind: 'weight', summary: 'Berat badan 71,5 kg hari ini', date: '2026-11-19', body: { kg: 71.5 } })
    expect(body('berat badanku hari ini tujuh puluh satu koma lima kilo')).toEqual({ kg: 71.5 })
    expect(body('catat berat 70 kg')).toEqual({ kg: 70 })
    expect(parseCommand('berat badan 7', ctx)).toMatch(/Berapa berat/)
  })

  it('explains what it does not understand', () => {
    expect(parseCommand('halo apa kabar', ctx)).toMatch(/Belum paham/)
  })
})

describe('agendaText', () => {
  const clock = { today: '2026-11-19', now: '08:03' }
  const settings = { ...defaultSettings, quietStart: '22:00', quietEnd: '06:00' }
  const item = (date: string, startTime: string | null, title: string, durationMin = 60, status = 'terencana') => ({ date, startTime, title, durationMin, status }) as Item
  const items = [
    item('2026-11-19', null, 'Belajar'),
    item('2026-11-19', '10:00', 'Meeting', 120),
    item('2026-11-19', '06:00', 'Lari', 60, 'selesai'),
    item('2026-11-19', '15:00', 'Gym', 60, 'dilewati'),
    item('2026-11-21', '09:00', 'Servis motor', 90)
  ]
  const ask = (from: string, to: string, free: boolean, list = items) => agendaText({ from, to, free }, clock, list, settings)

  it('lists one day', () => {
    expect(ask('2026-11-19', '2026-11-19', false)).toBe('Hari ini ada 3 jadwal: jam 06:00 Lari, sudah selesai; jam 10:00 Meeting; Belajar tanpa jam.')
    expect(ask('2026-11-20', '2026-11-20', false)).toBe('Besok tidak ada jadwal.')
  })

  it('lists free hours of one day', () => {
    expect(ask('2026-11-19', '2026-11-19', true)).toBe('Hari ini kosong jam 08:05 sampai 10:00, dan jam 12:00 sampai 22:00. Terisi: jam 06:00 Lari, sudah selesai; jam 10:00 Meeting; Belajar tanpa jam.')
    expect(ask('2026-11-20', '2026-11-20', true)).toBe('Besok kosong seharian.')
  })

  it('sums up a week', () => {
    expect(ask('2026-11-20', '2026-11-22', true)).toBe('Sabtu 21 November kosong jam 06:00 sampai 09:00, dan jam 10:30 sampai 22:00. Yang tidak ada jadwal: besok, minggu 22 November.')
    expect(ask('2026-11-20', '2026-11-22', false)).toBe('Sabtu 21 November ada jam 09:00 Servis motor. Yang tidak ada jadwal: besok, minggu 22 November.')
    expect(ask('2026-11-20', '2026-11-22', true, [])).toBe('Semuanya kosong, dari besok sampai minggu 22 November.')
  })
})

describe('parseBest', () => {
  it('falls back to the first alternative that makes sense', () => {
    const result = parseBest(['makan dua puluh lima', 'makan 25 ribu'], ctx)
    expect(result).toMatchObject({ heard: 'makan 25 ribu', action: { body: { amount: 25_000, pos: 'Makan' } } })
  })

  it('keeps the first error when nothing parses', () => {
    expect(parseBest(['halo', 'apa kabar'], ctx)).toMatch(/Belum paham/)
  })
})

describe('wordsToDigits', () => {
  it.each([
    ['makan dua puluh lima ribu', 'makan 25000'],
    ['kos dua juta delapan ratus ribu', 'kos 2800000'],
    ['bensin seratus lima puluh ribu', 'bensin 150000'],
    ['parkir lima belas ribu', 'parkir 15000'],
    ['nabung sejuta', 'nabung 1000000'],
    ['masuk jam setengah sembilan', 'masuk jam setengah 9'],
    ['makan 25 ribu', 'makan 25 ribu']
  ])('%s', (text, expected) => {
    expect(wordsToDigits(text)).toBe(expected)
  })

  it('feeds spoken numbers into commands', () => {
    expect(body('makan dua puluh lima ribu')).toMatchObject({ amount: 25_000, pos: 'Makan' })
    expect(body('pulang jam lima sore')).toMatchObject({ type: 'keluar', time: 17 * 60 })
  })
})
