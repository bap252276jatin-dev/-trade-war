"use strict";
// Dry run: plays a whole event with 12 simulated teams on a brand-new in-memory
// state. It never reads or writes the live game, so it is safe to run at any time.
const crypto = require("crypto");
const portal = require("./portal");
const war = require("./war");

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function run(makeState, ctx, seed = 7) {
  const rand = rng(seed),
    pick = (a) => a[Math.floor(rand() * a.length)],
    s = makeState(),
    checks = [],
    rejected = {},
    stats = { trades: 0, accepted: 0, warOrders: 0, warAccepted: 0 };
  const check = (name, pass, detail = "") => checks.push({ name, pass: !!pass, detail });
  const id = () => crypto.randomUUID();
  const countries = ctx.countries.map((c) => c[0]);
  s.teams.forEach((t, i) => {
    t.country = countries[i];
    t.alliance = "A" + Math.ceil(t.id / 3);
    t.share = 1 / 3;
  });
  const admin = (b) => portal.admin(s, b, ctx);
  // The live server turns a rule error into an HTTP 400; here it is counted as a rejection.
  const cmd = (t, b) => {
    try {
      return portal.command(s, t.id, { requestId: id(), ...b }, ctx);
    } catch (e) {
      return { status: e.message };
    }
  };
  const tally = (r) => {
    if (r.status !== "Accepted" && r.status !== "ACCEPTED")
      rejected[r.status] = (rejected[r.status] || 0) + 1;
  };
  const healthy = () =>
    s.teams.every(
      (t) =>
        require("./game").treasury(t) >= 0 &&
        Object.values(t.inventory || {}).every((q) => q >= 0),
    );
  const guarded = (label, fn) => {
    try {
      fn();
    } catch (e) {
      check(label, false, e.message);
    }
  };

  // Round 2: trading, with alliances pooling their goods and cash.
  admin({ type: "phase", turn: 1, mode: "Normal", open: true });
  const assets = ctx.prices(s).map((a) => a.asset);
  guarded("Trading rounds run without errors", () => {
    for (let round = 0; round < 25; round++)
      for (const t of s.teams) {
        const r = cmd(t, {
          type: "trade",
          asset: pick(assets),
          side: pick(["buy", "sell"]),
          qty: 100 * (1 + Math.floor(rand() * 2000)),
        });
        stats.trades++;
        if (r.status === "Accepted") stats.accepted++;
        else tally(r);
      }
  });
  check("No negative cash or holdings after trading", healthy());
  const sample = s.orders.filter((o) => o.status === "ACCEPTED").pop();
  if (sample) {
    guarded("Undo restores a trade", () => {
      const before = JSON.stringify(s.teams.map((t) => [t.cashDeltaCents, t.inventory]));
      try {
        admin({ type: "orderUndo", id: sample.id, reason: "dry run" });
        check("Undo marks the order UNDONE", sample.status === "UNDONE");
      } catch (e) {
        check("Undo is refused safely when units have moved", /moved|spent/.test(e.message), e.message);
        check("Refused undo changed nothing", before === JSON.stringify(s.teams.map((t) => [t.cashDeltaCents, t.inventory])));
      }
    });
  }

  // A crisis card.
  guarded("Crisis card applies", () => {
    admin({ type: "crisisPush", id: "famine" });
    check("Crisis banner is published", s.portal.banner && s.portal.banner.title === "Famine");
    admin({ type: "bannerClear" });
  });

  // Round 6: war.
  admin({ type: "phase", turn: 2, mode: "War Phase", open: false });
  guarded("War starts", () => admin({ type: "warStart" }));
  const w = war.init(s);
  check("Only the top entrants fight", w.entrants.length === w.settings.entrants);
  const items = (names) => names.map(([item, qty]) => ({ item, qty }));
  const arsenal = [
    ["Heavy Bomber", 2], ["Missile Shield", 3], ["Carrier Strike", 1],
    ["Attack Submarine", 2], ["Missile Destroyer", 2], ["Armored Spearhead", 2], ["Fortified Perimeter", 2],
  ];
  const who = () => w.entrants.map((x) => s.teams.find((t) => t.id === x));
  guarded("War orders run without errors", () => {
    for (const t of who()) {
      // The first bot deliberately over-orders to exercise the $15B penalty rule.
      const cart = t.id === w.entrants[0] ? [["Nuclear Strike", 5], ["Heavy Bomber", 50]] : arsenal;
      for (const [type, list] of [["wbuy", cart], ["wdeploy", cart]]) {
        const r = cmd(t, { type, items: items(list) });
        stats.warOrders++;
        r.status === "ACCEPTED" ? stats.warAccepted++ : tally(r);
      }
    }
    for (let i = 0; i < 80 && !w.ended; i++) {
      const t = pick(who().filter((x) => !w.defeated.includes(x.id)));
      const foes = who().filter((x) => x !== t && !w.defeated.includes(x.id) && x.alliance !== t.alliance);
      if (!foes.length) break;
      const f = war.view(s, ctx, "team", t).mine.deployed;
      const have = ["Heavy Bomber", "Carrier Strike", "Attack Submarine", "Armored Spearhead"].filter((k) => f[k] > 0);
      if (!have.length) continue;
      const r = cmd(t, { type: "wattack", target: pick(foes).id, items: items([[pick(have), 1]]) });
      stats.warOrders++;
      r.status === "ACCEPTED" ? stats.warAccepted++ : tally(r);
    }
  });
  check("No negative cash after the war", healthy());
  check("Defeated teams are eliminated", w.defeated.every((x) => s.teams.find((t) => t.id === x).eliminated));
  check("The war ends on its own after enough defeats, or when attacks run out", w.ended ? w.defeated.length >= w.settings.defeatsToEnd : true);

  // Round 7: the Final Summit.
  admin({ type: "phase", turn: 3, mode: "Final Summit", open: false });
  guarded("Final Summit runs", () => {
    admin({ type: "summitFinalists" });
    const m = s.summit;
    check("Two finalists are chosen", m.finalists.length === 2);
    for (const fid of m.finalists)
      cmd(s.teams.find((t) => t.id === fid), { type: "summit", choice: pick(["share", "betray"]) });
    admin({ type: "summitReveal" });
    check("Result is revealed once", !!m.result);
    const total = Object.values(m.result.awards).reduce((a, b) => a + b, 0);
    const expected = { "share-share": m.prize, "betray-share": m.prize, "betray-betray": 0 }[m.result.outcome];
    check("Prize paid out exactly as the rules say", total === expected, m.result.outcome);
  });
  s.teams.forEach((t) => admin({ type: "editor", team: t.id, cash: "", qty: "", score: "", judge: Math.floor(rand() * 100) }));
  guarded("Settlement locks the results", () => {
    admin({ type: "settle" });
    check("Results are sealed", !!s.portal.locked);
  });
  const ranked = (s.portal.locked || []).map((r) => r.name);
  return {
    ok: checks.every((c) => c.pass),
    checks,
    stats: {
      ...stats,
      rejected,
      defeated: w.defeated.length,
      outcome: s.summit?.result?.outcome || "none",
      news: s.portal.news.length,
    },
    podium: ranked.slice(0, 3), // admin-only screen; never shown to teams or the display
  };
}

module.exports = { run };
