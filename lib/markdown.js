// Small, non-executable YAML subset. Leave decimals, identifiers and dates
// as strings and isolate arbitrary metadata from object prototypes.
function key(s) {
  return s.toLowerCase().replace(/[\s_-]+/g, '')
}

function scalar(s) {
  const value = s.trim()
  if (/^["']/.test(value)) {
    const quote = value[0]
    for (let i = 1; i < value.length; i++) {
      if (quote === '"' && value[i] === '\\') i++
      else if (quote === "'" && value.startsWith("''", i)) i++
      else if (value[i] === quote) {
        const tail = value.slice(i + 1).trim()
        if (tail && !tail.startsWith('#')) throw new Error('Unexpected text after quoted field')
        return quote === '"' ? JSON.parse(value.slice(0, i + 1)) : value.slice(1, i).replace(/''/g, "'")
      }
    }
    throw new Error('Unclosed quoted field')
  }
  const comment = value.search(/\s#/)
  return comment < 0 ? value : value.slice(0, comment).trimEnd()
}

function cells(line) {
  return line.trim().replace(/^\|/, '').replace(/\|\s*$/, '').replace(/\\\|/g, '\u0000')
    .split('|').map(s => s.trim().replace(/\u0000/g, '|'))
}

function table(lines, index, timed, records, rate) {
  if (!lines[index].includes('|') || !lines[index + 1]?.includes('|')) return 0
  const headers = cells(lines[index]).map(key)
  const dashes = cells(lines[index + 1])
  if (headers.length !== dashes.length || !dashes.every(s => /^:?-{2,}:?$/.test(s))) return 0
  const time = timed || headers.some(k => ['time', 'range', 'start', 'timerange'].includes(k))
  if (!time && !headers.some(k => ['price', 'rate', 'unitprice', 'unitcost'].includes(k))) return 0
  if (headers.includes('') || new Set(headers).size !== headers.length) throw new Error('Missing or duplicate table header')
  let j = index + 2
  for (; j < lines.length && lines[j].includes('|'); j++) {
    const values = cells(lines[j])
    if (values.length !== headers.length) throw new Error('Wrong number of table cells at line ' + (j + 1))
    const row = Object.create(null)
    headers.forEach((name, k) => { row[name] = values[k] })
    if (time && !row.rate) row.rate = rate
    records.push({row, time, line: j + 1})
  }
  return j - index
}

function logRow(line) {
  const match = /^(?:(\d{4}-\d\d-\d\d)\s+)?(\d{1,2}:\d\d\s*[-–]\s*\d{1,2}:\d\d)(?=$|[\s|])/.exec(line)
  if (!match) throw new Error('Expected HH:MM-HH:MM followed by a task and optional @rate')
  const rest = line.slice(match[0].length).trim().replace(/^\|/, '').trimStart()
  const price = /(?:^|\s)(?:@|\|)\s*([+-]?[\d.]+)(?:\s*\/hr)?$/i.exec(rest)
  if (!price && /(?:^|\s)@[+\-.\d]/.test(rest)) throw new Error('Invalid time log rate')
  return {date: match[1], time: match[2], description: price ? rest.slice(0, price.index).trim() : rest,
    price: price ? price[1] : ''}
}

export function readMarkdown(source) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r\n?|\n/)
  const meta = Object.create(null)
  const records = []
  const rates = []
  const payments = []
  let mode = lines[0]?.trim() === '---' ? 'front' : ''
  let fence = ''
  let group = ''
  let current
  let blockRate = ''
  for (let i = mode ? 1 : 0; i < lines.length; i++) {
    const line = lines[i]
    const s = line.trim()
    if (mode === 'front' && (s === '---' || s === '...')) {
      mode = group = ''
      continue
    }
    if (fence && s.length >= fence.length && s.split(fence[0]).join('') === '') {
      fence = mode = group = blockRate = ''
      continue
    }
    const open = !mode && /^(`{3,}|~{3,})\s*([^\s]*)/.exec(s)
    if (open) {
      fence = open[1]
      const lang = open[2].toLowerCase()
      mode = lang === 'invoice' || lang === 'timelog' ? lang : 'ignore'
      continue
    }
    if (mode === 'ignore' || !s || s.startsWith('#')) continue
    try {
      const used = table(lines, i, mode === 'timelog', records, blockRate)
      if (used) {
        group = ''
        i += used - 1
        continue
      }
      if (!mode) continue
      if (mode === 'timelog') {
        if (/^(?:rate|hourly[ _-]?rate):/i.test(s)) blockRate = s.slice(s.indexOf(':') + 1).trim()
        else records.push({row: {...logRow(s.replace(/^-\s+/, '')), rate: blockRate}, time: true, line: i + 1})
        continue
      }
      const bullet = /^-\s+/.test(s)
      const value = s.replace(/^-\s+/, '')
      const field = /^([A-Za-z][\w -]*):(.*)$/.exec(value)
      if (!bullet && !/^\s/.test(line)) group = ''
      if (group === 'items') {
        if (bullet) {
          current = Object.create(null)
          records.push({row: current, line: i + 1})
        }
        if (!field || !current) throw new Error('Expected - description: followed by item fields')
        if (Object.hasOwn(current, key(field[1]))) throw new Error('Duplicate item field ' + field[1])
        current[key(field[1])] = scalar(field[2])
      } else if (group === 'taxes') {
        rates.push(scalar(value))
      } else if (group === 'payments') {
        payments.push(scalar(field ? field[2] : value))
      } else if (field) {
        const name = key(field[1])
        const v = scalar(field[2])
        if (['tax', 'taxes', 'taxrates', 'taxrate'].includes(name)) {
          if (/^\[\s*\]$/.test(v)) continue
          if (!v) group = 'taxes'
          else rates.push(...v.replace(/^\[|\]$/g, '').split(/[,;+]/).map(scalar))
        } else if (name === 'items' || name === 'payments') {
          if (/^\[\s*\]$/.test(v)) continue
          if (!v) {
            group = name
            current = null
          } else if (name === 'payments') payments.push(...v.replace(/^\[|\]$/g, '').split(',').map(scalar))
          else throw new Error('Use an indented items list')
        } else {
          if (['invoice', 'invoiceid', 'invoicenumber', 'estimate', 'creditnote', 'id', 'discount', 'subtotaldiscount'].includes(name) &&
              Object.hasOwn(meta, name)) throw new Error('Duplicate ' + field[1])
          meta[name] = v
        }
      } else if (mode === 'invoice') throw new Error('Expected a field or Markdown table')
    } catch (error) {
      throw new Error('Line ' + (i + 1) + ' · ' + error.message)
    }
  }
  if (mode && mode !== 'ignore') throw new Error('Unclosed ' + mode + ' block')
  return {meta, records, rates, payments}
}

// Reject ordinary notes before parsing tables or unrelated YAML in a vault.
export function looksBillable(source) {
  if (/^[ \t]*(?:`{3,}|~{3,})[ \t]*(?:invoice|timelog)(?=[ \t]|$)/im.test(source)) return true
  const front = /^\uFEFF?---[ \t]*(?:\r\n?|\n)/.exec(source)
  if (!front) return false
  // Let the parser report an unclosed bill header instead of omitting it
  // silently from the vault scan.
  const body = source.slice(front[0].length)
  const end = body.search(/^(?:---|\.\.\.)[ \t]*$/m)
  const header = end < 0 ? body : body.slice(0, end)
  return /^(?:(?:invoice(?:[ _-]?(?:id|number))?|estimate|credit[ _-]?note)\s*:|(?:type|kind)\s*:\s*['"]?(?:invoice|credit(?:[ _-]?note)?|estimate)\b)/im.test(header) ||
    (/^(?:id|number)\s*:/im.test(header) && /^client\s*:/im.test(header) && /^currency\s*:/im.test(header))
}
