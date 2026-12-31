import {parseInvoice, today} from './lib/invoice.js'
import {money} from './lib/money.js'
import {ageInvoices, bands} from './lib/aging.js'
import {agingSVG, exportJSON, invoiceHTML, ledgerCSV} from './lib/export.js'
import {scanVault} from './lib/vault.js'

export const starter = `---
invoice: INV-1042
issuer: Sundial Studio
client: River House
currency: USD
status: sent
issued: 2026-03-01
due: 2026-03-31
taxes: City 2%, State 5.5%
taxMode: exclusive
paid: 100
hourlyRate: 120
notes: Thank you for your business.
---

| Item | Qty | Unit price | Discount | Taxable |
| --- | ---: | ---: | ---: | --- |
| Storyboards | 1.25 days | 640 | 10% | yes |
| Transit | 1 | 32.50 | 0 | no |

~~~timelog
09:00-11:30 Sound editing
~~~
`

function choices(report, bill) {
  const rows = []
  const add = (title, detail, data = 'detail') => rows.push({title, detail, data})
  const count = report.rows.length
  if (bill) {
    const fmt = n => money(n, bill.currency)
    add(bill.id + ' · ' + bill.client + ' · ' + report.rows[0].state,
      bill.currency + ' ' + fmt(bill.total) + ' total' + (bill.kind === 'estimate' ? '' : ' · ' + fmt(bill.balance) + ' balance'))
    add('Copy print-ready HTML', 'Save as .html and print', 'html')
    if (bill.timeLog.minutes) add('Time log · ' + bill.timeLog.hours + ' hr',
      bill.timeLog.minutes + ' minutes · ' + fmt(bill.timeLog.total) + ' including tax')
    add('Amounts before tax', fmt(bill.subtotal) + ' subtotal · ' + fmt(bill.discount) + ' discount · ' + fmt(bill.net) + ' net')
    for (const tier of bill.taxes) add(tier.name + ' · ' + tier.percent + '%', fmt(tier.amount))
  } else {
    add(count + ' documents · ' + report.asOf, report.warnings.length + ' alerts · billed amounts exclude drafts and estimates')
    add('Copy aging and revenue SVG', 'Open balances and top clients by currency', 'svg')
  }
  add('Copy CSV ledger', 'One row per document', 'csv')
  add('Copy JSON', 'Exact minor units as strings', 'json')
  for (const warning of report.warnings) add('Review', warning)
  if (bill) {
    for (const item of bill.lines) add(item.description, item.quantity + ' ' + item.unit + ' · ' + money(item.total, bill.currency))
  } else {
    for (const g of report.groups) {
      const fmt = n => money(n, g.currency)
      add(g.currency + ' · ' + fmt(g.outstanding) + ' outstanding', 'Overdue ' + fmt(g.overdue) + ' · credit ' + fmt(g.credit) + ' · net balance ' + fmt(g.balance))
      add(g.currency + ' · Status', Object.keys(g.counts).map(k => g.counts[k] + ' ' + k).join(' · '))
      add(g.currency + ' · Aging', bands.map(k => k + ' days ' + fmt(g.aging[k])).join(' · '))
      add(g.currency + ' · Revenue ' + fmt(g.revenue), 'Paid ' + fmt(g.paid) + ' · drafts ' + fmt(g.drafts) + ' · estimates ' + fmt(g.estimates))
      for (const c of g.clients) add(g.currency + ' · ' + c.client, 'Open ' + fmt(c.outstanding) + ' · overdue ' + fmt(c.overdue) + ' · credit ' + fmt(c.credit))
    }
    for (const {bill: b, state, days} of report.rows) {
      add(b.id + ' · ' + b.client + ' · ' + state, b.currency + ' ' + money(b.balance, b.currency) +
        (state === 'overdue' ? ' · ' + days + ' days overdue' : '') + ' · ' + b.path)
    }
  }
  return rows.map((row, i) => row.data === 'detail' ? {...row, data: 'row-' + i} : row)
}

export function onLoad({mardo, doc, settings = {}}) {
  let generation = 0
  let scene = []
  let snapshot = null

  function message(text, token) {
    if (token !== generation) return
    const info = mardo.editorInfo({editor: doc.id})
    scene = info ? [{id: 'billing-message-' + token, kind: 'text', at: {window: info.window, place: 'modal'}, text}] : []
    snapshot = null
  }

  async function copy(text, token) {
    const ok = await mardo.clipboard({mode: 'write', text})
    message(ok ? 'Copied to clipboard' : 'Clipboard unavailable', token)
  }

  async function command({command, editor, window}) {
    if (editor && editor !== doc.id) return
    const token = ++generation
    scene = []
    snapshot = null
    try {
      const info = mardo.editorInfo({editor: doc.id})
      if (!info || info.capped || (window && window !== info.window)) return
      if (command === 'invoice.template') return await copy(starter, token)
      const version = doc.version
      const asOf = settings.asOf?.trim() || today()
      let bill, report
      if (command === 'invoice.vault') {
        const project = info.root && mardo.project({root: info.root})
        if (!project) throw new Error('Open a project to review receivables')
        const path = info.path?.startsWith(info.root + '/') ? info.path.slice(info.root.length + 1) : info.path
        const active = {path, text: doc.readText({all: true})}
        report = await scanVault(project, settings.folder || '', asOf, active, () => token !== generation)
        if (!report || token !== generation) return
      } else if (command === 'invoice.review') {
        bill = parseInvoice(doc.readText({all: true}))
        report = ageInvoices([bill], asOf)
      } else return
      const current = mardo.editorInfo({editor: doc.id})
      if (!current || current.capped) return
      if (version !== doc.version || info.root !== current.root || info.path !== current.path) throw new Error('Document changed. Run the review again.')
      const id = 'billing-' + token
      snapshot = {bill, report, version, id, root: info.root, path: info.path}
      scene = [{id, kind: 'picker', at: {window: current.window}, mode: 'filter',
        placeholder: bill ? 'Review line items or choose an export' : 'Filter by client, currency or status',
        choices: choices(report, bill)}]
    } catch (error) {
      message(error.message, token)
    }
  }

  async function pick({id, data, cancelled, editor, window}) {
    if (!snapshot || id !== snapshot.id) return
    if ((editor && editor !== doc.id) || (window && window !== scene[0].at.window)) return
    const {bill, report, version, root, path} = snapshot
    const {choices: rows, at} = scene[0]
    snapshot = null
    scene = []
    const token = ++generation
    const info = mardo.editorInfo({editor: doc.id})
    if (cancelled || !info || info.capped || info.window !== at.window || !rows.some(row => row.data === data)) return
    if (version !== doc.version || info.root !== root || info.path !== path) return message('Document changed. Run the review again.', token)
    try {
      if (data === 'html' && bill) await copy(invoiceHTML(bill), token)
      else if (data === 'csv') await copy(ledgerCSV(report), token)
      else if (data === 'svg') await copy(agingSVG(report), token)
      else if (data === 'json') await copy(exportJSON(bill || report), token)
      else {
        const row = rows.find(r => r.data === data)
        if (row) message(row.title + '\n' + row.detail, token)
      }
    } catch (error) {
      message(error.message, token)
    }
  }

  return {
    on: {command, pick, dismiss({id}) { if (scene[0]?.id === id) { scene = []; snapshot = null } }},
    onRender() { return scene },
    onUnload() { generation++; scene = []; snapshot = null }
  }
}
