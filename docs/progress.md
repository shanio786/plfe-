# PLFE progress

## The expo dashboard — 2026-11-30

One expo on one screen: what was sold, earned, spent and collected, and how
many people came. Every figure is read from the records the accountant already
works with, so nothing on it can quietly disagree with the books.

- Money comes from the ledger through profit per expo: income, direct cost,
  profit, margin, and the variance against the budget that was set.
- The floor comes from the bookings: stands, open, held, sold, and the value of
  each.
- Visitors come from the gate: registered, came, still to come, turnout, and a
  breakdown by gate.
- **Billing is the new part.** An expo's money is in the invoices whose lines
  carry its tag. A booth invoice belongs to one expo, and for those the screen
  reports invoiced, collected and still to collect exactly. An invoice that
  mixes two expos cannot have its receipts split without guessing, so its
  billed share is counted and the invoice is **named**, rather than folded into
  a collection figure that would be made up.

### Verified

- Five checks in `tests/event-dashboard.test.ts` pass: an empty expo reporting
  zeroes with no margin rather than a false one; a sold stand part paid reading
  the same as the books, with the budget variance; an invoice carrying two
  expos billed to both and named on each, with no receipt invented for it; the
  gate's visitor figures; and an expo of another company refused.
- Looked at signed in against the local database: the figures match the records
  behind them, and negative variances are shown in brackets as an accountant
  reads them.

## Visitors and the gate — 2026-11-30

The part that runs on the day of an expo. The Lahore expo is 11-13 December,
so this had to exist before anything else in the events module.

- A visitor registers for one expo and gets a ticket like `M2H4-UNRQ`. The
  alphabet leaves out I, O, S and Z because somebody reads it aloud at a door.
- **One phone number is one person.** `lib/phone.ts` turns 03001234567,
  +92 300 1234567, 0092-300-1234567 and 3001234567 into the same stored value,
  and the database refuses a second registration for the same number on the
  same expo. Registering again is not an error: the same ticket comes back.
- At the gate somebody is found by a scanned ticket, a typed ticket in any
  case and with or without the hyphen, a phone number, or a name. A scanner
  types the ticket and presses Enter, so scanning needs no setup at all.
- **An arrival is recorded once.** A second scan does not overwrite the first;
  it reports when and at which gate the person came in. The database enforces
  this, so the day's visitor count is something the owner can rely on.
- A ticket for another expo is refused by name: "That ticket is for X".
- A walk-in is registered and admitted in one action, since they are standing
  at the door, and the banner shows their ticket for the day.
- The screen carries the three numbers that matter — registered, came, still
  to come — plus turnout and a breakdown by gate.

### Verified

- Ten checks in `tests/visitors.test.ts` pass: the four ways of writing a
  number, a ticket issued once, the same person not registered twice, the same
  person allowed on another expo, finding by ticket/number/name, an arrival
  recorded once with the second scan reporting the first, a foreign ticket
  refused, a visitor record that cannot be deleted or re-ticketed or have its
  arrival time rewritten, the day's figures, and a bad number refused before
  anybody is registered.
- Driven signed in against a local database: the gate screen took a walk-in,
  registered and admitted them together, showed the ticket, and moved the
  visitor from "still to come" to "in" with the time.

### Not done

- No QR image yet. The ticket is the payload and a scanner handles it; turning
  it into a picture to send over WhatsApp is the next step, along with the
  public website posting its registrations into this instead of a flat file.

## Booths, bookings and the invoice that raises itself — 2026-11-26

The part that closes the audit's worst finding: an expo that went months without
being entered. Booth income is now invoiced from the booking, so there is no
separate entry for anybody to forget.

- Booth types price the floor by stand type — code, size and rate, per expo. A
  stand takes its type's rate and size unless it is given its own, which is how
  a floor is actually priced: by type, with exceptions.
- **A booth carries no status of its own.** Available, held, sold or withdrawn is
  read from its bookings, so the floor plan and the invoices cannot tell two
  different stories.
- **One stand, one live booking**, enforced by a partial unique index as well as
  by the service, which names the exhibitor already holding it. Selling the same
  stand twice is the mistake that costs an organiser its reputation on the
  morning the expo opens.
- A booking records the rate, the discount and the agreed total, and the
  database derives the total from the other two rather than trusting it. The
  discount can never exceed the rate.
- **Invoicing the booking raises an ordinary sales invoice**: same tax rules,
  same posting boundary, same approvals. It differs only in that it carries the
  expo's tag, names the stand in its description, and that nobody had to
  remember to raise it. An invoiced booking cannot be repriced or deleted, in
  the service or in the database.
- Releasing a stand refuses to leave a live invoice behind for a stand the
  exhibitor no longer holds: the invoice is cancelled first, on its own rules.
- A stand that has been booked keeps its number, because the invoice names it.

### A real bug this found

Tax calculation wrote `eventId: null` into every invoice and bill line. It was
written that way when the events module did not exist, and it would have
silently discarded the expo's tag on every document the sales team raised,
leaving booth income untraceable to its expo. The line now carries the tag it
was given. This is exactly the sort of thing that only shows up when the two
halves are built end to end.

### Verified

