"use strict";
// Round 6 War Room: weapons catalogue, purchases, deployment, attacks and elimination.
// Every function here runs on the transaction draft, so one failure rolls back everything.
// This module never requires portal.js (portal requires it); portal passes in `ctx`:
//   ctx.rows(s)  ranked team rows, ctx.news(s, text)  publishes a bulletin,
//   ctx.countries  [[name, flag, role, scores], ...]
const crypto = require("crypto");
const game = require("./game");

const UNIT = 1e11; // cents in one billion dollars (same unit as game.js and portal.js)

// name, branch, acquisition $B, deployment $B, attack points, defense points
const CATALOGUE = [
  ["Heavy Bomber", "Air", 14, 5, 100, 0],
  ["Stealth Strike", "Air", 7, 2, 55, 0],
  ["Missile Shield", "Air", 12, 0, 0, 85],
  ["Carrier Strike", "Naval", 16, 4, 110, 0],
  ["Attack Submarine", "Naval", 9, 3, 65, 0],
  ["Missile Destroyer", "Naval", 13, 0, 0, 95],
  ["Armored Spearhead", "Army", 10, 3, 75, 0],
  ["Mechanized Assault", "Army", 5, 2, 40, 0],
  ["Fortified Perimeter", "Army", 9, 0, 0, 70],
  ["Nuclear Strike", "Strategic", 350, 100, 500, 0],
].map(([name, branch, acquire, deploy, attack, defense]) => ({
  name,
  branch,
  acquire,
  deploy,
  attack,
  defense,
}));
const BY_NAME = new Map(CATALOGUE.map((w) => [w.name, w]));
const NUKE = "Nuclear Strike";
const TYPES = ["wbuy", "wdeploy", "wattack"];
const MAX_LINE_QTY = 50; // per weapon per order
const MAX_LINES = 20;

function need(ok, msg) {
  if (!ok) throw Object.assign(new Error(msg), { status: 400 });
}

function init(s) {
  const w = (s.war ??= {});
  w.settings = { entrants: 6, penalty: 15, defeatsToEnd: 3, ...w.settings };
  w.started ??= false; // admin has locked the entrant list and opened the war
  w.open ??= false; // admin pause switch
  w.ended ??= false;
  w.entrants ??= []; // team ids allowed to fight (top N when the war started)
  w.fleets ??= {}; // id -> { owned: {weapon: n}, deployed: {weapon: n} }
  w.damage ??= {}; // id -> total attack points absorbed so far
  w.defeated ??= []; // team ids, in order of defeat
  w.orders ??= []; // every submitted war order, accepted or not
  w.log ??= []; // public bulletins: { at, text }
  return w;
}
const fleet = (w, id) =>
  (w.fleets[id] ??= { owned: {}, deployed: {} });
// Read-only lookup for views (never creates state).
const peek = (w, id) => w.fleets[id] || { owned: {}, deployed: {} };

// ---- Aggregates (the only numbers other teams and the display ever see) ----
function attackPower(f) {
  return Object.entries(f.deployed).reduce(
    (n, [k, q]) => n + q * BY_NAME.get(k).attack,
    0,
  );
}
function defensePower(w, id) {
  const f = peek(w, id);
  const total = Object.entries(f.deployed).reduce(
    (n, [k, q]) => n + q * BY_NAME.get(k).defense,
    0,
  );
  return Math.max(0, total - (w.damage[id] || 0));
}

// Strict validation of a cart: [{ item, qty }]. Returns { lines } or { status }.
function readItems(items) {
  if (!Array.isArray(items) || !items.length || items.length > MAX_LINES)
    return { status: "BAD QTY" };
  const lines = [];
  for (const x of items) {
    if (!x || typeof x.item !== "string" || !BY_NAME.has(x.item))
      return { status: "BAD ITEM" };
    const qty = Number(x.qty);
    if (!Number.isInteger(qty) || qty < 1 || qty > MAX_LINE_QTY)
      return { status: "BAD QTY" };
    lines.push({ item: x.item, qty });
  }
  return { lines };
}
const mergeLines = (lines) => {
  const m = new Map();
  for (const l of lines) m.set(l.item, (m.get(l.item) || 0) + l.qty);
  return [...m].map(([item, qty]) => ({ item, qty }));
};

function addCash(t, cents) {
  const next = game.treasury(t) + cents;
  need(Number.isSafeInteger(next), "Balance limit");
  t.cashDeltaCents = (t.cashDeltaCents || 0) + cents;
}

