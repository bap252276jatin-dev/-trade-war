"use strict";
// Organizer export: every dataset as CSV, or all of them as one Excel workbook
// (SpreadsheetML 2003 XML, which Excel opens directly). Team access codes and
// sealed Share/Betray choices are never included.
const game = require("./game");

const iso = (ms) => (ms ? new Date(ms).toISOString() : "");
const json = (v) => (v === undefined || v === null ? "" : JSON.stringify(v));

function sheets(s, ctx, portal) {
  const p = portal.init(s),
    g = game.ensure(s),
    view = portal.view(s, ctx, "admin"),
    name = (id) => s.teams.find((t) => t.id === id)?.name || id,
    out = {};
  out.Teams = [
    ["Team", "Country", "Alliance", "Cash $B", "Commodities $B", "Debt $B", "Net worth $B",
     "Military", "Economy", "Tech", "Diplomacy", "Stability", "Judge", "Summit bonus", "Composite", "Eliminated"],
    ...view.board.map((r) => [
      r.name, r.country, r.alliance, r.treasury, r.holdings, r.liabilities, r.net,
      ...r.scores, r.judge, r.summitBonus, r.composite, r.eliminated ? "yes" : "no",
    ]),
  ];
  const assets = ctx.prices(s).map((a) => a.asset);
  out.Inventory = [
    ["Team", "Country", ...assets],
    ...view.board.map((r) => [r.name, r.country, ...assets.map((a) => r.inventory[a] || 0)]),
  ];
  out.Trades = [
    ["Order", "Time", "Team", "Alliance", "Asset", "Side", "Units", "Price $", "Cost $B", "Status", "Reason"],
    ...s.orders.map((o) => [o.id, iso(o.ts), o.teamName, o.bloc || "", o.asset, o.side, o.qty, o.price, o.cost, o.status, o.undoReason || ""]),
  ];
  out.Requests = [
    ["Request", "Team", "Type", "Status", "Details"],
    ...p.requests.map((q) => [q.id, name(q.team), q.body.type, q.status, json(q.body)]),
  ];
  const w = s.war || { orders: [] };
  out.WarOrders = [
    ["Time", "Team", "Type", "Status", "Target", "Items", "Damage", "Spent $B", "Penalty $B", "Note"],
    ...(w.orders || []).map((o) => [iso(o.at), name(o.team), o.type, o.status, o.target ? name(Number(o.target)) : "", json(o.items), o.damage ?? "", o.spent ?? "", o.penalty ?? "", o.note || ""]),
  ];
  out.RoundActions = [
    ["Time", "Team", "Type", "Status"],
    ...g.orders.map((o) => [iso(o.at), name(o.team), o.type, o.status]),
  ];
  out.Loans = [
    ["Borrower", "Kind", "Lender", "Principal $B", "Balance $B"],
    ...g.loans.map((l) => [name(l.borrower), l.kind, l.lender ? name(l.lender) : "IMF", l.principalCents / 1e11, l.balanceCents / 1e11]),
  ];
  const m = s.summit;
  out.Summit = [
    ["Finalist", "Choice", "Prize points"],
    ...(m && m.result
      ? Object.entries(m.result.choices).map(([id, c]) => [name(Number(id)), c, m.result.awards[id]])
      : [["(not revealed)", "", ""]]),
  ];
  out.News = [["Time", "Headline"], ...p.news.map((n) => [iso(n.at), n.text])];
  out.Audit = [
    ["Time", "Actor", "Action", "Before", "After"],
    ...s.audit.map((a) => [a.at, a.actor, a.action, json(a.before), json(a.after)]),
  ];
  return out;
}

// Spreadsheet programs run text that starts with = + - @ as a formula.
const safe = (v) =>
  typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? "'" + v : v;
const csv = (rows) =>
  "\ufeff" +
  rows
    .map((r) =>
      r.map((v) => '"' + String(safe(v) ?? "").replace(/"/g, '""') + '"').join(","),
    )
    .join("\r\n");

const esc = (v) =>
  String(v).replace(/[&<>"\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c] || "");
function workbook(all) {
  const sheet = ([title, rows]) =>
    `<Worksheet ss:Name="${esc(title.slice(0, 31))}"><Table>` +
    rows
      .map(
        (r) =>
          "<Row>" +
          r
            .map((v) =>
              typeof v === "number" && Number.isFinite(v)
                ? `<Cell><Data ss:Type="Number">${v}</Data></Cell>`
                : `<Cell><Data ss:Type="String">${esc(v ?? "")}</Data></Cell>`,
            )
            .join("") +
          "</Row>",
      )
      .join("") +
    "</Table></Worksheet>";
  return (
    '<?xml version="1.0"?><?mso-application progid="Excel.Sheet"?>' +
    '<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">' +
    Object.entries(all).map(sheet).join("") +
    "</Workbook>"
  );
}

module.exports = { sheets, csv, workbook };