- Ten checks in `tests/booths.test.ts` pass against the isolated test database:
  a stand inheriting its type's rate and size and refused without either; the
  floor plan deriving its state and a booth having no status column at all; a
  second hold on the same stand refused by the service with the exhibitor named
  and refused again by the database; a discount above the rate refused;
  invoicing producing a draft invoice tagged with the expo and naming the stand,
  then refused a second time; an invoiced booking refused repricing and deletion
  in both layers; posted booth income reaching profit per expo and the floor
  plan showing the stand sold; a release refused while the invoice is live; and
  a booked stand keeping its number.

### Still to come in events

- The floor plan screen, exhibitor profiles, sponsors, visitor registration and
  gate check-in. This part delivers booths, bookings and the invoice.

## Events: the expo tag — 2026-11-26

The first part of the events module, and the one the accounts core was built to
wait for. An expo is now a record, and the event columns that have sat on every
journal, invoice and bill line since the accounts core finally point at it.

- An event belongs to one company and carries its code, name, city, venue,
  edition, first and last day, status and budget. Its code is permanent, because
  its amounts are filed under it, and so are its dates once it carries posted
  amounts: re-dating an expo would move money between expos without a trace.
- An event moves forward only: planned, selling, running, closed. A closed expo
  is not reopened — a late bill is raised against it as it stands. An expo that
  already carries posted amounts cannot be cancelled, only closed, and a
  cancelled expo stops collecting new amounts.
- Tagging is enforced twice: the service refuses a tag that is not an active
  event of the same company, and the database refuses it again through foreign
  keys on journal lines, invoice lines, bill lines and payments plus a trigger
  that rejects a cancelled event. An event is never deleted.
- **Profit per expo** reads the ledger: income less direct costs for each expo,
  with the margin, the variance against the budget that was set for it, and
  office costs reported separately. Direct costs are the 5000 range; office
  costs live in 6000 and are never tagged, which is what makes an expo's profit
  mean something. Untagged office costs reach no expo at all.
- Two screens: the expo register with its form, and the profit report.

### Verified

- Eight checks in `tests/events.test.ts` pass against the isolated test
  database: an event created with its code uppercased and listed; an event
  refused that ends before it starts and a code refused when changed; income and
  direct costs becoming profit, margin and budget variance while an office cost
  is reported apart; an untagged office cost reaching no expo; another company's
  event refused as a tag; a cancelled event refused new amounts and an event
  with amounts refused cancellation; dates frozen once amounts are posted and a
  closed expo refused reopening; and the database refusing to delete, rename or
  soft-delete an event.
- Signed in against the local database: the expo register and the profit report
  both render, an expo was created through the form itself and appeared in both.
  A page-size bug was found that way and fixed.

### Still to come in events

- Booths and the floor plan, booth bookings that raise their own invoices,
  exhibitors and sponsors, visitor registration and gate check-in. This part
  delivers the expo, its tag and its profit.

## Part 5 — Intercompany, cash counts and reset to zero — 2026-11-25

Built and verified locally in Claude Code rather than in Replit, on PostgreSQL 16
with Node 22 and pnpm. Fourteen new automated checks pass. Part 5 completes the
five-part fresh-start Accounts revision.

- **Intercompany movements.** One service writes both companies' entries inside a
  single transaction, for money paid on another company's behalf, received on its
  behalf, or transferred to it. Each side uses the paired due-from/due-to accounts
  that provisioning already creates, with exactly opposite debits and credits, so
  the two companies' group balances cannot drift apart. Both companies must be
  active, past go-live and unlocked on the date.
- A posted movement is permanently linked to both entries. The database refuses a
  posted row that carries only one side, refuses a company settling with itself,
  requires a written reason of at least ten characters, and makes a posted
  movement and both its entries immutable. Cancelling reverses both sides
  together and needs the cancellation right in both companies.
- Posting writes two companies, so it requires the intercompany posting right in
  both. Without it the request becomes an independent approval in the initiating
  company and neither company's books are touched meanwhile.
- **Group balances report.** For every pair of companies it states what each owes
  the other, computed separately from each company's own books, and says plainly
  whether the two agree, naming any movement that reached one side only. It spans
  companies by nature and is therefore the Owner's.
- **Daily cash count.** One count per cash account per date: counted amount,
  optional notes-and-coins evidence that must add up, the book balance the system
  computes for that date, and the difference. A difference requires a written
  explanation of at least ten characters and posts to the company's cash
  difference account; a count that agrees posts no entry but still takes a number
  from the same gapless series. The book balance is recomputed at posting time and
  the count is refused if it moved since the drawer was counted. A difference
  above the company threshold needs an independent approval, which every company
  now has by default. Bank accounts are reconciled against a statement, not
  counted. The Accounts overview names every drawer that has never been counted.
- Added a cash count differences account to the events chart; the retail chart
  already had one. New companies are provisioned with the cash-difference and
  intercompany approval rules.
- **Reset a company to zero.** An operator command that deletes a company's demo
  documents rather than reversing them, and restarts its number sequences at one,
  so the first real document is number one and the live ledgers open empty. It
  keeps users, roles, chart, outlets, journals, number series, taxes, posting
  settings and approval rules, and keeps the append-only audit log. It refuses any
  database that is not development or test, and refuses a company whose books have
  been declared open. It reports exactly what it removed and warns when another
  company still holds the other half of an intercompany movement.

### Verified