function warOpen(s, t) {
  const w = init(s),
    p = s.portal || {};
  return (
    w.started &&
    w.open &&
    !w.ended &&
    (t.modeOverride || p.mode) === "War Phase" &&
    !p.freezeArms
  );
}

// ---- Team orders: wbuy, wdeploy, wattack ----
function act(s, t, b, ctx) {
  const w = init(s),
    type = b.type,
    result = {
      id: crypto.randomUUID(),
      team: t.id,
      type,
      status: "ACCEPTED",
      at: Date.now(),
    };
  const finish = (status, extra = {}) => {
    Object.assign(result, extra, { status });
    w.orders.push({ ...result, items: b.items, target: b.target });
    return result;
  };
  if (!TYPES.includes(type)) return finish("UNKNOWN ACTION");
  if (!warOpen(s, t)) return finish("ROUND CLOSED");
  if (t.eliminated || !w.entrants.includes(t.id) || w.defeated.includes(t.id))
    return finish("NOT ELIGIBLE");
  const read = readItems(b.items);
  if (!read.lines) return finish(read.status);
  const lines = read.lines,
    f = fleet(w, t.id);
  // The nuclear ban follows the team's IMF loans + grants (see portal.js).
  if (lines.some((l) => l.item === NUKE) && t.nukesBanned)
    return finish("NUKES BANNED");

  if (type === "wbuy") {
    const cost = (ls) =>
      ls.reduce((n, l) => n + l.qty * BY_NAME.get(l.item).acquire, 0) * UNIT;
    let kept = lines.map((l) => ({ ...l })),
      funds = game.treasury(t),
      penalty = 0;
    const removed = {};
    if (cost(kept) > funds) {
      // Over budget: $15B penalty (never more than the team holds), then the
      // last-added units come off one by one until the rest is affordable.
      penalty = Math.min(w.settings.penalty * UNIT, Math.max(0, funds));
      addCash(t, -penalty);
      funds -= penalty;
      while (kept.length && cost(kept) > funds) {
        const last = kept[kept.length - 1];
        removed[last.item] = (removed[last.item] || 0) + 1;
        if (--last.qty === 0) kept.pop();
      }
    }
    kept = mergeLines(kept);
    addCash(t, -cost(kept));
    for (const l of kept) f.owned[l.item] = (f.owned[l.item] || 0) + l.qty;
    const note = penalty
      ? "Over budget: $" +
        penalty / UNIT +
        "B penalty. " +
        (Object.keys(removed).length
          ? "Removed " +
            Object.entries(removed)
              .map(([k, n]) => n + " × " + k)
              .join(", ") +
            "."
          : "")
      : "";
    return finish("ACCEPTED", {
      spent: cost(kept) / UNIT,
      penalty: penalty / UNIT,
      removed,
      bought: kept,
      note,
    });
  }

  const merged = mergeLines(lines);
  if (type === "wdeploy") {
    for (const l of merged)
      if ((f.owned[l.item] || 0) - (f.deployed[l.item] || 0) < l.qty)
        return finish("NO HOLDINGS");
    const cost =
      merged.reduce((n, l) => n + l.qty * BY_NAME.get(l.item).deploy, 0) * UNIT;
    if (cost > game.treasury(t)) return finish("NO FUNDS");
    addCash(t, -cost);
    for (const l of merged)
      f.deployed[l.item] = (f.deployed[l.item] || 0) + l.qty;
    return finish("ACCEPTED", { spent: cost / UNIT });
  }

  // wattack: only deployed attack units can be launched, and each is used up.
  const target = s.teams.find((x) => x.id === Number(b.target));
  if (
    !target ||
    target.id === t.id ||
    !w.entrants.includes(target.id) ||
    w.defeated.includes(target.id) ||
    (t.alliance && target.alliance === t.alliance)
  )
    return finish("BAD COUNTERPARTY");
  if (merged.some((l) => BY_NAME.get(l.item).attack === 0))
    return finish("BAD ITEM");
  for (const l of merged)
    if ((f.deployed[l.item] || 0) < l.qty) return finish("NO HOLDINGS");
  const damage = merged.reduce(
    (n, l) => n + l.qty * BY_NAME.get(l.item).attack,
    0,
  );
  for (const l of merged) {
    f.deployed[l.item] -= l.qty;
    f.owned[l.item] -= l.qty;
  }
  w.damage[target.id] = (w.damage[target.id] || 0) + damage;
  const label = (x) =>
    ctx.countries.find((c) => c[0] === x.country)?.[0] || x.name;
  let text = label(t) + " struck " + label(target) + " for " + damage + ".";
  const remaining = defensePower(w, target.id);
  let defeated = false;
  if (remaining <= 0) {
    // Defense at zero means eliminated.
    defeated = true;
    w.defeated.push(target.id);
    target.eliminated = true;
    text += " " + label(target) + " is defeated.";
  }
  w.log.unshift({ at: Date.now(), text });
  w.log.length = Math.min(w.log.length, 30);
  ctx.news(s, "War Room: " + text);
  if (w.defeated.length >= w.settings.defeatsToEnd) endWar(s, ctx, "defeats");
  return finish("ACCEPTED", { damage, defeated, defenseLeft: remaining });
}

