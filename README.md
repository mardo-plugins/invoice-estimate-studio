# Invoice & Estimate Studio

Turn a Markdown work log into an invoice or estimate. Check the math, copy a printable document, and review receivables across a project. Runs offline in Mardo 1.2.8+.

```sh
mardo plugin install mardo.invoice-estimate-studio
```

For a local checkout, run `mardo plugin install ./invoice-estimate-studio` from the repository root.

## First invoice

Open a Markdown file. In **View → Command Palette**, search for **Invoice Studio**. Choose **Copy starter invoice** and paste it, or try this example.

````markdown
---
invoice: INV-1042
client: River House
issuer: Sundial Studio
currency: USD
issued: 2026-03-01
due: 2026-03-31
status: sent
taxes: City 2%, State 5.5%
taxMode: exclusive
hourlyRate: 120
paid: 100
---

| Item | Qty | Unit price | Discount | Taxable |
| --- | ---: | ---: | ---: | --- |
| Storyboards | 1.25 days | 640 | 10% | yes |
| Transit | 1 | 32.50 | 0 | no |

```timelog
09:00-11:30 Sound editing
```
````

**Review and export this document** shows the 2.50 billed hours, tax tiers, USD 1,129.00 total and USD 1,029.00 balance. Filter for **Copy** to export HTML, CSV or JSON. Paste HTML into an `.html` file and print from a browser.

## Billing rules

- Use one document per bill. Scalar fields work in YAML front matter or an `invoice` fence. The YAML subset also accepts `items` lists with `description`, `qty`, `price`, `discount` and `taxable`, simple tax mappings, and `payments: [25, 10.50]` in place of `paid`. Use a decimal point and no grouping separators.
- Set `type: estimate` for a quote or `type: credit-note` for a reversal. Negative quantities also work. Set `status: sent` to post a bill. Defaults are draft and USD. A paid status without an explicit payment settles the total.
- Time entries use a same-day 24-hour range, an optional leading ISO date and an optional trailing `@90` rate. A `rate: 90` line affects subsequent entries in that block. Billing uses minutes divided by 60. Displayed hours round separately.
- USD, EUR, GBP, CAD and AUD use two decimal places, JPY and KRW use zero, and KWD, BHD and OMR use three. Decimal strings become integer ratios. Charges, discounts and combined line tax round to the nearest minor unit, with ties away from zero. Additive tax tiers share the result by largest remainder, breaking ties in source order.
- A top-level `subtotalDiscount` or `discount` accepts a fixed amount or percentage. It applies once to the signed subtotal after line discounts. Each line takes a proportional share by largest remainder before tax. The printed discount combines both reductions.
- With `taxMode: inclusive`, unit prices and fixed discounts include tax. The summary reports their pre-tax contributions so `subtotal − discount + tax = total`. JSON represents monetary totals as exact minor-unit strings. The RFC 4180 ledger uses major-unit decimals and prefixes formula-like text with an apostrophe.

## Receivables

**Open receivables dashboard** scans the current project on demand. Set **Receivables folder** to a relative path to narrow it, and **Aging date** to `YYYY-MM-DD` for a fixed reporting day. The default is today. Use an `invoice` or `timelog` fence, an invoice, estimate or credit-note identifier, an explicit bill type, or the combination of ID, client and currency in front matter.

Filter by client, currency or status. Drafts and estimates stay outside receivables. A past-due partial balance appears under overdue. Current balances and those up to 30 days late share the first band. Day 90 is in 61–90 and 90+ starts on day 91. Overpayments and credits stay separate. No exchange rates are applied. Copy the ledger, full report JSON or an aging SVG showing the top eight clients per currency by pre-tax revenue.

The scan uses the current buffer for its saved path and disk contents for other Markdown files. It skips hidden directories and `node_modules`. Unreadable, oversized (over 1 MiB on disk) and malformed bills appear as alerts. Repeated IDs are flagged and included. For projects over 10,000 entries, set a narrower folder.

**Permissions** are `files` for project reads and `clipboard` for explicit copies. No edits, network calls or default shortcuts. Mardo limits clipboard writes to 4 MiB.

## Verification

Run `bash test/verify.sh` in this folder for Node, Apple JSC and `xmllint --noout --nonet`. Run `npm test` for Node alone. The suites include 720 seeded invoices and a 500-invoice, 10,000-line benchmark.