- `tsc --noEmit` passes for the application and shared libraries.
- Fourteen new checks in `tests/part5.test.ts` pass against the isolated
  `_test` database, covering: paired provisioning accounts; both companies
  written together with agreeing group balances; cancellation reversing both
  sides and still agreeing; a transfer refused into a non-cash account; a company
  refused settling with itself; a short reason refused; posting without rights in
  the other company becoming a request that writes nothing; a count that agrees
  numbered with no entry; a second count for the same drawer and date refused; a
  difference refused without an explanation, then approved and posted to the cash
  difference account; a bank account refused as a drawer; never-counted drawers
  named in the overview; a reset leaving zero books, intact setup and numbering
  from one; and the reset refused for opened books and for a non-disposable
  database.

### Screens, and the first signed-in browser pass in this project

- Cash counts, intercompany and group balances each have a screen in the shell
  the rest of Accounts uses. Cash counts lead with the drawers and name every
  one never counted; the count form shows book balance, counted amount and the
  difference together and asks for a reason only when there is one. Intercompany
  leads with the three kinds of movement, each explaining what it does to both
  sets of books. Group balances name whose books each figure comes from.
- Verified signed in, against a local PostgreSQL database with the six companies
  created through the normal service: all three screens render, the count form
  shows a difference and reveals the reason field as the amount is typed, the
  movement form lists the other company own accounts, and group balances show
  fifteen pairs all agreeing. Checked at desktop and tablet width.

### Not done
- `npm run test:phase1` / `test:phase2` and `db:migrate` call `prisma` and
  `tsx` without a shell, which does not resolve on Windows. The underlying
  commands were run directly instead. Two foundation checks also fail on Windows
  for environment reasons unrelated to this work: the Docker Compose allowlist
  check matches on `
` against a CRLF file, and the HTTP journey check.

## Part 4 — Open the books from zero — 2026-11-24

Implemented and automatically verified. Part 5, the final combined check run
and the final signed-in financial browser pass remain outstanding; the new
authenticated screens are not represented as browser-accepted yet.

- Company go-live defaults to the first provisioned financial period and can
  be configured by an authorized Owner/Accountant only before opening capture
  or posting. It must be the first day of an open period. Service and database
  guards reject ordinary documents/direct journals before go-live and prevent
  invalidating earlier drafts or moving an established go-live.
- Added the six ordered opening screens: cash, bank statements, original
  receivables, original payables, retail stock by location, then the remaining
  asset/liability/equity journal. Cash and bank accounts require explicit
  capture, including actual zero; bank overdrafts are supported. No financial
  opening amount is seeded. Events stock requires a written not-applicable
  review; retail requires every active location to be reviewed.
- All opening financial legs have opening-equity far sides. The screen shows
  exact reconciliation and named unmatched balances. Written reviews bind
  source/configuration evidence and earlier reviews. An explicit written
  reopening invalidates later reviews without editing posted records.
- Opening invoices/bills retain actual original references/dates/due dates,
  including overdue balances; their ledger date is go-live. They have their
  own number series and immutable linked sources. These are historical net
  outstanding amounts, not new taxable supplies: no tax, legal zero rate,
  exemption or certificate is invented. Tax notes cannot reconstruct unknown
  historical tax; corrections use independently approved normal reversals.
- Declaration requires six current reviews, no unposted staged amounts or
  pending opening reversals, valid control accounts and exactly zero equity.
  It atomically locks the day before go-live, permanently closes guided writes,
  and rejects concurrent declaration. A pre-declaration reversal uses go-live
  so reconciliation is correct; later reversals use normal open-date controls.
- Added current unpaid-invoice/bill ageing and export from actual original/due
  dates. It explicitly does not reconstruct historical allocations or claim
  unallocated advances/credits as unpaid invoices; those remain in statements.
- CSV/XLSX party import includes province, tax registrations and opening amounts;
  chart extensions preserve hierarchy/type/group rules, including managed
  company/location parents. All rows are validated before creating a review.
  Formula cells, unsafe headers/control characters, macros/external links,
  oversized containers and misleading ZIP expansion sizes are rejected.
  XLSX numeric money is read from original XML digits, not JS floating point.
- Confirmation is user/company/token/expiry/context-bound, explicit, single-use
  and atomic. JSON evidence hashes are canonical across PostgreSQL JSONB key
  ordering. A late rejection rolls back all created masters/staged amounts.
  Imports never post financial documents; nonzero party amounts are queued for
  deliberate opening. The legacy automatic party-opening path is disabled.
- Verification: the full 69-check Accounts run passed 68 and exposed one old
  expectation of 13 number series, now 19 with six opening series. After that
  fixture-only correction, its entire six-check suite passed on a fresh
  database. All eleven new opening/import checks passed, including a final
  focused run after import validation changes. Foundation 24/24, provisioning
  4/4 and the production build passed. No protection was disabled for fixtures.
- Applied the schema only to this application's empty database. Counts remain
  zero users, companies, journal entries, opening records and import previews.
  Private first Owner enrollment remains the operator's action; no password,
  identity, legal tax rate or business amount was invented.
- Application and worker startup were clean. Health and the correct public
  enrollment-status route passed; enrollment remains available/configured.
  The public sign-in screenshot rendered. PostgreSQL test guard rejections are
  expected negative-test evidence, not application/worker startup failures.
- Committed Part 4 as `38b4b4b92ac9f7bb78e56e56071780f63763980c`,
  pushed successfully, and verified an exact remote `refs/heads/main` SHA match
  before starting Part 5. This confirmation is committed separately.

## Part 3 — Payment controls — 2026-11-24

