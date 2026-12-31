import {day, today} from './invoice.js'

export const bands = ['0-30', '31-60', '61-90', '90+']

function group(currency, client) {
  return {currency, client, counts: {draft: 0, sent: 0, partial: 0, paid: 0, overdue: 0},
    aging: {'0-30': 0n, '31-60': 0n, '61-90': 0n, '90+': 0n},
    revenue: 0n, billed: 0n, paid: 0n, outstanding: 0n, credit: 0n, balance: 0n, overdue: 0n,
    estimates: 0n, drafts: 0n}
}

function add(target, row) {
  const bill = row.bill
  if (bill.kind === 'estimate') {
    target.estimates += bill.total
    return
  }
  target.counts[row.state]++
  if (row.state === 'draft') {
    target.drafts += bill.total
    return
  }
  target.billed += bill.total
  target.revenue += bill.net
  target.paid += bill.paid
  target.balance += bill.balance
  if (bill.balance < 0n) target.credit -= bill.balance
  else {
    target.outstanding += bill.balance
    target.aging[row.band] += bill.balance
    if (row.days > 0) target.overdue += bill.balance
  }
}

// Positive open amounts enter exactly one bucket. 90 belongs to 61–90.
// Signed customer credits stay separate to avoid hiding another unpaid bill.
export function ageInvoices(invoices, asOf = today()) {
  const now = day(asOf)
  const currencies = new Map()
  const seen = new Set()
  const warnings = []
  const rows = invoices.map(bill => {
    const days = bill.due ? Math.max(0, now - day(bill.due)) : 0
    const band = bands[days <= 30 ? 0 : days <= 60 ? 1 : days <= 90 ? 2 : 3]
    const partial = bill.paid > 0n && bill.balance > 0n
    const state = bill.kind === 'estimate' ? 'estimate' : bill.status === 'draft' ? 'draft'
      : bill.balance <= 0n ? 'paid' : days ? 'overdue' : partial ? 'partial' : 'sent'
    const row = {bill, state, partial, days, band}
    const key = JSON.stringify([bill.kind, bill.id])
    if (seen.has(key)) warnings.push('Repeated ' + bill.kind + ' ID ' + bill.id + ' · both included')
    seen.add(key)
    if (bill.status === 'paid' && bill.balance > 0n) warnings.push(bill.id + ' marked paid with an open balance')
    if (bill.status === 'partial' && !partial) warnings.push(bill.id + ' marked partial without a partial balance')
    const c = bill.currency
    if (!currencies.has(c)) currencies.set(c, {...group(c), clients: new Map()})
    const summary = currencies.get(c)
    if (!summary.clients.has(bill.client)) summary.clients.set(bill.client, group(c, bill.client))
    add(summary, row)
    add(summary.clients.get(bill.client), row)
    return row
  })
  const groups = Array.from(currencies.values()).sort((a, b) => a.currency.localeCompare(b.currency))
  for (const g of groups) {
    g.clients = Array.from(g.clients.values()).sort((a, b) => a.revenue === b.revenue
      ? a.client.localeCompare(b.client) : a.revenue > b.revenue ? -1 : 1)
  }
  return {asOf, rows, groups, warnings}
}
