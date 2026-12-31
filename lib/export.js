import {money, magnitude} from './money.js'
import {bands} from './aging.js'

const entities = {'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;'}
export function escape(value) {
  return String(value).replace(/[\ud800-\udbff][\udc00-\udfff]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/g,
    c => c.length === 2 ? c : '\ufffd')
    .replace(/[&<>"']/g, c => entities[c])
}

export function exportJSON(data) {
  return JSON.stringify(data, (_, value) => typeof value === 'bigint' ? String(value) : value, 2)
}

function field(value) {
  // Guard text cells against spreadsheet formulas. Amounts are emitted
  // separately as signed, ungrouped decimal numbers.
  const s = String(value || '').replace(/\r\n?|\n/g, '\r\n')
  return '"' + (/^[\t\r\n]|^\s*[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""') + '"'
}

export function ledgerCSV(report) {
  const rows = ['ID,Type,Client,Currency,Issued,Due,Status,Days past due,Aging,Subtotal,Discount,Tax,Total,Paid,Balance,As of,Source']
  for (const {bill: b, state, days, band} of report.rows) {
    const open = b.balance > 0n && state !== 'draft' && state !== 'estimate'
    rows.push([...[b.id, b.kind, b.client, b.currency, b.issued, b.due, state].map(field), open ? days : '',
      field(open ? band : ''), ...[b.subtotal, b.discount, b.tax, b.total, b.paid, b.balance].map(n => money(n, b.currency)),
      field(report.asOf), field(b.path)].join(','))
  }
  return rows.join('\r\n') + '\r\n'
}

const printStyle = `
@page{size:auto;margin:17mm}
*{box-sizing:border-box}body{font:15px/1.5 -apple-system,BlinkMacSystemFont,sans-serif;color:#142c38;margin:0 auto;max-width:900px;padding:40px}
header,section,footer{display:flex;justify-content:space-between;gap:20px;align-items:flex-start}
header{padding:18px 0 26px;border-top:6px solid #087668}h1,h2,p{margin:0}h1{font-size:36px;letter-spacing:-1px}
strong,small{display:block}small,th{font-size:11px;color:#426477;letter-spacing:1px;text-transform:uppercase}
section{margin-bottom:30px}section>div:last-child,header>div:last-child{text-align:right}
table{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}
td,th{padding:9px 6px;text-align:right;border-bottom:1px solid #cddad8}td:first-child,th:first-child{text-align:left}
thead{display:table-header-group}tr,footer{break-inside:avoid}tbody td{vertical-align:top}
footer{margin-top:24px}footer table{width:48%;flex-shrink:0}footer p{white-space:pre-wrap}
tr.total{font-size:18px;color:#086659;font-weight:bold}td,div,p{overflow-wrap:anywhere}
@media print{body{padding:0;max-width:none;font-size:10pt}}`

export function invoiceHTML(b) {
  const label = b.kind === 'estimate' ? 'Estimate' : b.kind === 'credit' ? 'Credit note' : 'Invoice'
  const fmt = n => money(n, b.currency)
  const line = x => `<tr><td>${escape(x.description)}${x.taxable ? '' : '<small>Exempt</small>'}</td>
<td>${escape(x.quantity + ' ' + x.unit)}</td><td>${escape(x.unitPrice)}</td><td>${fmt(x.listedDiscount)}</td>
<td>${fmt(x.tax)}</td><td>${fmt(x.total)}</td></tr>`
  const summary = (name, amount, bold = false) => `<tr class="${bold ? 'total' : 'amount'}"><td>${escape(name)}</td><td>${fmt(amount)}</td></tr>`
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${label} ${escape(b.id)}</title><style>${printStyle}</style></head>
<body><header><div><small>${escape(b.issuer)}</small><h1>${label}</h1></div>
<div><small>${escape(b.status)} · ${b.currency}</small><h2>${escape(b.id)}</h2></div></header>
<section><div><small>Prepared for</small><strong>${escape(b.client)}</strong></div>
<div>Issued ${escape(b.issued || '—')}<strong>${b.kind === 'estimate' ? 'Valid through' : 'Due'} ${escape(b.due || '—')}</strong></div></section>
<table><thead><tr><th>Work</th><th>Qty</th><th>Unit price</th><th>Discount</th><th>Tax</th><th>Total</th></tr></thead>
<tbody>${b.lines.map(line).join('\n')}</tbody></table>
<footer><div><small>${b.inclusive ? 'Prices include tax · summary before tax' : 'Prices exclude tax'}</small><p>${escape(b.notes)}</p></div>
<table>${summary('Subtotal', b.subtotal)}${summary('Discount', b.discount)}
${b.taxes.map(t => summary(t.name + ' · ' + t.percent + '%', t.amount)).join('')}
${summary('Total ' + b.currency, b.total, true)}
${b.kind === 'estimate' ? '' : summary('Paid', b.paid) + summary(b.balance < 0n ? 'Credit' : 'Balance due', magnitude(b.balance), true)}
</table></footer></body></html>`
}

function width(n, max, space) {
  return max ? String(magnitude(n) * BigInt(space) / max) : '0'
}

function label(x, y, value, style = 'body', end = false) {
  const text = escape(value)
  const space = x === 106 ? 925 : x === 490 ? 360 : x === 1032 ? 235 : x === 546 ? 240 : 0
  const unit = style === 'amount' ? 10 : 17
  const fit = space && Array.from(value).length * unit > space
    ? ' textLength="' + space + '" lengthAdjust="spacingAndGlyphs"' : ''
  return `<text x="${x}" y="${y}" class="${style}"${end ? ' text-anchor="end"' : ''}${fit}>${text}</text>`
}

export function agingSVG(report) {
  const chart = []
  let y = 100
  for (const g of report.groups) {
    const clients = g.clients.slice(0, 8)
    const height = 135 + 48 * Math.max(4, clients.length)
    const fmt = n => money(n, g.currency)
    const max = clients.reduce((n, c) => magnitude(c.revenue) > n ? magnitude(c.revenue) : n, 0n)
    chart.push(`<g transform="translate(30 ${y})"><rect width="1060" height="${height}" rx="16" fill="#fff"/>`,
      label(24, 39, g.currency, 'heading'),
      label(106, 39, 'Open  ' + fmt(g.outstanding) + '    /    Overdue  ' + fmt(g.overdue) + '    /    Credit  ' + fmt(g.credit), 'amount'),
      label(24, 81, 'DAYS PAST DUE   /   CURRENT IN FIRST BAND', 'caption'),
      label(546, 81, 'NET REVENUE   /   TOP CLIENTS', 'caption'))
    const colors = ['#087f75', '#3672a4', '#d88430', '#bd484e']
    bands.forEach((name, i) => {
      const row = 119 + i * 48
      chart.push(label(24, row, name), label(490, row, fmt(g.aging[name]), 'amount', true),
        `<rect x="24" y="${row + 9}" width="466" height="7" rx="3" fill="#e5eeef"/>
<rect x="24" y="${row + 9}" width="${width(g.aging[name], g.outstanding, 466)}" height="7" rx="3" fill="${colors[i]}"/>`)
    })
    clients.forEach((c, i) => {
      const row = 119 + i * 48
      const chars = Array.from(c.client)
      chart.push(`<g><title>${escape(c.client)}</title>`,
        label(546, row, chars.length > 19 ? chars.slice(0, 18).join('') + '…' : c.client),
        label(1032, row, fmt(c.revenue), 'amount', true),
        `<rect x="546" y="${row + 9}" width="486" height="7" rx="3" fill="#e5eeef"/>
<rect x="546" y="${row + 9}" width="${width(c.revenue, max, 486)}" height="7" rx="3" fill="${c.revenue < 0n ? '#bd484e' : '#31658f'}"/></g>`)
    })
    chart.push('</g>')
    y += height + 24
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1120 ${y}" width="1120" height="${y}" role="img">
<title>Receivables aging and revenue by client</title>
<style>text{font-family:Helvetica,Arial,sans-serif;font-size:16px;fill:#17374a}.heading{font-size:26px;font-weight:700}.caption{font-size:12px;letter-spacing:1px;fill:#426578}.amount{font-family:Menlo,monospace}</style>
<rect width="1120" height="${y}" fill="#edf3f2"/>
${label(48, 49, 'Receivables & revenue', 'heading')}${label(48, 76, report.rows.length + ' documents · ' + report.warnings.length + ' alerts', 'caption')}
${label(1060, 53, report.asOf, 'amount', true)}
${chart.join('\n')}</svg>`
}