Implemented and automatically verified. Parts 4–5, the final combined check run
and the single final signed-in financial browser pass remain outstanding.

- Payment save/edit/post checks serialize with company ledger writes and compare
  exact decimal amounts for the same company and party across both directions
  and methods, within seven calendar days inclusive. Cancelled documents and
  archived drafts are excluded; the document itself is excluded.
- A blocked response lists existing numbers/dates and distinct full-UUID draft
  references. The screen requires a deliberate unchecked confirmation and a
  written reason of at least ten characters. Nothing is saved by the warning.
  Signed, short-lived reviews bind the actor, company, document, operation,
  material fields/allocations and exact matching-document evidence. Changed,
  raced, expired or tampered reviews produce a fresh blocked warning.
- Confirmed evidence, note, confirmer and time are stored and audited, and shown
  in payment detail. Posting rechecks the evidence. Confirmation precedes an
  approval request so it pins the right version; a later changed duplicate set
  blocks approval execution and requires withdrawal/review/resubmission, not
  an approver's silent override. Allocation/remaining-balance checks still run
  transactionally; failed allocation rolls back the new document and consent.
- Parties have an explicit legal-company link, selected from session companies.
  Payments to the current company are rejected on save and post by that link
  or matching non-empty normalized NTN/STRN, never by name alone. Once used on
  posted/cancelled invoices, bills, payments or posted ledger lines, an existing
  link cannot be replaced/cleared, including through direct database updates.
  Deactivation/archive retains the link.
- Transfer vouchers require exactly two distinct, active company-owned cash or
  bank posting accounts, one equal positive debit/credit and no party. Both
  bank/bank and cash/cash are supported. Save and post enforce this; manual
  vouchers consisting solely of cash/bank movements direct the user to Transfer.
  Existing permission, approval, calendar, lock and numbering paths remain.
- Verification: the existing 48 Accounts checks passed; all 10 new payment
  regression checks passed. The fresh combined run initially rejected a test
  fixture that incorrectly tagged a bank line with a party; the fixture was
  corrected to use the receivable line and the complete payment suite passed
  on focused rerun, without relaxing the posting guard. Coverage includes
  concurrent saves/retries, both seven-day edges, exact decimals, warning/no
  writes, token tampering/expiry/actor binding, stale payload/set/post/approval,
  rollback on over-allocation, self-payment identity, permanent identity links,
  immutable posted confirmation, and transfer save/post revalidation.
- `npm run build` passed. The new migration was applied to this application's
  own database. Web and worker restarted cleanly; health and enrollment-status
  requests passed, and the public sign-in screenshot rendered. Actual business
  database counts remain zero users/companies/tax rates/journal entries.
  First Owner enrollment remains a private operator action, not a coding
  blocker. No secret or business opening amount was generated.
- Committed Part 3 as `01ecfa1c3dca2ea686f552f2a52d2c85d6e5daf0`,
  pushed successfully, and verified an exact `refs/heads/main` remote SHA match
  before starting Part 4. This progress confirmation is committed separately.

## Part 2 — Tax — 2026-11-24

Implemented and automatically verified. The single final financial browser
pass remains scheduled after all five parts; this is not a claim that Parts
3–5 or the whole revision are complete.

- Added company-owned Tax settings with read/create/update permissions,
  effective-dated versions, explicit company defaults and account defaults.
  PostgreSQL excludes overlapping active family/default ranges. Authorities
  are FBR and the specified PRA/Punjab, SRB/Sindh, KPRA/Khyber Pakhtunkhwa and
  BRA/Balochistan pairs; no Islamabad authority or legal rate was invented.
- Accounts default to the effective version of their configured tax family,
  otherwise applicable company federal tax, otherwise the party's provincial
  default. Missing configuration, missing required province, inactive/expired
  versions and incompatible applicability fail explicitly.
- Invoice/bill editors have separate sales/input tax and withholding choices,
  non-writing server previews, line tax evidence, document override reasons,
  explicit party exemption/zero-rating reason/certificate fields, and clearly
  labelled gross versus net receivable/payable. Lists and allocations use net
  balances after withholding, not gross sales tax totals.
- Stored six-decimal percentages, four-decimal line amounts, selected/default
  snapshots and party evidence. Posting revalidates saved draft evidence and
  requires review/resave after configuration changes; it does not rewrite
  historical amounts. Used versions cannot change financial terms or be
  deleted. A used range can close only without excluding posted originals;
  a closed used range cannot be extended/reopened, even after deactivation.
- Sales tax credits output tax; purchases debit input tax. Customer withholding
  debits advance income tax and reduces receivable, separately from sales tax.
  Explicit supplier withholding credits its payable account. All associated
  rows retain each source line's department/outlet tags; Event remains reserved.
- Credit/debit notes identify original lines, use original snapshots and
  proportional amounts, enforce cumulative quantity/basis/tax/withholding
  limits under the ledger lock, and consume final rounding residuals exactly.
  Concurrent notes cannot over-credit or leave allocated-number fragments.
  Historical notes still use the original version after its retirement.
- Added Tax summary and spreadsheet export, separating output/input and customer/
  supplier withholding, grouped by frozen version and authority. Original,
  note and cancellation signs follow the actual posting/reversal dates,
  including reversals in later periods.
