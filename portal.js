"use strict";
// All commands execute on the transaction draft. A thrown rule error rolls back every effect.
const {
  randomUUID,
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} = require("crypto");
// Render supplies SESSION_SECRET; local development binds the vault to the admin PIN.
function vaultKey() {
  const seed = process.env.SESSION_SECRET || process.env.ADMIN_PIN;
  need(seed, "Configure SESSION_SECRET before publishing intel");
  return createHash("sha256").update(seed).digest();
}
function seal(text) {
  const iv = randomBytes(12),
    cipher = createCipheriv("aes-256-gcm", vaultKey(), iv),
    data = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  return [iv, cipher.getAuthTag(), data]
    .map((x) => x.toString("base64"))
    .join(".");
}
function unseal(blob) {
  const [iv, tag, data] = blob.split(".").map((x) => Buffer.from(x, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", vaultKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString(
    "utf8",
  );
}
const game = require("./game");
const war = require("./war");
const summit = require("./summit");
const B = 1e11,
  kinds = ["trade", "bid", "loan", "grant", "file", "betray"];
function need(ok, msg) {
  if (!ok) throw Object.assign(new Error(msg), { status: 400 });
}
function num(x, min, max, step = 1) {
  let n = Number(x);
  need(
    x !== null &&
      x !== "" &&
      Number.isFinite(n) &&
      n >= min &&
      n <= max &&
      Math.abs(n / step - Math.round(n / step)) < 1e-6,
    "Invalid amount",
  );
  return n;
}
function str(x, max = 180) {
  need(typeof x === "string" && x.trim() && x.length <= max, "Text required");
  return x.trim();
}
function init(s) {
  return (s.portal ??= {
    mode: "Normal",
    turn: 1,
    auto: { trade: true },
    requests: [],
    receipts: {},
    offers: [],
    files: [],
    news: [],
    bills: [],
    settings: {
      steal: 20,
      penalty: 5,
      interest: 8,
      defaultPenalty: 5,
      grantCap: 150,
      grantBoost: 5,
      grantStability: 0,
    },
    locked: null,
    crises: [
      {
        id: "oil-crash",
        title: "Oil price crash",
        text: "A glut sends oil prices tumbling worldwide.",
        asset: "Oil",
        shock: -40,
        scope: "all",
        cash: 0,
        parameter: "",
        points: 0,
      },
      {
        id: "famine",
        title: "Famine",
        text: "Harvests fail. Food Basket prices soar and stability suffers.",
        asset: "Food Basket",
        shock: 60,
        scope: "all",
        cash: 0,
        parameter: "4",
        points: -5,
      },
      {
        id: "currency",
        title: "Currency crisis",
        text: "Markets panic. Every treasury loses value.",
        asset: "",
        shock: 0,
        scope: "all",
        cash: -10,
        parameter: "",
        points: 0,
      },
      {
        id: "sanctions-richest",
        title: "Sanctions on the richest",
        text: "The world turns on the wealthiest nation.",
        asset: "",
        shock: 0,
        scope: "richest",
        cash: -30,
        parameter: "1",
        points: -5,
      },
    ],
    banner: null,
  });
}
const team = (s, id) => {
  let t = s.teams.find((t) => t.id === Number(id));
  need(t, "Unknown team");
  return t;
};
const bloc = (s, t) =>
  t.alliance ? s.teams.filter((x) => x.alliance === t.alliance) : [t];
const inv = (t) => (t.inventory ??= {});
function cash(t, c) {
  need(Number.isSafeInteger(game.treasury(t) + c), "Balance limit");
  t.cashDeltaCents = (t.cashDeltaCents || 0) + c;
}
function points(t, i, n) {
  (t.pointDelta ??= [0, 0, 0, 0, 0])[i] += n;
}
function news(s, text) {
  init(s).news.unshift({ text, at: Date.now() });
}
function split(s, t) {
  let members = bloc(s, t);
  init(s).offers = init(s).offers.filter(
    (o) => !members.some((m) => m.id === o.from || m.id === o.to),
  );
  for (const m of members) {
    m.alliance = "";
    m.share = 0;
  }
  for (const q of init(s).requests)
    if (q.status === "Pending" && members.some((m) => m.id === q.team))
      q.status = "Cancelled";
}
function form(s, a, b) {
  need(a !== b && !(a.alliance && b.alliance), "Choose a solo partner");
  const name = a.alliance || b.alliance || "Bloc " + randomUUID().slice(0, 8);
  a.alliance = b.alliance = name;
  const group = bloc(s, a);
  for (const t of group) t.share = 1 / group.length;
  news(s, a.name + " and " + b.name + " formed an alliance.");
}
function charge(group, amount) {
  need(
    group.reduce((a, t) => a + Math.max(0, game.treasury(t)), 0) >= amount,
    "NO FUNDS",
  );
  const taken = []; // who paid what, so an admin undo can refund exactly
  for (const t of group) {
    let part = Math.min(Math.max(0, game.treasury(t)), amount);
    cash(t, -part);
    taken.push({ team: t.id, cents: part });
    amount -= part;
  }
  return taken;
}
function rows(s, ctx) {
  const g = game.ensure(s),
    p = ctx.prices(s);
  const all = s.teams.map((t) => {
    const c = ctx.countries.find((x) => x[0] === t.country),
      f = game.balance(g, t),
      base = c?.[3] || [0, 0, 0, 0, 0],
      sc = game.scores(t, base),
      scores = [sc[0], sc[1], t.tech ?? sc[4], sc[3], sc[2]],
      inventory = inv(t);
    const holdings = p.reduce(
      (n, a) => n + ((inventory[a.asset] || 0) * a.price) / 1e9,
      0,
    );
    return {
      id: t.id,
      name: t.name,
      country: t.country,
      flag: c?.[1] || "⚑",
      role: c?.[2] || "",
      eliminated: !!t.eliminated,
      modeOverride: t.modeOverride || "",
      marketOverride: t.marketOverride ?? "",
      alliance: t.alliance,
      inventory,
      scores,
      ...f,
      net: f.net + holdings,
      holdings,
      judge: t.judge || 0,
      summitBonus: t.summitBonus || 0,
    };
  });
  const best = Math.max(1, ...all.map((t) => t.net));
  for (const r of all)
    r.composite =
      (50 * Math.max(0, r.net)) / best +
      (0.3 * r.scores.reduce((a, b) => a + b, 0)) / 5 +
      0.2 * r.judge +
      r.summitBonus; // Round 7 prize (0 until the Final Summit is revealed)
  return all.sort(
    (a, b) =>
      b.composite - a.composite || b.net - a.net || b.scores[3] - a.scores[3],
  );
}
function view(s, ctx, role, id) {
  const p = init(s),
    base = {
      mode: p.mode,
      round: s.round,
      turn: p.turn,
      open: s.open,
      phase: game.ensure(s).phase,
      news: p.news.slice(0, 24),
      events: s.events.slice(-8),
      prices: ctx.prices(s),
      timerEnd: s.timerEnd,
      banner: p.banner || null, // full-screen crisis banner (teams and display)
    };
  if (role === "display")
    return {
      ...base,
      war: war.view(s, ctx, "display"),
      summit: summit.view(s, ctx, "display"),
    };
  const board = p.locked || rows(s, ctx),
    roster = s.teams.map(({ id, name, country, alliance }) => ({
      id,
      name,
      country,
      alliance,
    }));
  const bills = p.bills.map(({ votes, ...b }) => ({
    ...b,
    count: Object.keys(votes).length,
    voted: id ? Object.hasOwn(votes, id) : false,
  }));
  if (role === "admin")
    return {
      ...base,
      game: game.publicGame(s),
      board,
      roster,
      bills,
      files: p.files,
      settings: p.settings,
      auto: p.auto,
      requests: p.requests.slice().reverse(),
      locked: !!p.locked,
      countries: ctx.countries.map((c) => c[0]),
      loans: game.ensure(s).loans,
      war: war.view(s, ctx, "admin"),
      summit: summit.view(s, ctx, "admin"),
      crises: p.crises,
      orders: s.orders
        .slice(-60)
        .reverse()
        .map(({ charges, takes, ...o }) => ({ ...o, undoable: !!charges })),
    };
  const limited = board.map(({ composite, judge, ...t }) => t);
  const me = limited.find((x) => x.id === id),
    t = team(s, id),
    members = limited
      .filter((x) => x.id === id || (me.alliance && x.alliance === me.alliance))
      .sort((a, b) => a.id - b.id);
  return {
    ...base,
    open:
      p.mode !== "Final Summit" && !p.embargo && (t.marketOverride ?? s.open),
    mode: p.mode === "Final Summit" ? p.mode : t.modeOverride || p.mode,
    me,
    members,
    roster,
    bills,
    offers: p.offers.filter((o) => o.to === id || o.from === id),
    requests: p.requests
      .filter((q) => q.team === id)
      .slice(-25)
      .reverse(),
    files: p.files.map(({ id: key, title, price, sealed, owners, used }) => ({
      id: key,
      title,
      price,
      ...(owners.includes(id)
        ? { intel: unseal(sealed), used: used.includes(id) }
        : {}),
    })),
    game: game.publicGame(s),
    private: game.privateGame(s, t),
    war: war.view(s, ctx, "team", t),
    summit: summit.view(s, ctx, "team", t),
    phase: game.ensure(s).phase,
    switches: game.ensure(s).switches,
  };
}
function apply(s, t, b, ctx) {
  const p = init(s),
    g = game.ensure(s),
    group = [t, ...bloc(s, t).filter((x) => x !== t)];
  need(
    !p.locked && p.mode !== "Final Summit" && !t.eliminated,
    "Action unavailable",
  );
  if (b.bloc !== undefined) need(b.bloc === t.alliance, "Alliance changed");
  if (["trade", "bid"].includes(b.type)) {
    need(!p.embargo && (t.marketOverride ?? s.open), "ROUND CLOSED");
    const a = ctx.prices(s).find((x) => x.asset === b.asset);
    need(a, "BAD ITEM");
    const qty = num(b.qty, 100, 10000000, 100);
    need(["buy", "sell"].includes(b.side), "Invalid side");
    const cost = Math.round(qty * a.price * 100);
    if (b.type === "bid")
      need(num(b.limit, 0.01, 1e8, 0.01) >= a.price, "Bid below market");
    let charges = [],
      takes = [];
    if (b.side === "buy") {
      charges = charge(group, cost);
      inv(t)[a.asset] = (inv(t)[a.asset] || 0) + qty;
    } else {
      let left = qty;
      need(
        group.reduce((n, x) => n + (inv(x)[a.asset] || 0), 0) >= qty,
        "NO HOLDINGS",
      );
      for (const x of group) {
        const n = Math.min(left, inv(x)[a.asset] || 0);
        inv(x)[a.asset] = (inv(x)[a.asset] || 0) - n;
        takes.push({ team: x.id, qty: n });
        left -= n;
      }
      cash(t, cost);
    }
    s.orders.push({
      id: ++s.seq,
      ts: Date.now(),
      status: "ACCEPTED",
      team: t.id,
      teamName: t.name,
      asset: a.asset,
      side: b.side,
      qty,
      price: a.price,
      costCents: cost,
      cost: cost / B,
      alliance: "",
      bloc: t.alliance,
      charges, // buy: who paid. sell: takes = who gave up units. Used by admin undo.
      takes,
    });
  } else if (b.type === "betray") {
    need(group.length > 1, "Solo team");
    for (const x of group.slice(1)) {
      const theft = Math.floor(
        (Math.max(0, game.treasury(x)) * p.settings.steal) / 100,
      );
      cash(x, -theft);
      cash(t, theft);
      for (const [key, v] of Object.entries(inv(x))) {
        const n = Math.floor((v * p.settings.steal) / 100);
        inv(x)[key] -= n;
        inv(t)[key] = (inv(t)[key] || 0) + n;
      }
      points(x, 3, -p.settings.penalty);
    }
    news(s, t.name + " betrayed its alliance. The pact is dissolved.");
    split(s, t);
  } else if (b.type === "loan" || b.type === "grant") {
    const amount = num(b.amount, 0.1, 1000, 0.1),
      c = Math.round(amount * B);
    if (b.type === "loan") {
      need(
        g.loans
          .filter((l) => l.kind === "imf" && l.borrower === t.id)
          .reduce((n, l) => n + l.balanceCents, 0) +
          c <=
          g.settings.imfCeiling * B,
        "OVER CEILING",
      );
      g.loans.push({
        id: randomUUID(),
        borrower: t.id,
        kind: "imf",
        principalCents: c,
        balanceCents: c,
      });
    } else {
      need(
        !t.grantTaken &&
          amount <= p.settings.grantCap &&
          rows(s, ctx).find((x) => x.id === t.id).scores[4] >=
            (p.settings.grantStability || 0),
        "Grant unavailable",
      );
      t.grantTaken = true;
      points(t, 1, p.settings.grantBoost);
    }
    cash(t, c);
    // Loans plus grants count toward the nuclear ban (limit set in game settings).
    t.imfFundingCents = (t.imfFundingCents || 0) + c;
    if (t.imfFundingCents > g.settings.nuclearLimit * B) t.nukesBanned = true;
  } else if (b.type === "file") {
    const f = p.files.find((x) => x.id === b.file);
    need(f && !f.owners.includes(t.id), "File unavailable");
    const price = num(b.amount, 0.1, 1000, 0.1);
    need(price >= f.price, "Bid below asking price");
    charge([t], Math.round(price * B));
    f.owners.push(t.id);
  } else need(false, "Unknown action");
}
function command(s, id, b, ctx) {
  const p = init(s),
    t = team(s, id);
  need(!p.locked && !t.eliminated, "Actions closed");
  const key = id + ":" + str(b.requestId, 80);
  if (p.receipts[key]) return p.receipts[key];
  const type = b.type;
  if (p.mode === "Final Summit")
    need(
      ["break", "accept", "propose", "transfer", "repay", "summit"].includes(
        type,
      ),
      "Summit: settlement and treaties only",
    );
  if (war.TYPES.includes(type))
    return (p.receipts[key] = war.act(s, t, b, ctx));
  if (type === "summit") return (p.receipts[key] = summit.act(s, t, b));
  let status = "Accepted";
  if (kinds.includes(type)) {
    if (type === "trade" || type === "bid")
      need(!p.embargo && (t.marketOverride ?? s.open), "ROUND CLOSED");
    b = { ...b, bloc: t.alliance };
    if (p.auto[type]) apply(s, t, b, ctx);
    else {
      const trial = structuredClone(s);
      apply(trial, team(trial, id), b, ctx);
      status = "Pending";
      p.requests.push({ id: randomUUID(), team: id, status, body: b });
    }
  } else if (type === "propose") {
    const other = team(s, b.target);
    need(other !== t && !other.alliance, "Choose a solo partner");
    need(
      !p.offers.some((o) => o.from === id && o.to === other.id),
      "Already proposed",
    );
    p.offers.push({
      id: randomUUID(),
      from: id,
      to: other.id,
      bloc: t.alliance,
    });
  } else if (type === "accept") {
    const o = p.offers.find((x) => x.id === b.offer && x.to === id);
    need(
      o && !t.alliance && team(s, o.from).alliance === o.bloc,
      "Proposal unavailable",
    );
    form(s, t, team(s, o.from));
    p.offers = p.offers.filter(
      (x) => ![x.from, x.to].some((v) => v === id || v === o.from),
    );
  } else if (type === "break") {
    need(t.alliance, "No alliance");
    split(s, t);
    news(s, t.name + " ended its alliance.");
  } else if (type === "transfer") {
    const other = team(s, b.target);
    need(
      other !== t && t.alliance && other.alliance === t.alliance,
      "Allies only",
    );
    if (b.asset === "Cash") {
      const c = Math.round(num(b.amount, 0.1, 1000, 0.1) * B);
      charge([t], c);
      cash(other, c);
    } else {
      need(
        ctx.prices(s).some((a) => a.asset === b.asset),
        "Unknown asset",
      );
      const n = num(b.amount, 1, 1e6);
      need(inv(t)[b.asset] >= n, "NO HOLDINGS");
      inv(t)[b.asset] -= n;
      inv(other)[b.asset] = (inv(other)[b.asset] || 0) + n;
    }
  } else if (type === "repay") {
    pay(s, t, num(b.amount, 0.1, 10000, 0.1) * B);
  } else if (type === "covert") {
    const f = p.files.find((x) => x.id === b.file),
      other = team(s, b.target);
    need(
      f &&
        f.owners.includes(id) &&
        !f.used.includes(id) &&
        !bloc(s, t).includes(other),
      "Operation unavailable",
    );
    points(other, 1, -3);
    f.used.push(id);
  } else if (type === "ballot") {
    const bill = p.bills.find((x) => x.id === b.bill && !x.result);
    need(
      bill && ["FOR", "AGAINST", "ABSTAIN"].includes(b.choice),
      "Ballot unavailable",
    );
    const voters = b.joint ? bloc(s, t) : [t];
    need(
      voters.every((x) => !bill.votes[x.id]),
      "Vote already cast",
    );
    for (const x of voters) bill.votes[x.id] = b.choice;
  } else need(false, "Unknown command");
  return (p.receipts[key] = { status });
}
function pay(s, t, cents) {
  let loans = game
      .ensure(s)
      .loans.filter((l) => l.borrower === t.id && l.balanceCents > 0),
    due = loans.reduce((sum, l) => sum + l.balanceCents, 0);
  need(due > 0, "No debt");
  let left = Math.min(due, Math.round(cents));
  charge([t], left);
  for (const l of loans) {
    let n = Math.min(left, l.balanceCents);
    l.balanceCents -= n;
    l.principalCents = Math.max(0, l.principalCents - n);
    if (l.lender) cash(team(s, l.lender), n);
    left -= n;
  }
}
function admin(s, b, ctx) {
  const p = init(s),
    g = game.ensure(s);
  need(!p.locked, "Summit results are locked. Reset to begin a new game.");
  switch (b.type) {
    case "phase": {
      need(
        ["Normal", "Alliance Phase", "War Phase", "Final Summit"].includes(
          b.mode,
        ),
        "Invalid phase",
      );
      const turn = num(b.turn, 1, 99);
      need(
        turn === p.turn || turn === p.turn + 1,
        "Advance one round at a time",
      );
      if (turn > p.turn) {
        p.embargo = false;
        for (const l of g.loans.filter(
          (l) => l.kind === "imf" && l.balanceCents,
        )) {
          l.balanceCents = Math.round(
            l.balanceCents * (1 + p.settings.interest / 100),
          );
          const t = team(s, l.borrower),
            due = Math.min(l.balanceCents, Math.ceil(l.principalCents / 4)),
            available = Math.min(due, Math.max(0, game.treasury(t)));
          cash(t, -available);
          l.balanceCents -= available;
          if (available < due) points(t, 2, -p.settings.defaultPenalty);
        }
      }
      p.turn = turn;
      p.mode = b.mode;
      const phase = num(b.chapter ?? g.phase, 0, 7);
      if (g.phase !== phase) g.switches = {};
      g.phase = phase;
      s.round = b.mode;
      s.open = b.mode !== "Final Summit" && !p.embargo && b.open === true;
      break;
    }
    case "settle": {
      need(p.mode === "Final Summit", "Enter Final Summit first");
      {
        const m = summit.init(s);
        need(
          !m.finalists.length || m.result,
          "Reveal the Share or Betray result before settling",
        );
      }
      for (const t of s.teams) {
        const due = g.loans
          .filter((l) => l.borrower === t.id)
          .reduce((n, l) => n + l.balanceCents, 0);
        if (due && game.treasury(t) > 0) pay(s, t, game.treasury(t));
      }
      for (const q of p.requests)
        if (q.status === "Pending") q.status = "Cancelled";
      p.locked = rows(s, ctx);
      news(s, "Final Summit closed. Results are sealed.");
      break;
    }
    case "decision": {
      const q = p.requests.find((x) => x.id === b.id && x.status === "Pending");
      need(q, "Request already decided");
      if (b.approve === true) {
        const patch = b.patch || {};
        need(
          Object.keys(patch).every((k) =>
            [
              "qty",
              "amount",
              "limit",
              "target",
              "asset",
              "side",
            ].includes(k),
          ),
          "Invalid modification",
        );
        const body = { ...q.body, ...patch };
        apply(s, team(s, q.team), body, ctx);
        q.body = body;
        q.status = "Approved";
      } else q.status = "Rejected";
      break;
    }
    case "auto":
      need(kinds.includes(b.kind), "Unknown request type");
      p.auto[b.kind] = b.open === true;
      break;
    case "alliance": {
      const t = team(s, b.team);
      if (b.target) {
        const o = team(s, b.target);
        need(o !== t, "Choose two teams");
        if (t.alliance && o.alliance) split(s, o);
        form(s, t, o);
      } else split(s, t);
      break;
    }
    case "teamMode": {
      const t = team(s, b.team);
      need(
        ["", "Normal", "War Phase", "Alliance Phase"].includes(b.mode) &&
          ["", "Open", "Closed"].includes(b.market),
        "Invalid override",
      );
      t.modeOverride = b.mode;
      t.marketOverride = b.market === "" ? null : b.market === "Open";
      break;
    }
    case "editor": {
      const t = team(s, b.team);
      if (b.cash !== "")
        cash(t, Math.round(num(b.cash, 0, 10000, 0.1) * B) - game.treasury(t));
      if (b.code)
        (t.code = str(b.code, 4)),
          need(/^\d{4}$/.test(t.code), "Four digits required");
      if (b.country) {
        need(
          ctx.countries.some((c) => c[0] === b.country) &&
            !s.teams.some((x) => x !== t && x.country === b.country),
          "Country unavailable",
        );
        t.country = b.country;
      }
      if (b.qty !== "") {
        need(
          ctx.prices(s).some((x) => x.asset === b.asset),
          "Invalid asset",
        );
        inv(t)[b.asset] = num(b.qty, 0, 1e7);
      }
      const r = rows(s, ctx).find((x) => x.id === t.id);
      if (b.score !== "") {
        const i = num(b.parameter, 0, 4),
          v = num(b.score, 0, 100);
        if (i === 2) t.tech = v;
        else points(t, [0, 1, 4, 3, 2][i], v - r.scores[i]);
      }
      if (b.judge !== "") t.judge = num(b.judge, 0, 100);
      break;
    }
    case "settings":
      for (const [k, v] of Object.entries(b.values)) {
        need(Object.hasOwn(p.settings, k), "Invalid setting");
        p.settings[k] = num(v, 0, k === "grantCap" ? 1000 : 100);
      }
      break;
    case "news":
      news(s, str(b.text));
      if (b.asset) {
        need(
          ctx.prices(s).some((x) => x.asset === b.asset),
          "Invalid asset",
        );
        s.events.push({
          ts: Date.now(),
          asset: b.asset,
          shock: num(b.shock, -100, 300) / 100,
          headline: b.text,
        });
      }
      break;
    case "publishFile":
      p.files.push({
        id: randomUUID(),
        title: str(b.title),
        sealed: seal(str(b.intel, 2000)),
        price: num(b.price, 0.1, 1000, 0.1),
        owners: [],
        used: [],
      });
      break;
    case "resolution":
      need(
        ["Trade embargo", "Arms freeze", "Stimulus", "Sanctions"].includes(
          b.effect,
        ),
        "Invalid effect",
      );
      p.bills.push({
        id: randomUUID(),
        title: str(b.title),
        effect: b.effect,
        amount: num(b.amount, 0, 1000, 0.1),
        target: team(s, b.target).id,
        votes: {},
        result: null,
      });
      break;
    case "finalizeVote": {
      const bill = p.bills.find((x) => x.id === b.id && !x.result);
      need(bill, "Resolution closed");
      const votes = Object.values(bill.votes);
      need(votes.length, "No votes");
      bill.result =
        votes.filter((v) => v === "FOR").length >
        votes.filter((v) => v === "AGAINST").length
          ? "Passed"
          : "Rejected";
      if (bill.result === "Passed") {
        if (bill.effect === "Trade embargo") {
          p.embargo = true;
          s.open = false;
        }
        if (bill.effect === "Arms freeze") p.freezeArms = true;
        if (bill.effect === "Stimulus")
          for (const t of s.teams) cash(t, Math.round(bill.amount * B));
        if (bill.effect === "Sanctions") {
          const t = team(s, bill.target);
          cash(
            t,
            -Math.min(
              Math.max(0, game.treasury(t)),
              Math.round(bill.amount * B),
            ),
          );
          points(t, 1, -3);
        }
      }
      news(s, bill.title + ": " + bill.result);
      break;
    }
    case "crisisSave": {
      const asset = b.asset || "";
      need(
        !asset || ctx.prices(s).some((x) => x.asset === asset),
        "Invalid asset",
      );
      need(["all", "richest"].includes(b.scope), "Invalid scope");
      need(
        ["", "0", "1", "2", "3", "4"].includes(String(b.parameter ?? "")),
        "Invalid parameter",
      );
      const card = {
        id: randomUUID(),
        title: str(b.title, 80),
        text: str(b.text, 240),
        asset,
        shock: asset ? num(b.shock, -100, 300) : 0,
        scope: b.scope,
        cash: num(b.cash || 0, -1000, 1000, 0.1),
        parameter: String(b.parameter ?? ""),
        points: num(b.points || 0, -100, 100),
      };
      p.crises.push(card);
      break;
    }
    case "crisisPush": {
      const card = p.crises.find((x) => x.id === b.id);
      need(card, "Unknown crisis card");
      need(!card.pushedAt, "ALREADY PUSHED");
      // One click: price shock, treasury effect and point effect, then the banner.
      if (card.asset)
        s.events.push({
          ts: Date.now(),
          asset: card.asset,
          shock: card.shock / 100,
          headline: card.title,
        });
      const live = rows(s, ctx).filter((r) => !r.eliminated);
      let hit = live;
      if (card.scope === "richest")
        hit = live.slice().sort((a, c) => c.net - a.net).slice(0, 1);
      for (const r of hit) {
        const t = team(s, r.id);
        if (card.cash) {
          const c = Math.round(card.cash * B);
          cash(t, c < 0 ? -Math.min(Math.max(0, game.treasury(t)), -c) : c);
        }
        if (card.parameter !== "" && card.points) {
          // Players see Military, Economy, Tech, Diplomacy, Stability; points()
          // stores them as military, economy, stability, diplomacy, tech.
          const i = Number(card.parameter);
          if (i === 2 && t.tech !== undefined) t.tech += card.points;
          else points(t, [0, 1, 4, 3, 2][i], card.points);
        }
        game.eliminate(t, ctx.countries);
      }
      card.pushedAt = Date.now();
      p.banner = {
        id: randomUUID(),
        title: card.title,
        text: card.text,
        at: card.pushedAt,
      };
      news(s, "CRISIS: " + card.title + ". " + card.text);
      break;
    }
    case "bannerClear":
      p.banner = null;
      break;
    case "orderUndo":
    case "orderOverride": {
      const reason = str(b.reason, 300);
      need(reason, "Give a reason. It is written to the audit log");
      const o = s.orders.find((x) => x.id === Number(b.id));
      need(o && o.status === "ACCEPTED", "Order not found or already undone");
      need(o.charges && o.takes, "This order predates undo support");
      const t = team(s, o.team);
      if (o.side === "buy") {
        need((inv(t)[o.asset] || 0) >= o.qty, "Units already moved. Undo later orders first");
        inv(t)[o.asset] -= o.qty;
        for (const c of o.charges) cash(team(s, c.team), c.cents);
      } else {
        need(game.treasury(t) >= o.costCents, "Proceeds already spent. Undo later orders first");
        cash(t, -o.costCents);
        for (const k of o.takes)
          inv(team(s, k.team))[o.asset] = (inv(team(s, k.team))[o.asset] || 0) + k.qty;
      }
      o.status = "UNDONE";
      o.undoReason = reason;
      o.undoneAt = Date.now();
      if (b.type === "orderOverride") {
        // Re-run the order with corrected fields at the current price. Any failure
        // throws and rolls back the undo as well.
        apply(
          s,
          t,
          {
            type: "trade",
            asset: b.asset || o.asset,
            side: b.side || o.side,
            qty: b.qty === undefined || b.qty === "" ? o.qty : b.qty,
            bloc: t.alliance,
          },
          ctx,
        );
        s.orders[s.orders.length - 1].overrideOf = o.id;
      }
      s.audit.push({
        id: randomUUID(),
        at: new Date().toISOString(),
        actor: "admin",
        action: b.type,
        before: { order: o.id, team: o.team, asset: o.asset, side: o.side, qty: o.qty, price: o.price },
        after: { reason, replacedBy: b.type === "orderOverride" ? s.orders[s.orders.length - 1].id : null },
      });
      news(s, "Order #" + o.id + (b.type === "orderUndo" ? " was reversed" : " was corrected") + " by the organizers.");
      break;
    }
    default: {
      const r = war.admin(s, b, ctx) || summit.admin(s, b, ctx);
      need(r, "Unknown admin action");
      return r;
    }
  }
  return { status: "Saved" };
}
module.exports = { view, command, admin, init, rows, news };
