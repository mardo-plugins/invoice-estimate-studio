import {looksBillable} from './markdown.js'
import {parseInvoice} from './invoice.js'
import {ageInvoices} from './aging.js'

// Explicit, read-only snapshot. Only keep the ledger fields from each file.
// No scans on startup, keystrokes, pauses or file changes.
export async function scanVault(project, folder, asOf, active, cancelled) {
  const base = folder.trim().replace(/\/+$/, '')
  if (folder.trimStart().startsWith('/') || base.split('/').some(p => p === '..' || p === '.') || base.includes('\\')) {
    throw new Error('Choose a folder relative to the project')
  }
  const pending = [base]
  const bills = []
  const skipped = []
  let entries = 0
  while (pending.length) {
    const dir = pending.pop()
    const files = await project.list({dir})
    if (cancelled()) return null
    if (!files) {
      skipped.push((dir || 'Project') + ' · directory unavailable')
      continue
    }
    entries += files.length
    if (entries > 10000) throw new Error('More than 10,000 entries. Set a narrower receivables folder.')
    for (const entry of files) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules') continue
      const path = dir ? dir + '/' + entry.name : entry.name
      if (entry.dir) {
        pending.push(path)
        continue
      }
      if (!/\.md(?:own)?$|\.markdown$/i.test(path)) continue
      try {
        const live = path === active.path
        if (!live && entry.size > 1048576) throw new Error('Exceeds 1 MiB file limit')
        const source = live ? active.text : await project.read({path, range: 'all'})
        if (cancelled()) return null
        if (source == null) throw new Error('Unreadable')
        if (!looksBillable(source)) continue
        const bill = parseInvoice(source)
        bills.push({path, id: bill.id, kind: bill.kind, currency: bill.currency, client: bill.client,
          issued: bill.issued, due: bill.due, status: bill.status, subtotal: bill.subtotal, discount: bill.discount,
          net: bill.net, tax: bill.tax, total: bill.total, paid: bill.paid, balance: bill.balance})
      } catch (error) {
        skipped.push(path + ' · ' + error.message)
      }
    }
  }
  const report = ageInvoices(bills, asOf)
  report.warnings.push(...skipped)
  return report
}