- **76 checks passed:** foundation **24/24**, Accounts **48/48** (the previous
  35 plus 13 tax regressions), provisioning **4/4**. The optimized production
  build passed. Tax regressions cover permissions/isolation, exact decimals,
  default precedence, reasons/certificates, retail input tax, both withholdings,
  both note directions, concurrency, atomic rollback, immutable history,
  effective versions, net allocation limits, later-period reversal and export.
  Synthetic tax fixtures use normal services and explicit test-only evidence
  in guarded disposable databases, never financial-rule bypasses.
- Applied the tested tax migrations to this application's local database.
  Before/after initialization checks found **0 users, 0 companies, 0 tax rates
  and 0 journal entries**. Only schema/global permissions were initialized.
  Authorized private Owner enrollment remains available/configured; no
  credentials, business opening amounts or legal tax rates were generated.
- Restarted the application/worker and checked clean startup and health. The
  public preview renders Sign in; its unsigned session request is correctly
  unauthorized. Signed-in tax journeys remain explicitly queued for the final
  disposable-books browser pass.

### Revision delivery

- Code commit: `0b8b5469de37494601a06b3cce18aa8d5065f2e5` —
  `Add effective-dated tax, document snapshots, posting and reporting`.
- `git push origin HEAD:main` succeeded; `git ls-remote origin refs/heads/main`
  returned that exact SHA, matching local HEAD. This progress-record follow-up
  is pushed separately after recording that successful verification.
- No deployment is included. Parts 3–5 remain; the next authorized part is
  payment controls. A failed push must stop further part work.

## Pre-Tax additions — 2026-11-24

The latest attachment adds data-driven outlets and a consistent professional
accounting interface before Part 2. It supersedes the earlier fixed showroom
names/count; operators choose actual outlet records for any company. No full POS
or inventory application is authorized.

### Verified and pushed

- Code/configuration/tests commit:
  `ed9137c9ff5492b2e5758dabb8eadafa8839635c`
  — `Add data-driven outlets and professional Accounts interface`.
- `git push origin HEAD:main` succeeded. A subsequent
  `git ls-remote origin refs/heads/main` returned that exact revision, matching
  local HEAD. This records the verified code push, not a production deployment.
- This progress-record follow-up is pushed separately after recording the
  successful code revision; the temporary isolated browser server was stopped.

- Added company-owned outlet records, permission-checked back-office services and
  list/detail/export support. Creation atomically allocates linked POS cash and
  inventory accounts under their parents, with locked next-free-number allocation
  and safe retries. Database protections retain account numbers, classifications
  and outlet links. Deactivation disables future use without deleting history;
  ordinary controlled reversals retain original outlet tags.
- Removed literal outlet names/counts and cash/inventory children from the chart
  templates and company bootstrap. All business types have the required parent
  groups, but outlet-specific accounts exist only after an outlet is created.
- Added company-composite outlet foreign keys on accounts, journal lines,
  invoice lines, bill lines and payments. Save/post checks reject cross-company,
  inactive and mismatched account/outlet references; event tags remain unavailable.
- Added eight service/database regression tests covering named third outlets,
  concurrent creation/retries, permanent numbers, permissions/isolation,
  transactional rollback, posted tag propagation and safe deactivation/reversal.
  All eight passed, including raw database rejection of cross-company outlet
  references on every draft document/line source table.
- Foundation **24/24**, accounting (including outlet, presentation and the new
  payment-list regression) **35/35**, and provisioning **4/4** checks passed
  (**63 checks**). The optimized production build passed after the final tablet
  and payment-filter fixes. No financial protections were relaxed.
- All fourteen signed-in Accounts screens were viewed at **1440×900** and
  **1024×768** in disposable books. Invoice/bill/payment/voucher editors fit tablet
  width; invoice/voucher editors also fit **768×1024** portrait. The first pass
  found clipped important columns on some tablet lists; the sidebar now becomes
  a drawer below 1280px, overview stacks, and table padding/names are compact.
  Focused confirmation passed: no document/table horizontal overflow and no
  clipped important columns/totals on the affected 1024px lists. The Companies
  table also fits at 1440px with Active/actions visible.
- Fixed a real payment-list bug identified from the browser's empty-state
  observation: the sort `direction` had also been interpreted as the payment
  direction filter. The list now uses a separate `paymentDirection` filter and
  has regression coverage for all/receipts/payments/export without hidden records.
- First signed-in browser steps passed in isolated books: actual seventh-company
  screen created Retail/December-close company with January–December year, twelve
  periods, HQ, eleven roles, approvals/settings/numbering and twelve reciprocal
  children. All seven companies had 84 linked group accounts with no missing
  pairs or self-links. The screen created WEST/EAST/NORTH outlets and their six
  correctly linked accounts; keyboard new/save/close and field validation passed.
  A shared Zod edit-form crash was found, fixed and browser-confirmed. NORTH
  renamed/deactivated successfully with both account identities/codes retained
  and no deleted rows. Outlet auto-fill and non-overwrite warnings passed.
  No second full browser pass was started; targeted fixes reuse the same tester.
- Browser confirmed the payment fix: **5 payments, Rs 95,000.00** overall;
  **3 receipts, Rs 75,000.00**; **2 outgoing, Rs 20,000.00**. Ascending/descending
  amount sorting retained rows/totals, and exports preserve separate sort/filter
  parameters. No uncaught exception or failed network call remained in this
  final focused check.

