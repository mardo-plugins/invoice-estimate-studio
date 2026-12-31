// All monetary inputs enter as decimal strings. Only powers of ten, duration
// minutes and integer ratios participate in arithmetic.
const precision = new Map([
  ['USD', 2], ['EUR', 2], ['GBP', 2], ['CAD', 2], ['AUD', 2],
  ['JPY', 0], ['KRW', 0], ['KWD', 3], ['BHD', 3], ['OMR', 3]
])

export function digits(currency) {
  if (!precision.has(currency)) throw new Error('Unsupported currency ' + currency)
  return precision.get(currency)
}

export function decimal(value) {
  const text = String(value).trim()
  const m = /^([+-]?)(\d*)(?:\.(\d+))?$/.exec(text)
  if (!m || (!m[2] && !m[3]) || text.length > 80) throw new Error('Invalid decimal ' + text.slice(0, 80))
  const fraction = m[3] || ''
  return {n: BigInt((m[2] || '0') + fraction) * (m[1] === '-' ? -1n : 1n), d: 10n ** BigInt(fraction.length)}
}

export function magnitude(n) {
  return n < 0n ? -n : n
}

// Nearest minor unit, halves away from zero. round(-x) === -round(x).
export function round(n, d) {
  if (d <= 0n) throw new Error('Positive denominator required')
  return (n < 0n ? -1n : 1n) * ((magnitude(n) + d / 2n) / d)
}

export function minor(value, currency) {
  const {n, d} = decimal(value)
  return round(n * 10n ** BigInt(digits(currency)), d)
}

export function fixed(amount, places) {
  const s = magnitude(amount).toString().padStart(places + 1, '0')
  return (amount < 0n ? '-' : '') + (places ? s.slice(0, -places) + '.' + s.slice(-places) : s)
}

export function money(amount, currency) {
  return fixed(amount, digits(currency))
}

// Millionths of a percent, so 100% is exactly 100,000,000 ticks.
const full = 100000000n
function percent(text) {
  const {n, d} = decimal(String(text).trim().replace(/%$/, ''))
  if (n < 0n || d > 1000000n) throw new Error('Use a nonnegative rate with up to six decimal places')
  return n * (1000000n / d)
}

export function taxRates(rates) {
  return rates.map((rate, i) => {
    const text = rate.trim().replace(/%$/, '').trimEnd()
    let at = text.length
    while (at && !/[\s:=]/.test(text[at - 1])) at--
    const value = text.slice(at)
    if (!/^\+?(?:\d+(?:\.\d+)?|\.\d+)$/.test(value)) throw new Error('Invalid tax rate ' + rate)
    while (at && /[\s:=]/.test(text[at - 1])) at--
    return {name: text.slice(0, at) || (rates.length === 1 ? 'Tax' : 'Tax ' + (i + 1)),
      percent: value, ticks: percent(value)}
  })
}

// Allocate the rounded combined tax by largest fractional remainder. Sorting
// ties by the declaration index keeps credit notes perfectly reversible.
function allocate(amount, rates, sum) {
  if (!amount || !sum) return rates.map(() => 0n)
  const parts = rates.map(({ticks}, i) => {
    const n = magnitude(amount) * ticks
    // Signed weights are needed for returns on a mixed bill. BigInt
    // division truncates toward zero, so take a true floor here.
    const remainder = (n % sum + sum) % sum
    return {i, part: (n - remainder) / sum, remainder}
  })
  let left = magnitude(amount) - parts.reduce((s, x) => s + x.part, 0n)
  const ranked = parts.slice().sort((a, b) => a.remainder === b.remainder ? a.i - b.i : a.remainder > b.remainder ? -1 : 1)
  for (let i = 0; left > 0n; i++, left--) ranked[i].part++
  return parts.map(x => amount < 0n ? -x.part : x.part)
}

function discountAmount(off, listed, currency) {
  let cut
  if (off.endsWith('%')) {
    const ticks = percent(off)
    if (ticks > full) throw new Error('Discount exceeds 100%')
    cut = round(magnitude(listed) * ticks, full)
  } else {
    cut = minor(off, currency)
    if (decimal(off).n < 0n || cut > magnitude(listed)) throw new Error('Discount outside available amount')
  }
  return listed < 0n ? -cut : cut
}

function amounts(listed, listedDiscount, taxable, {rates, inclusive}) {
  const after = listed - listedDiscount
  const sum = taxable ? rates.reduce((s, r) => s + r.ticks, 0n) : 0n
  const tax = round(after * sum, inclusive ? full + sum : full)
  // Included discounts also reduce embedded tax. Expose both the listed
  // reduction and its net-of-tax component so every displayed total ties out.
  const subtotal = inclusive ? listed - round(listed * sum, full + sum) : listed
  const net = inclusive ? after - tax : after
  return {
    listed, listedDiscount, subtotal, discount: subtotal - net, net,
    taxes: allocate(tax, rates, sum), tax, total: net + tax
  }
}

export function priceLine(item, options) {
  const {currency, credit} = options
  const q = item.minutes == null ? decimal(item.quantity) : {n: BigInt(item.minutes), d: 60n}
  const price = decimal(item.price)
  const raw = round(q.n * price.n * 10n ** BigInt(digits(currency)), q.d * price.d)
  const listed = credit ? -magnitude(raw) : raw
  const cut = discountAmount(item.discount || '0', listed, currency)
  return {
    description: item.description, quantity: item.quantity, unit: item.unit,
    minutes: item.minutes, unitPrice: item.price, taxable: item.taxable,
    ...amounts(listed, cut, item.taxable, options)
  }
}

// Round once on the remaining subtotal, then allocate before calculating
// each line's tax. This keeps exempt lines and tax-inclusive reversals exact.
export function discountSubtotal(lines, off, options) {
  const bases = lines.map(line => line.listed - line.listedDiscount)
  const total = bases.reduce((a, b) => a + b, 0n)
  const cut = discountAmount(off, total, options.currency)
  const weights = bases.map(n => ({ticks: total < 0n ? -n : n}))
  const shares = allocate(cut, weights, magnitude(total))
  for (const [i, line] of lines.entries()) {
    line.subtotalDiscount = shares[i]
    Object.assign(line, amounts(line.listed, line.listedDiscount + shares[i], line.taxable, options))
  }
}