function endWar(s, ctx, why) {
  const w = init(s);
  w.ended = true;
  w.open = false;
  ctx.news(
    s,
    why === "defeats"
      ? "The war is over: " + w.settings.defeatsToEnd + " countries have fallen."
      : "The war has been ended by the organizers.",
  );
}

// ---- Admin controls (all go through portal.admin -> default branch) ----
function admin(s, b, ctx) {
  const w = init(s);
  switch (b.type) {
    case "warStart": {
      need(!w.started, "The war has already started");
      need((s.portal || {}).mode === "War Phase", "Switch to War Phase first");
      const n = w.settings.entrants,
        eligible = ctx
          .rows(s)
          .filter((r) => !r.eliminated && r.country)
          .slice(0, n);
      need(eligible.length >= 2, "At least two teams with countries must enter");
      w.entrants = eligible.map((r) => r.id);
      w.started = w.open = true;
      for (const id of w.entrants) fleet(w, id);
      ctx.news(s, "The War Room is open. " + w.entrants.length + " nations may fight.");
      return { status: "Saved" };
    }
    case "warSwitch": {
      need(w.started && !w.ended, "The war is not running");
      need(typeof b.open === "boolean", "Open or closed");
      w.open = b.open;
      return { status: "Saved" };
    }
    case "warEnd":
      need(w.started && !w.ended, "The war is not running");
      endWar(s, ctx, "admin");
      return { status: "Saved" };
    case "warSettings": {
      need(!w.started, "Settings are locked once the war starts");
      const entrants = Number(b.entrants),
        penalty = Number(b.penalty),
        defeats = Number(b.defeatsToEnd);
      need(
        Number.isInteger(entrants) &&
          entrants >= 2 &&
          entrants <= 12 &&
          Number.isInteger(penalty) &&
          penalty >= 0 &&
          penalty <= 100 &&
          Number.isInteger(defeats) &&
          defeats >= 1 &&
          defeats <= 11,
        "Check the war settings",
      );
      w.settings = { entrants, penalty, defeatsToEnd: defeats };
      return { status: "Saved" };
    }
    default:
      return null;
  }
}

// ---- Views ----
const nameOf = (ctx, t) => {
  const c = ctx.countries.find((x) => x[0] === t.country);
  return { country: t.country || t.name, flag: c?.[1] || "⚑" };
};
function board(s, ctx) {
  const w = init(s);
  return w.entrants
    .map((id) => s.teams.find((t) => t.id === id))
    .filter(Boolean)
    .map((t) => ({
      id: t.id,
      ...nameOf(ctx, t),
      attack: attackPower(peek(w, t.id)),
      defense: defensePower(w, t.id),
      defeated: w.defeated.includes(t.id),
    }));
}
const base = (s, ctx) => {
  const w = init(s);
  return {
    started: w.started,
    open: w.open,
    ended: w.ended,
    defeatsToEnd: w.settings.defeatsToEnd,
    board: board(s, ctx), // aggregates only, in team-number order (never ranked)
    log: w.log.slice(0, 8),
  };
};
function view(s, ctx, role, t) {
  const w = init(s);
  if (role === "display") return base(s, ctx);
  if (role === "admin")
    return {
      ...base(s, ctx),
      catalogue: CATALOGUE,
      settings: w.settings,
      fleets: Object.fromEntries(
        w.entrants.map((id) => [id, { ...peek(w, id) }]),
      ),
      orders: w.orders.slice(-40).reverse(),
    };
  const f = peek(w, t.id);
  return {
    ...base(s, ctx),
    catalogue: CATALOGUE,
    penalty: w.settings.penalty,
    entrant: w.entrants.includes(t.id),
    defeated: w.defeated.includes(t.id),
    nukesBanned: !!t.nukesBanned,
    mine: {
      owned: { ...f.owned },
      deployed: { ...f.deployed },
      attack: attackPower(f),
      defense: defensePower(w, t.id),
    },
  };
}

module.exports = { CATALOGUE, TYPES, act, admin, view, init };