| Accounts screen | Desktop 1440×900 | Tablet 1024×768 |
| --- | --- | --- |
| Financial summary | Pass | Pass after stacking fix |
| Chart of accounts | Pass, sortable | Pass |
| Parties | Pass | Pass after fit fix |
| Departments | Pass | Pass |
| Journals | Pass | Pass |
| Outlets | Pass | Pass |
| Invoices / credit notes | Pass | Pass after fit fix |
| Bills / debit notes | Pass | Pass after fit fix |
| Receipts / payments | Pass layout; populated data checked in follow-up | Pass with all five real test rows, filtering/sorting |
| Vouchers | Pass | Pass after fit fix |
| Trial balance | Pass, balanced | Pass |
| General ledger | Pass | Pass |
| Party ledger | Pass, selected test customer | Pass |
| Posting settings | Pass | Pass |

The screen journey created no financial document in the new company; the
disposable database retained exactly forty posted fixture entries (twenty in each
of two test companies), unchanged through the UI checks. Test credentials were
generated privately, never printed, and their temporary file was deleted.
Screenshots of the initial inspection are ignored outputs under
`generated-artifacts/accounts-ui-browser-test/`; final fit screenshots are also
recorded in the browser test evidence, not committed as application assets.

Non-blocking observations: an edited master returns to its parent detail dialog;
native date widgets follow the browser locale, while application table/detail
dates consistently use DD-MM-YYYY and document values remain ISO dates. No new
print route was claimed. No custom date widget, POS module or full inventory
workflow was introduced.

No new Owner identity or business opening balance was invented. The secure
enrollment form is configured and available for the actual operator's private
choice of credentials. Disposable browser-test identities belong only in isolated
`_test` databases, never in the application's own books.

The application's own database was checked again after the browser work:
**0 users, 0 companies, 0 journal entries**. Only the outlet schema migration
was applied there. The PLFE application and foundation worker are running;
preview health is `{"status":"ok"}` and enrollment is available/configured.
The unrelated old API/Canvas scaffold workflows remain outside this work.

## Five-part fresh-start Accounts revision — 2026-11-24

This supersedes the old missing-original-database blocker below. The operator
authorized only this application's own empty database, without any restore,
external connection or Odoo import.

### Part 1 — implemented; operator enrollment and screen acceptance outstanding

- Added an operator-gated `/enroll` flow. A private, random, app-only enrollment
  credential is required; the operator supplies their own name/email/password.
  Five failed attempts lock enrollment for fifteen minutes. A global identity
  lock serializes enrollment; Owner creation and six-company configuration commit
  together. Enrollment permanently closes afterward. Seeds cannot create/reset
  credentials or add an initial Owner on rerun.
- Added data-owned business types (initial Events/Retail templates), with a
  back-office selection. Business/chart behavior no longer branches on company
  codes. The six names/codes remain initial configuration only.
- Creating a company through the existing screen's service now transactionally
  creates Head Office, roles/grants, the first year/twelve periods, numbering,
  approval defaults, posting settings and business-type chart. The newer outlet
  addition above supersedes the earlier fixed-showroom initialization.
  The screen displays the year-END month while submitting the
  following stored year-start month. Type/calendar/currency changes after
  provisioning require controlled conversion rather than silently changing books.
- Delegated company creators require an explicit grant in their source company
  and receive no stronger access in the new company than they held there.
- Group accounts explicitly reference counterparties. A provisioning lock,
  parent locks and database uniqueness prevent duplicate allocations. Both sides
  are created together against active companies; allocated codes/links and
  classifications cannot be changed or deleted, even if unused. Deactivation
  retains all links/numbers. Child numbering is not based on company codes or
  list positions and can extend beyond single-digit suffixes.
- Added four disposable-database regression cases covering gated/concurrent
  enrollment, six complete setups, seventh-company service creation, duplicate
  requests, repeat-safe linking, permanent codes, deactivation, Events/Retail
  behavior, delegated authorization and transactional rollback. First run passed
  **4/4**. Existing suites passed **24/24 foundation** and **22/22 accounting**;
  the optimized production build passed. After the final guards and app-only
  enrollment environment changes, reran all three suites on two newly created
  isolated databases: **4/4**, **24/24** and **22/22** passed again.
- Applied the migration only to this application's own empty local database.
  Rebuilt and restarted the PLFE web server and foundation worker once after the
  changes. Both start cleanly. Preview health returns `{"status":"ok"}` and the
  enrollment endpoint correctly returns available but not configured. A screenshot
  confirmed the enrollment setup-gate page, not authenticated company-screen
  acceptance. The old unrelated API/Canvas scaffolds remain outside this work.
- The application's own `plfe` database was read-only checked: **0 users,
  0 companies, 0 journal entries**. No business data, fabricated opening amounts,
  substitute Owner identity or default password was initialized.

### Half-done / not yet verified

- `BOOTSTRAP_ENROLLMENT_TOKEN` has now been supplied securely and enrollment is
  configured. The operator has not yet completed enrollment with their own
  identity/password. No substitute identity was invented in the actual database.
  Seventh-company screen acceptance is being checked separately in disposable
  browser books; the full five-part financial browser acceptance remains pending.
- Parts 2–5 are **not implemented by this revision yet**. Tax, new payment
  controls, guided opening/imports, intercompany posting/cash counts/reset and
  their requested acceptance coverage remain outstanding.
