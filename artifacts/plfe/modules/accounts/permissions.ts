const masters=["chart","party","department","journal"];
const documents=["invoice","bill","payment","entry"];
export const accountsPermissions=[
  ...masters.flatMap(r=>["read","create","update","delete"].map(a=>`accounts.${r}.${a}`)),
  ...documents.flatMap(r=>["read","create","update","delete","post","cancel"].map(a=>`accounts.${r}.${a}`)),
  "accounts.payment.allocate","accounts.settings.read","accounts.settings.update",
  "accounts.outlet.read","accounts.outlet.create","accounts.outlet.update",
  "accounts.event.read","accounts.event.create","accounts.event.update",
  "accounts.booth.read","accounts.booth.create","accounts.booth.update","accounts.booth.invoice","accounts.booth.cancel",
  "accounts.visitor.read","accounts.visitor.create","accounts.visitor.checkin",
  "accounts.tax.read","accounts.tax.create","accounts.tax.update",
  "accounts.opening.manage","accounts.import.create",
  "accounts.cashcount.read","accounts.cashcount.create","accounts.cashcount.post",
  "accounts.intercompany.read","accounts.intercompany.create","accounts.intercompany.post","accounts.intercompany.cancel",
  "accounts.report.read","accounts.approval.approve"
];
export const accountsReadPermissions=[
  "accounts.chart.read","accounts.party.read","accounts.department.read","accounts.journal.read","accounts.outlet.read",
  "accounts.tax.read","accounts.event.read","accounts.booth.read","accounts.visitor.read",
  "accounts.invoice.read","accounts.bill.read","accounts.payment.read","accounts.entry.read","accounts.report.read",
  "accounts.cashcount.read","accounts.intercompany.read"
];
