import {digits, discountSubtotal, fixed, minor, priceLine, round, taxRates} from './money.js'
import {readMarkdown} from './markdown.js'

export function day(date) {
  const ms = Date.parse(date + 'T00:00:00.000Z')
  if (!/^\d{4}-\d\d-\d\d$/.test(date) || !Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 10) !== date) {
    throw new Error('Invalid calendar date ' + date + ' (use YYYY-MM-DD)')
  }
  return ms / 86400000
}

export function today() {
  const now = new Date()
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}

function flag(value) {
  if (/^(?:true|yes|y|taxable|1)$/i.test(value)) return true
  if (/^(?:false|no|n|exempt|non[- ]?taxable|0)$/i.test(value)) return false
  throw new Error('Use yes or no for taxable and inclusive fields')
}

function minutesOf(time) {
  const match = /^(\d{1,2}):([0-5]\d)$/.exec(time.trim())
  if (!match || Number(match[1]) > 23) throw new Error('Invalid clock time ' + time)
  return Number(match[1]) * 60 + Number(match[2])
}

function lineInput(row, timed, meta) {
  const description = row.description || row.item || row.task || row.service || row.name
  const price = row.unitprice || row.price || row.unitcost || row.rate || meta.hourlyrate || meta.rate
  if (!price) throw new Error('Supply a unit price or hourly rate')
  const input = {description, price, discount: row.discount || row.off || '',
    taxable: flag(row.taxable || row.tax || meta.taxable || 'yes')}
  if (timed || row.time || row.start || row.range) {
    const times = (row.time || row.range || row.timerange || (row.start + '-' + row.end)).split(/[-–]/)
    if (times.length !== 2) throw new Error('Use a start and end time')
    if (row.date) day(row.date)
    input.minutes = minutesOf(times[1]) - minutesOf(times[0])
    if (input.minutes <= 0) throw new Error('End time must follow start on the same day')
    input.unit = 'hr'
    input.quantity = fixed(round(BigInt(input.minutes) * 100n, 60n), 2)
    input.description = [row.date, description || 'Time', times.join('–')].filter(Boolean).join(' · ')
  } else {
    if (!description) throw new Error('Missing line description')
    const q = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*([^\d\s.,+\-].*)?$/.exec(row.quantity || row.qty || row.hours || '1')
    if (!q || /^(?:e[-+]?\d|[/⁄])/.test(q[2] || '')) throw new Error('Invalid quantity')
    input.quantity = q[1]
    input.unit = q[2] || row.unit || (row.hours ? 'hr' : '')
  }
  return input
}

const totals = ['subtotal', 'discount', 'net', 'tax', 'total']

export function parseInvoice(source) {
  const {meta, records, rates, payments} = readMarkdown(source)
  const type = (meta.type || meta.kind || (meta.estimate ? 'estimate' : meta.creditnote ? 'credit' : 'invoice'))
    .toLowerCase().replace(/[ _-]/g, '')
  if (!['invoice', 'estimate', 'creditnote', 'credit'].includes(type)) throw new Error('Unknown bill type ' + type)
  const kind = type === 'creditnote' ? 'credit' : type
  const ids = [meta.invoice, meta.invoiceid, meta.invoicenumber, meta.estimate, meta.creditnote, meta.number, meta.id].filter(Boolean)
  if (new Set(ids).size > 1) throw new Error('Conflicting bill IDs. Use one bill per document.')
  const id = ids[0]
  if (!id || !meta.client) throw new Error('Add an invoice ID and client')
  if (!records.length) throw new Error('Add an items table, items list or time log')
  const currency = (meta.currency || 'USD').toUpperCase()
  digits(currency)
  const issued = meta.issued || meta.date || meta.issuedate || ''
  const due = meta.due || meta.duedate || ''
  if (issued) day(issued)
  if (due) day(due)
  const mode = (meta.taxmode || 'exclusive').toLowerCase()
  if (!['inclusive', 'exclusive'].includes(mode)) throw new Error('Use inclusive or exclusive for tax mode')
  const inclusive = meta.taxinclusive ? flag(meta.taxinclusive) : mode === 'inclusive'
  const options = {currency, inclusive, credit: kind === 'credit', rates: taxRates(rates)}
  const taxes = options.rates.map(r => ({name: r.name, percent: r.percent, amount: 0n}))
  const amounts = {subtotal: 0n, discount: 0n, net: 0n, tax: 0n, total: 0n}
  const timeLog = {minutes: 0, total: 0n}
  const lines = records.map(({row, line, time}) => {
    try {
      return priceLine(lineInput(row, time, meta), options)
    } catch (error) {
      throw new Error('Line ' + line + ' · ' + error.message)
    }
  })
  if (meta.discount && meta.subtotaldiscount) throw new Error('Use only one subtotal discount')
  const off = meta.subtotaldiscount || meta.discount
  if (off) discountSubtotal(lines, off, options)
  for (const result of lines) {
    if (result.minutes != null) {
      timeLog.minutes += result.minutes
      timeLog.total += result.total
    }
    for (const field of totals) amounts[field] += result[field]
    result.taxes.forEach((value, i) => { taxes[i].amount += value })
  }
  timeLog.hours = fixed(round(BigInt(timeLog.minutes) * 100n, 60n), 2)
  const status = (meta.status || 'draft').toLowerCase()
  if (!['draft', 'sent', 'partial', 'paid', 'overdue'].includes(status)) throw new Error('Unknown invoice status ' + status)
  const paid = meta.paid || meta.amountpaid
  if (paid && payments.length) throw new Error('Set paid or payments, not both')
  const received = paid ? minor(paid, currency) : payments.length
    ? payments.reduce((sum, p) => sum + minor(p, currency), 0n) : status === 'paid' ? amounts.total : 0n
  const balance = amounts.total - received
  const invoice = {id, kind, issuer: meta.issuer || meta.from || '', client: meta.client, issued, due,
    currency, status, inclusive, notes: meta.notes || meta.terms || '', lines, timeLog, taxes, ...amounts, paid: received, balance}
  const problems = audit(invoice)
  if (problems.length) throw new Error(problems.join(' · '))
  return invoice
}

export function audit(bill) {
  const errors = []
  const sums = {subtotal: 0n, discount: 0n, net: 0n, tax: 0n, total: 0n}
  const tiers = bill.taxes.map(() => 0n)
  for (const [i, line] of bill.lines.entries()) {
    if (line.subtotal - line.discount !== line.net || line.net + line.tax !== line.total ||
        line.taxes.length !== tiers.length || line.taxes.reduce((a, b) => a + b, 0n) !== line.tax ||
        line.listed - line.listedDiscount !== (bill.inclusive ? line.total : line.net) ||
        (!line.taxable && line.tax !== 0n)) errors.push('Line ' + (i + 1) + ' does not balance')
    for (const field of totals) sums[field] += line[field]
    tiers.forEach((_, k) => { tiers[k] += line.taxes[k] })
  }
  for (const field of totals) if (bill[field] !== sums[field]) errors.push('Invalid ' + field)
  if (bill.taxes.some((tier, i) => tier.amount !== tiers[i])) errors.push('Tax allocation mismatch')
  if (bill.subtotal - bill.discount + bill.tax !== bill.total || bill.total - bill.paid !== bill.balance) {
    errors.push('Balance mismatch')
  }
  return errors
}