- Part 1 implementation was committed as
  `a5c25f93fb8dc097b2a3001a3349f3f8de7cb93f` and successfully pushed to
  `origin/main`. `git ls-remote origin refs/heads/main` matched that full local
  revision. This records the code checkpoint, not completion of Part 1's
  outstanding operator/screen acceptance or the overall five-part task.

### Next, in authorized order

1. Finish Part 1 operator enrollment and actual-screen acceptance using the
   private enrollment flow; never share the login password in chat/logs.
2. Continue Tax, then payment controls, guided opening/imports and Part 5.
3. Commit/push each part with honest progress; finish all regression coverage,
   one final disposable-data browser pass, clean app/worker startup and handover.

## Current Phase 2 correction — 2026-11-24

### Implemented and verified

- Added repeat-safe six-company initialization: PLFE, SE, LPE, LEV, PFE and
  Zahra Home. The existing `ZAHRA-HOME` code is preserved (`ZH` is shorthand).
  Initialization preserves existing users, password hashes and memberships.
  Each company has its own roles, Head Office, year/twelve periods, numbering,
  approval defaults, accounting settings and chart; Zahra has two showrooms.
- Added separate agreed Events and Retail templates, stable group-company
  due-from/to children, separate cash/bank/location accounts, retained earnings
  at 3900 and opening-balance equity at 3990. Group accounts remain non-posting.
- Added the explicit Owner-only `--correct-demo-chart` maintenance operation.
  It refuses non-TEST-P2 financial history and opening balances, preserves
  immutable entries/lines, cancels sources and posts linked reversals through
  shared services, and retains zero-balance inactive legacy chart rows.
  Number counters, normal approval defaults and database protections stay intact.
  The narrow demo-calendar correction refuses locked/closed or multi-year books.
- Kept replacement demos behind the separate `--demo` option. They use the
  correct chart for each original company; the four new companies receive no
  demo documents during ordinary initialization or demo reseeding.
- Added optional nullable province, database/service validation, create/edit
  selection with None to clear, list/detail display and Excel export. Existing
  records are not backfilled. No tax rules, POS workflow or Phase 3 work started.
- Installed the existing standalone npm dependencies without stack changes.
  Prisma generation/type checking and the optimized production build passed.
- Ran both complete automated suites on a newly created isolated
  `plfe_correction_test` database: **24/24 Phase 1** and **22/22 Phase 2** checks
  passed. The six added correction tests cover preserved identities/memberships,
  immutable originals, sequence preservation, six calendars/setups, repeat-safe
  seeding, chart structure, province persistence/clearing/export, real-data
  refusal, Owner enforcement and lock-date rollback.
- Both reconstructed legacy-company fixtures balance after correction and
  twenty replacement postings each: **PLFE debit/credit PKR 3,818,900.0000**;
  **ZAHRA-HOME debit/credit PKR 3,818,900.0000**. These are isolated test
  results, not a claim that the unavailable original books have been converted.
- Created the missing local PostgreSQL cluster and applied the four committed
  schema migrations to its empty `plfe` database. The web server and cleanup
  worker start cleanly. The sign-in page was visually verified; authenticated
  party screens were not browser-verified. Foundation HTTP authentication,
  company-scope and session checks passed against isolated test identities.

### Blocked / not done

- The GitHub import did not include the original local PostgreSQL files or the
  original Owner/company data. The configured local `plfe` database is newly
  initialized and empty of business identities/data; it is **not** the earlier
  seeded development database. No replacement Owner credential was invented,
  and no existing user's credential or membership was changed.
- Therefore applying the six-company/chart correction and reseeding to the
  user's actual original two companies remains blocked until their database
  is restored or connected. No production or original-data trial balance has
  been claimed as verified.
- This progress update precedes the correction commit/push; the final handover
  reports the actual GitHub push outcome.

### Next within authorized scope

1. Restore/connect the original database without replacing its identities.
2. Apply committed migrations, then explicitly run
   `npm run db:seed:accounts -- --correct-demo-chart --demo`.
3. Confirm all six setups and both original-company trial balances against that
   database, and finish signed-in party-screen acceptance.
4. Stop within Phase 2. Phase 3 and VPS deployment remain unauthorized/deferred.

## Historical progress before the import

## Done

- **Phase 1 complete:** the user manually tested the foundation and confirmed it
  passes. VPS deployment is no longer a Phase 1 acceptance gate.

- Phase 1 foundation implemented in Next.js 15, TypeScript and PostgreSQL 16,
  using Prisma migrations and portable npm commands.
- Company and branch administration; global users and Owners; company-specific
  roles, permissions and memberships.
- Opaque hashed sessions, password policy and forced initial password change.
- Financial years and periods, transaction-safe numbering, approval rules and
  the Phase 1 branch-deactivation approval flow.
- Protected private-disk attachments, company-scoped Excel exports and audit logs.
- Initialized PLFE and ZAHRA HOME, each with eleven roles, a Head Office, one
  financial year with twelve periods, approval defaults and invoice numbering.
- Initialized one active Owner and confirmed the first-login password change
  was completed.
- Production build, standard `npm start`, worker startup and database health checks
  passed locally. All twenty-four automated checks passed, including an isolated
  production HTTP authentication/profile/session journey.
- Added Docker Compose, Nginx templates, deployment and backup guidance, the
  schema diagram and the Phase 1 acceptance checklist in `docs/setup.md`.
