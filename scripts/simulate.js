"use strict";
// Run with DURATION_MS=300000 for the event's five-minute concurrency check.
const { spawn } = require("child_process");
const { mkdtempSync, rmSync } = require("fs");
const { tmpdir } = require("os");
const path = require("path");
const assert = require("assert/strict");
const crypto = require("crypto");
const dir = mkdtempSync(path.join(tmpdir(), "samrajya-test-"));
const port = 19000 + Math.floor(Math.random() * 1000),
  pin = "test-only-pin";
const child = spawn(process.execPath, ["server.js"], {
  cwd: path.join(__dirname, ".."),
  env: {
    ...process.env,
    PORT: String(port),
    ADMIN_PIN: pin,
    DATA_DIR: dir,
    DATABASE_URL: process.env.TEST_DATABASE_URL || "",
  },
  stdio: "ignore",
});
const base = `http://127.0.0.1:${port}`;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(url, data, headers = {}) {
  const r = await fetch(base + url, {
    method: data ? "POST" : "GET",
    headers: { "content-type": "application/json", ...headers },
    body: data ? JSON.stringify(data) : undefined,
  });
  return r.json();
}
async function run() {
  for (let i = 0; i < 100; i++) {
    try {
      await call("/api/state");
      break;
    } catch {
      if (i === 99) throw Error("Server failed to start");
      await delay(50);
    }
  }
  const admin = { "x-admin-pin": pin };
  const details = await call("/api/admin/teams", null, admin);
  const countries = [
    "Brazil",
    "China",
    "Egypt",
    "UK",
    "Germany",
    "Japan",
    "Iran",
    "India",
    "Russia",
    "Israel",
    "USA",
    "Saudi Arabia",
  ];
  for (const t of details.teams) {
    const result = await call(
      "/api/admin/team",
      {
        ...t,
        country: countries[t.id - 1],
        alliance: "A" + Math.ceil(t.id / 3),
        share: 1 / 3,
      },
      admin,
    );
    assert.equal(result.ok, true, JSON.stringify(result));
  }
  assert.equal(
    (
      await call(
        "/api/admin/control",
        { type: "phase", turn: 1, mode: "Normal", open: true },
        admin,
      )
    ).status,
    "Saved",
  );
  const tokens = [];
  for (const t of details.teams) {
    const login = await call("/api/login", { name: t.name, code: t.code });
    assert.ok(login.token);
    tokens.push(login.token);
  }
  const newLogin = await call("/api/login", {
    name: details.teams[0].name,
    code: details.teams[0].code,
  });
  assert.ok(newLogin.token);
  assert.equal(
    (
      await call(
        "/api/order",
        {
          requestId: crypto.randomUUID(),
          asset: "Gold",
          side: "buy",
          qty: 100,
        },
        { authorization: "Bearer " + tokens[0] },
      )
    ).error,
    "Login required",
  );
  tokens[0] = newLogin.token;
  const id = crypto.randomUUID(),
    headers = { authorization: "Bearer " + tokens[0] };
  const dup = await Promise.all(
    Array.from({ length: 4 }, () =>
      call(
        "/api/order",
        { requestId: id, asset: "Food Basket", side: "sell", qty: 100 },
        headers,
      ),
    ),
  );
  assert.ok(dup.every((o) => o.status === "Accepted"));
  const race = await Promise.all(
    tokens
      .slice(0, 3)
      .map((token) =>
        call(
          "/api/order",
          {
            requestId: crypto.randomUUID(),
            asset: "Food Basket",
            side: "sell",
            qty: 2999900,
          },
          { authorization: "Bearer " + token },
        ),
      ),
  );
  assert.equal(
    race.filter((o) => o.status === "Accepted").length,
    1,
    "Competing sales must not double fill",
  );
  assert.equal(race.filter((o) => o.error === "NO HOLDINGS").length, 2);
  const duration = Number(process.env.DURATION_MS || 300000);
  const until = Date.now() + duration;
  let count = 0;
  const assets = ["Food Basket", "Green Tech", "Cotton", "Semiconductor"];
  while (Date.now() < until) {
    const orders = tokens.map((token, i) =>
      call(
        "/api/order",
        {
          requestId: crypto.randomUUID(),
          asset: assets[Math.floor(i / 3)],
          side: count % 2 ? "buy" : "sell",
          qty: 100,
        },
        { authorization: "Bearer " + token },
      ),
    );
    const filled = await Promise.all(orders);
    assert.ok(
      filled.every(
        (o) =>
          o.status === "Accepted" ||
          ["NO HOLDINGS", "NO FUNDS"].includes(o.error),
      ),
    );
    count++;
    await delay(1000);
  }
  // ---- War Room and Final Summit under concurrent load ----
  const ctl = (data) => call("/api/admin/control", data, admin);
  assert.equal((await ctl({ type: "phase", turn: 2, mode: "War Phase", open: false })).status, "Saved");
  assert.equal((await ctl({ type: "warStart" })).status, "Saved");
  let snap = await call("/api/admin/state", null, admin);
  const entrants = snap.war.board.map((x) => x.id),
    teamOf = (id) => snap.board.find((r) => r.id === id),
    startCash = Object.fromEntries(snap.board.map((r) => [r.id, r.treasury])),
    act = (id, type, body, requestId = crypto.randomUUID()) =>
      call("/api/action", { requestId, type, ...body }, { authorization: "Bearer " + tokens[id - 1] }),
    items = (list) => list.map(([item, qty]) => ({ item, qty }));
  assert.equal(entrants.length, 6);
  // Purchases: five different orders at once per team, plus one order sent four times.
  const spend = Object.fromEntries(entrants.map((id) => [id, 0])),
    seen = new Set(),
    owned = Object.fromEntries(entrants.map((id) => [id, {}]));
  const note = (id, r) => {
    if (r.status !== "ACCEPTED" || seen.has(r.id)) return;
    seen.add(r.id);
    spend[id] += r.spent + r.penalty;
    for (const l of r.bought || []) owned[id][l.item] = (owned[id][l.item] || 0) + l.qty;
  };
  let submissions = 0;
  const dupId = Object.fromEntries(entrants.map((id) => [id, crypto.randomUUID()]));
  const buys = entrants.flatMap((id) => [
    ...Array.from({ length: 5 }, () => [id, [["Nuclear Strike", 1]]]),
    ...Array.from({ length: 4 }, () => [id, [["Mechanized Assault", 2]], dupId[id]]),
  ]);
  const bought = await Promise.all(buys.map(([id, list, rid]) => act(id, "wbuy", { items: items(list) }, rid)));
  submissions += buys.length;
  buys.forEach(([id], i) => note(id, bought[i]));
  for (const id of entrants)
    assert.equal(
      new Set(bought.filter((_, i) => buys[i][0] === id && buys[i][2]).map((r) => r.id)).size,
      1,
      "a repeated request id is processed once",
    );
  snap = await call("/api/admin/state", null, admin);
  for (const id of entrants) {
    const fleet = snap.war.fleets[id];
    assert.deepEqual(
      Object.fromEntries(Object.entries(fleet.owned).filter(([, n]) => n)),
      owned[id],
      "units owned match accepted purchases only",
    );
    const now = snap.board.find((r) => r.id === id).treasury;
    assert.ok(Math.abs(startCash[id] - now - spend[id]) < 1e-6, `team ${id}: cash matches spending, no double charge`);
    assert.ok(now >= 0, "no negative balance");
  }
  // Deployment: five racing deployments of the same units must not exceed what is owned.
  const deploys = entrants.flatMap((id) => Array.from({ length: 5 }, () => id));
  const deployed = await Promise.all(deploys.map((id) => act(id, "wdeploy", { items: items([["Mechanized Assault", 1]]) })));
  submissions += deploys.length;
  snap = await call("/api/admin/state", null, admin);
  for (const id of entrants) {
    const f = snap.war.fleets[id];
    for (const [item, n] of Object.entries(f.deployed))
      assert.ok(n >= 0 && n <= (f.owned[item] || 0), `team ${id}: deployed ${item} within owned`);
    assert.ok(snap.board.find((r) => r.id === id).treasury >= 0);
  }
  assert.ok(deployed.every((r) => ["ACCEPTED", "NO HOLDINGS", "NO FUNDS"].includes(r.status)));
  // Attacks: every eligible team hits the same defenceless victim at the same moment.
  const alliance = (id) => teamOf(id).alliance,
    live = () => entrants.filter((id) => !snap.war.board.find((x) => x.id === id).defeated);
  const strike = async (victim) => {
    const hitters = entrants.filter((id) => id !== victim && alliance(id) !== alliance(victim));
    const rs = await Promise.all(hitters.map((id) => act(id, "wattack", { target: victim, items: items([["Mechanized Assault", 1]]) })));
    submissions += hitters.length;
    return rs;
  };
  const victim1 = entrants[0];
  const race1 = await strike(victim1);
  assert.equal(race1.filter((r) => r.status === "ACCEPTED" && r.defeated).length, 1, "a team is defeated exactly once");
  assert.ok(race1.every((r) => r.status === "ACCEPTED" || r.status === "BAD COUNTERPARTY"));
  snap = await call("/api/admin/state", null, admin);
  assert.deepEqual(snap.war.board.filter((x) => x.defeated).map((x) => x.id), [victim1]);
  // Two more victims in quick succession: the war must end exactly once, at three defeats.
  const rest = live().filter((id) => id !== victim1);
  const [v2, v3] = rest.filter((id) => alliance(id) !== alliance(victim1)).slice(0, 2).concat(rest).slice(0, 2);
  const [r2, r3] = await Promise.all([strike(v2), strike(v3)]);
  snap = await call("/api/admin/state", null, admin);
  const fallen = snap.war.board.filter((x) => x.defeated);
  assert.ok(fallen.length >= 2 && fallen.length <= 3, "defeats counted once each: " + fallen.length);
  // A team that has already fallen cannot act at all, so it gets an error instead of a status.
  assert.ok([...r2, ...r3].every((r) => r.error || ["ACCEPTED", "BAD COUNTERPARTY", "ROUND CLOSED", "NO HOLDINGS"].includes(r.status)));
  if (fallen.length === 3) assert.equal(snap.war.ended, true, "war ends at the third defeat");
  assert.ok(fallen.every((x) => snap.board.find((r) => r.id === x.id).eliminated));
  for (const r of snap.board) {
    assert.ok(r.treasury >= 0);
    assert.ok(Object.values(r.inventory).every((q) => q >= 0));
  }
  // Final Summit: both finalists press at once, four times each. Exactly one lock-in each.
  assert.equal((await ctl({ type: "phase", turn: 3, mode: "Final Summit", open: false })).status, "Saved");
  assert.equal((await ctl({ type: "summitFinalists" })).status, "Saved");
  snap = await call("/api/admin/state", null, admin);
  const finalists = snap.summit.finalists.map((f) => f.id);
  const locks = await Promise.all(
    finalists.flatMap((id) => Array.from({ length: 4 }, () => act(id, "summit", { choice: "share" }))),
  );
  submissions += locks.length;
  assert.equal(locks.filter((r) => r.status === "ACCEPTED").length, 2);
  assert.equal(locks.filter((r) => r.status === "ALREADY TAKEN").length, 6);
  assert.equal((await ctl({ type: "summitReveal" })).status, "Saved");
  snap = await call("/api/admin/state", null, admin);
  assert.equal(snap.summit.result.outcome, "share-share");
  count += Math.ceil(submissions / 12); // keeps the printed total honest

  const state = await call("/api/admin/state", null, admin);
  assert.equal(state.board.length, 12);
  for (const t of state.board) {
    assert.ok(t.treasury >= 0);
    assert.ok(Object.values(t.inventory).every((q) => q >= 0));
  }
  for (let i = 1; i < 12; i++)
    assert.ok(state.board[i - 1].composite >= state.board[i].composite);
  assert.ok((await call("/api/state")).error);
  const own = await call("/api/state", null, headers);
  assert.equal(own.board, undefined);
  assert.ok(own.members.every((x) => x.alliance === own.me.alliance));
  assert.equal((await call("/api/display")).board, undefined);
  console.log(
    `Passed: ${count * 12 + 7} concurrent submissions over ${duration}ms, idempotency, session invalidation, balances, holdings, leaderboard, public privacy, War Room purchases/deployments/attacks and the Final Summit with no negative balances or double fills.`,
  );
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