- Documented the requirement to update this file, commit clearly and push to
  GitHub after each completed step. Environment files and private credentials
  are excluded from version control; only placeholder `.env.example` files belong
  in Git.
- Configured `origin` for `https://github.com/shanio786/plfe-`, targeting `main`,
  without replacing the workspace backup remote. The GitHub repository is public;
  only source code, documentation and non-secret example configuration belong there.
- Completed the in-workspace pre-deployment review and fixed approval bypasses,
  delegated account takeover, concurrent audit snapshots and runtime credential
  exposure. See `docs/phase1-review.md` for evidence and remaining gates.
- Patched dependency findings while retaining the agreed stack. The follow-up
  dependency scan reported zero findings. Static analysis's dummy bcrypt-hash
  match was reviewed as a false positive; the privacy scan reported no findings.
- Added the operator-only maintenance environment and Compose profile, and
  updated deployment commands to build the migration image before use.
- Fixed workspace-linked npm lock entries and added isolated lock generation.
  A clean source copy with no pnpm modules passed `npm ci`, `npm run build`,
  `npm start` and database health checks. The final dependency scan remained clear.
- Matched the form resolver to patched Zod 4 and added a shared-form regression
  covering both invalid field errors and valid submissions.
- **Phase 2 step 1 complete:** added the Accounts-only migration (thirteen new
  tables), accounting departments and nullable event/outlet/department ledger
  tags. Company-composite foreign keys protect accounting references.
- PostgreSQL now has initially deferred parent/line balance constraint triggers,
  posted-entry/line protection, exact reversal matching and posted-document
  protection. Prisma validation/generation and migration deployment passed on
  both local development and isolated test databases; deferred-trigger metadata
  and the three dimension columns were verified.
- **Phase 2 step 2 complete:** implemented the shared `/lib/posting` boundary,
  draft/post/reversal workflows, permission-checked company-scoped services,
  transaction-safe numbering, allocation/advance handling and audit snapshots.
- Added accounting master/settings services, first-install chart initialization,
  company provisioning integration and Phase 2 permission templates. Financial
  approvals execute in the existing approval transaction; posted source documents
  retain their originals and link their reversals.
- Added the accounting API, scoped document attachments/exports, SQL trial balance,
  general/account/party ledgers and posted-entry overview. High-value net cash/bank
  outflows through vouchers use the payment approval rule too. Application and
  shared-library type checks passed; automated runtime checks are recorded in
  Phase 2 step 5 below.
- **Phase 2 step 3 complete:** added the Accounts workspace in the accepted shared
  shell, with chart/party/department/journal management, invoices/credit notes,
  bills/debit notes, receipts/payments and advance allocation, manual vouchers,
  company posting mappings, trial balance and ledgers.
- The Accounts screens reuse the Phase 1 table/forms, keep money as decimal
  strings, support source/reversal drill-through and scoped attachments, and
  show independent-approval requests without pretending they have executed.
  Static integration passed; signed-in browser acceptance remains unverified below.
- **Phase 2 step 4 complete:** initialized both companies from the same thirty-seven
  account expo template, with five journals, three departments, thirteen number
  series and independent posting mappings. Existing credentials were not changed.
- Added an explicit `--demo` seed, separate from ordinary initialization/startup.
  Both PLFE and ZAHRA HOME now have twenty clearly marked `TEST-P2` mixed posted
  documents, including notes, partial payments, an advance application, vouchers
  and an expense with a private attached test bill. Both trial balances agree;
  automated cancellation/reversal acceptance passed in step 5.
- **Phase 2 step 5 complete:** sixteen automated accounting tests pass against
  the isolated `plfe_test` database; all twenty-four Phase 1 regression tests
  pass, and the optimized production build succeeds. Tests cover the Build-order
  books, database-enforced commit-time balance, no-repeat numbers, company
  isolation, allocation/advance handling and independent invoice reversal.
- Added a dedicated `npm run test:phase2` guard that refuses non-`_test`
  databases. No Owner password or real credential was used or reset.
- **Phase 2 step 6 complete:** documented module responsibilities, phase limits,
  seed safety, automated and manual acceptance, and the root test command in
  `docs/modules.md` and `docs/phase2-acceptance.md`.
- Phase 2 implementation steps 1–6 are complete and pushed to GitHub. The final
  browser view remained at sign-in; signed-in screens were not browser-verified
  because the available automated-browser testing service was unavailable.

## Half-done

The historical Phase 2 implementation below predates this import. The current
correction and missing-original-database blocker are recorded above. Signed-in
browser acceptance remains unverified, not a passed test.

## Deferred to Phase 9

- VPS configuration/deployment, server details, HTTPS, operational backups and
  on-server acceptance. Keep Docker and standard npm operation portable meanwhile;
  do not request server details before Phase 9.
- The separate external pre-deployment Claude Code sign-off remains pending; it
  is not represented as completed by the in-workspace review.

## Next

1. Stop here. Wait for authorization before starting Phase 3.

## Workflow for each completed step

1. Record the actual outcome here under Done, Half-done and Next. Do not list
   unverified work as completed.
2. Check the staged changes for environment files, secrets, private keys, uploaded
   business data and generated build outputs. Never commit or push them.
3. Commit the completed step with a clear message.
4. Push to `origin` (`https://github.com/shanio786/plfe-`) and verify that its
   `main` commit matches the local commit before reporting success.
   If blocked, keep the local commit and report the exact outstanding requirement.
