"use strict";
const { spawn } = require("child_process");
const fs = require("fs");
const os = require("os");
const path = require("path");
const assert = require("assert/strict");
const crypto = require("crypto");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "samrajya-rounds-"));
const port = 20000 + crypto.randomInt(1000),
  pin = "synthetic-pin";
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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(url, data, headers = {}) {
  const r = await fetch(base + url, {
    method: data ? "POST" : "GET",
    headers: { "content-type": "application/json", ...headers },
    body: data ? JSON.stringify(data) : undefined,
  });
  return r.json();
}
const admin = { "x-admin-pin": pin },
  post = (name, data) => call("/api/admin/" + name, data, admin),
  id = () => crypto.randomUUID();
async function run() {
  for (let i = 0; i < 100; i++) {
    try {
      await call("/api/state");
      break;
    } catch {
      if (i === 99) throw Error("Server failed to start");
      await wait(50);
    }
  }
  const info = await call("/api/admin/teams", null, admin),
    countries = [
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
  for (const t of info.teams)
    assert.equal(
      (
        await post("team", {
          ...t,
          country: countries[t.id - 1],
          alliance: "A" + Math.ceil(t.id / 3),
          share: 1 / 3,
        })
      ).ok,
      true,
    );
  const tokens = [];
  for (const t of info.teams)
    tokens.push(
      (await call("/api/login", { name: t.name, code: t.code })).token,
    );
  const action = (i, type, data = {}) =>
    call(
      "/api/game/action",
      { requestId: id(), type, ...data },
      { authorization: "Bearer " + tokens[i] },
    );
  assert.equal(
    (await action(0, "card", { choice: "honour" })).status,
    "ROUND CLOSED",
  );
  assert.equal(
    (
      await post("powers", {
        powers: Array.from({ length: 4 }, (_, i) => ({
          name: "Power " + i,
          description: "Test effect",
          benefit: 30 + i,
        })),
      })
    ).ok,
    true,
  );
  const configured = await call("/api/admin/game", null, admin);
  configured.outcomes[0].honourMoney = 21;
  configured.outcomes[3].betrayDiplomacy = -1000;
  assert.equal(
    (await post("outcomes", { outcomes: configured.outcomes })).ok,
    true,
  );
  assert.equal(
    (await post("round", { round: "Betrayal", minutes: 15, phase: 3 })).ok,
    true,
  );
  assert.equal(
    (await post("game-switch", { action: "card", open: true })).ok,
    true,
  );
  assert.equal(
    (await post("game-switch", { action: "power", open: true })).ok,
    true,
  );
  assert.equal(
    (await action(0, "power", { choice: 0 })).status,
    "NOT ELIGIBLE",
  );
  assert.equal((await action(2, "power", { choice: 0 })).status, "ACCEPTED");
  const selection = [
    "honour",
    "betray",
    "honour",
    "honour",
    "honour",
    "honour",
    "betray",
    "betray",
    "honour",
    "honour",
    "honour",
    "honour",
  ];
  const cards = await Promise.all(
    selection.map((choice, i) => action(i, "card", { choice })),
  );
  assert.ok(cards.every((o) => o.status === "ACCEPTED"));
  assert.equal(
    (await action(0, "card", { choice: "betray" })).status,
    "ALREADY TAKEN",
  );
  const pub = await call("/api/state", null, {
      authorization: "Bearer " + tokens[0],
    }),
    adminView = await call("/api/admin/game", null, admin);
  assert.equal(pub.game.cardCount, 12);
  assert.equal(pub.game.reveal, null);
  assert.ok(!JSON.stringify(pub).includes('"honour"'));
  assert.ok(!JSON.stringify(adminView).includes('"honour"'));
  assert.ok((await post("reveal-cards", {})).error);
  assert.equal(
    (
      await post("forced-betrayal", {
        alliance: "A4",
        forced: true,
        reason: "Card leaked",
      })
    ).ok,
    true,
  );
  assert.equal(
    (await post("game-switch", { action: "card", open: false })).ok,
    true,
  );
  assert.equal((await post("reveal-cards", {})).ok, true);
  assert.ok((await post("reveal-cards", {})).error);
  assert.equal(
    (
      await post("resolve-power", {
        team: 3,
        triggered: false,
        reason: "Did not trigger",
      })
    ).ok,
    true,
  );
  assert.ok(
    (
      await post("resolve-power", {
        team: 3,
        triggered: false,
        reason: "Again",
      })
    ).error,
  );
  const revealed = await call("/api/admin/state", null, admin);
  assert.deepEqual(
    revealed.game.reveal.map((x) => x.name),
    [
      "The Lone Defector",
      "The Unbroken Oath",
      "The Fallen Pact",
      "The Empty Throne",
    ],
  );
  const team1 = revealed.board.find((t) => t.id === 1);
  assert.equal(team1.treasury, 985);
  assert.equal(revealed.board.find((t) => t.id === 4).treasury, 1021);
  assert.equal(team1.scores[3], 83);
  assert.equal(revealed.board.find((t) => t.id === 2).treasury, 1040);
  assert.equal(revealed.board.find((t) => t.id === 3).treasury, 1010);
  assert.equal(revealed.board.find((t) => t.id === 10).treasury, 975);
  assert.equal(revealed.board.find((t) => t.id === 10).eliminated, true);
  const questions = Array.from({ length: 5 }, (_, i) => ({
    question: "Question " + i,
    answer: "answer " + i,
  }));
  assert.equal(
    (
      await post("puzzle", {
        team: 1,
        targetId: 2,
        questions,
        story: "A [[hidden]] word",
        code: "OMEGA",
        secret: "Secret payload",
        hints: ["Look closely"],
      })
    ).ok,
    true,
  );
  assert.ok(
    (
      await post("puzzle", {
        team: 3,
        targetId: 2,
        questions,
        story: "Another story",
        code: "OMEGA",
        secret: "Other",
        hints: [],
      })
    ).error,
  );
  assert.equal(
    (await post("round", { round: "Shadow Files", minutes: 30, phase: 4 })).ok,
    true,
  );
  for (const a of ["quiz", "code", "hint", "leak"])
    assert.equal(
      (await post("game-switch", { action: a, open: true })).ok,
      true,
    );
  let puzzleState = (
    await call("/api/state", null, { authorization: "Bearer " + tokens[0] })
  ).private.puzzle;
  assert.equal(puzzleState.story, null);
  assert.ok(
    !JSON.stringify(await call("/api/state")).includes("Secret payload"),
  );
  assert.ok(
    !JSON.stringify(
      await call("/api/state", null, { authorization: "Bearer " + tokens[1] }),
    ).includes("Secret payload"),
  );
  assert.equal(
    (
      await action(0, "quiz", {
        answers: ["wrong", "wrong", "wrong", "wrong", "wrong"],
      })
    ).status,
    "INCORRECT",
  );
  assert.equal(
    (await action(0, "quiz", { answers: questions.map((q) => q.answer) }))
      .status,
    "NOT ELIGIBLE",
  );
  assert.equal(
    (await post("reset-quiz", { team: 1, reason: "Retry after interruption" }))
      .ok,
    true,
  );
  assert.equal(
    (await action(0, "quiz", { answers: questions.map((q) => q.answer) }))
      .status,
    "ACCEPTED",
  );
  for (let i = 0; i < 4; i++)
    assert.equal(
      (await action(0, "code", { code: "wrong" })).status,
      "INCORRECT",
    );
  assert.equal((await action(0, "hint")).status, "ACCEPTED");
  assert.equal((await action(0, "code", { code: "OMEGA" })).status, "ACCEPTED");
  puzzleState = (
    await call("/api/state", null, { authorization: "Bearer " + tokens[0] })
  ).private.puzzle;
  assert.equal(puzzleState.secret, "Secret payload");
  assert.equal((await action(0, "leak")).status, "ACCEPTED");
  assert.equal((await action(0, "leak")).status, "ALREADY TAKEN");
  const afterLeak = await call("/api/admin/state", null, admin);
  assert.equal(afterLeak.game.leaks[0].secret, "Secret payload");
  assert.equal(afterLeak.board.find((t) => t.id === 2).scores[3], 62);
  assert.equal(afterLeak.board.find((t) => t.id === 1).treasury, 972);
  const ctl = (type, b = {}) => post("control", { type, ...b }),
    cmd = (i, type, b = {}) =>
      call(
        "/api/action",
        { requestId: id(), type, ...b },
        { authorization: "Bearer " + tokens[i] },
      ),
    read = (i) =>
      call("/api/state", null, { authorization: "Bearer " + tokens[i] });
  assert.ok((await call("/api/state")).error);
  assert.deepEqual(await call("/api/display"), { waiting: true });
  const roster = await call("/api/roster");
  assert.equal(roster.length, 12);
  assert.ok(roster.every((t) => Object.keys(t).sort().join(",") === "id,name"));
  for (const route of [
    "/api/admin/backup",
    "/api/admin/state",
    "/api/admin/teams",
  ]) {
    const response = await fetch(base + route, {
      headers: { authorization: "Bearer " + tokens[0] },
    });
    assert.equal(response.status, 403);
  }
  const backup = await call("/api/admin/backup", null, admin);
  assert.ok(backup.teams.every((t) => !Object.hasOwn(t, "code")));
  const screen = await call("/api/display", null, {
    authorization: "Bearer " + tokens[0],
  });
  assert.ok(screen.prices.length && !screen.board && !screen.members);
  assert.ok(!(await read(0)).members.some((t) => t.id === 4));
  assert.equal((await read(0)).board, undefined);
  assert.equal((await ctl("alliance", { team: 1 })).status, "Saved");
  assert.equal((await read(0)).members.length, 1);
  assert.equal((await cmd(0, "propose", { target: 2 })).status, "Accepted");
  const offer = (await read(1)).offers[0];
  assert.equal(
    (await cmd(1, "accept", { offer: offer.id })).status,
    "Accepted",
  );
  assert.equal(
    (await cmd(0, "transfer", { target: 2, asset: "Cash", amount: 10 })).status,
    "Accepted",
  );
  const queue = async (type, approve, patch = {}) => {
    const st = await call("/api/admin/state", null, admin);
    const q = st.requests.find(
      (q) => q.body.type === type && q.status === "Pending",
    );
    assert.ok(q, type);
    assert.equal(
      (await ctl("decision", { id: q.id, approve, patch })).status,
      "Saved",
    );
  };
  assert.equal((await cmd(0, "loan", { amount: 100 })).status, "Pending");
  assert.equal((await read(0)).me.liabilities, 0);
  await queue("loan", true, { amount: 80 });
  assert.equal((await read(0)).me.liabilities, 80);
  assert.equal((await cmd(0, "grant", { amount: 10 })).status, "Pending");
  await queue("grant", false);
  assert.equal(
    (
      await ctl("publishFile", {
        title: "Market report",
        intel: "Vault private",
        price: 2,
      })
    ).status,
    "Saved",
  );
  const f = (await read(0)).files[0];
  assert.equal(f.intel, undefined);
  await cmd(0, "file", { file: f.id, amount: 2 });
  await queue("file", true);
  assert.equal((await read(0)).files[0].intel, "Vault private");
  assert.equal((await read(1)).files[0].intel, undefined);
  assert.equal(
    (await cmd(0, "covert", { file: f.id, target: 4 })).status,
    "Accepted",
  );
  assert.ok((await cmd(0, "covert", { file: f.id, target: 4 })).error);
  assert.equal(
    (
      await ctl("resolution", {
        title: "Stimulus",
        effect: "Stimulus",
        amount: 5,
        target: 1,
      })
    ).status,
    "Saved",
  );
  const bill = (await read(0)).bills[0];
  await cmd(0, "ballot", { bill: bill.id, joint: true, choice: "FOR" });
  assert.ok((await read(1)).bills[0].voted);
  let before = (await read(0)).me.treasury;
  await ctl("finalizeVote", { id: bill.id });
  assert.equal((await read(0)).me.treasury, before + 5);
  assert.equal((await cmd(0, "betray")).status, "Pending");
  await queue("betray", true);
  assert.equal((await read(1)).members.length, 1);
  assert.ok(
    (await cmd(0, "transfer", { target: 2, asset: "Cash", amount: 1 })).error,
  );
  await ctl("phase", { turn: 2, mode: "War Phase", open: true });
  assert.equal((await read(0)).me.liabilities, 66.4);
  // ---- Admin tools: order undo and override, with the reason logged ----
  const treasury = async (i) => (await read(i)).me.treasury,
    close = (a, b, msg) =>
      assert.ok(Math.abs(a - b) < 1e-6, `${msg} (${a} vs ${b})`),
    adminState = () => call("/api/admin/state", null, admin),
    adminOrders = async () => (await adminState()).orders;
  // Team 2 is solo at this point, so its own cash is the whole story.
  const t0 = await treasury(1);
  assert.equal(
    (await cmd(1, "trade", { asset: "Gold", side: "buy", qty: 1000 })).status,
    "Accepted",
  );
  const o1 = (await adminOrders())[0];
  assert.equal(o1.undoable, true);
  assert.ok((await treasury(1)) < t0);
  assert.ok((await ctl("orderUndo", { id: o1.id, reason: "" })).error);
  assert.equal(
    (await ctl("orderUndo", { id: o1.id, reason: "Typo in quantity" })).status,
    "Saved",
  );
  close(await treasury(1), t0, "undo refunds the buyer");
  assert.equal(
    (await adminOrders()).find((o) => o.id === o1.id).status,
    "UNDONE",
  );
  assert.ok((await ctl("orderUndo", { id: o1.id, reason: "again" })).error);
  const auditLog = (await call("/api/admin/backup", null, admin)).audit;
  assert.ok(
    auditLog.some(
      (a) => a.action === "orderUndo" && a.after.reason === "Typo in quantity",
    ),
    "undo reason is in the audit log",
  );
  await cmd(1, "trade", { asset: "Gold", side: "buy", qty: 1000 });
  const o2 = (await adminOrders())[0];
  assert.equal(
    (
      await ctl("orderOverride", {
        id: o2.id,
        qty: 500,
        reason: "Team asked for half",
      })
    ).status,
    "Saved",
  );
  const afterOverride = await adminOrders(),
    fixed = afterOverride[0];
  assert.equal(fixed.qty, 500);
  assert.equal(fixed.overrideOf, o2.id);
  assert.equal(afterOverride.find((o) => o.id === o2.id).status, "UNDONE");
  close(await treasury(1), t0 - fixed.cost, "override charges the new order");
  // Once the units have been sold on, the earlier buy cannot be undone.
  await cmd(1, "trade", { asset: "Gold", side: "sell", qty: 500 });
  const t1 = await treasury(1);
  assert.ok((await ctl("orderUndo", { id: fixed.id, reason: "too late" })).error);
  close(await treasury(1), t1, "a refused undo changes nothing");

  // ---- Crisis cards: one click, price shock + cash + points, then a banner ----
  const board0 = (await adminState()).board.filter((r) => !r.eliminated),
    richest = board0.slice().sort((a, b) => b.net - a.net)[0],
    other = board0.find((r) => r.id !== richest.id);
  const rt = await treasury(richest.id - 1),
    ot = await treasury(other.id - 1),
    goldBefore = (await read(1)).prices.find((p) => p.asset === "Gold").price;
  assert.ok(
    (await ctl("crisisSave", { title: "Bad", text: "x", asset: "Nope", shock: 5, scope: "all" })).error,
  );
  assert.equal(
    (
      await ctl("crisisSave", {
        title: "Test shock",
        text: "Gold spikes and the richest nation is sanctioned.",
        asset: "Gold",
        shock: 50,
        scope: "richest",
        cash: -30,
        parameter: "1",
        points: -5,
      })
    ).status,
    "Saved",
  );
  const card = (await adminState()).crises.find((c) => c.title === "Test shock");
  assert.equal((await ctl("crisisPush", { id: card.id })).status, "Saved");
  close(await treasury(richest.id - 1), rt - 30, "only the richest team pays");
  close(await treasury(other.id - 1), ot, "other teams are untouched");
  assert.ok(
    (await read(1)).prices.find((p) => p.asset === "Gold").price > goldBefore,
    "price shock applied",
  );
  assert.equal((await read(1)).banner.title, "Test shock");
  assert.equal(
    (await call("/api/display", null, { authorization: "Bearer " + tokens[0] })).banner.title,
    "Test shock",
  );
  assert.ok((await ctl("crisisPush", { id: card.id })).error, "one push per card");
  assert.equal((await ctl("bannerClear")).status, "Saved");
  assert.equal((await read(1)).banner, null);

  // ---- Export: Excel workbook and CSV, never team codes or sealed choices ----
  const exp = await fetch(base + "/api/admin/export", { headers: admin });
  assert.equal(exp.status, 200);
  const xml = await exp.text();
  for (const sheet of ["Teams", "Trades", "WarOrders", "Audit", "Summit"])
    assert.ok(xml.includes(`ss:Name="${sheet}"`), sheet);
  const sheetCsv = await fetch(base + "/api/admin/export?sheet=Trades", { headers: admin });
  assert.ok((await sheetCsv.text()).includes("UNDONE"));
  assert.equal((await fetch(base + "/api/admin/export?sheet=Nope", { headers: admin })).status, 400);
  assert.equal((await fetch(base + "/api/admin/export", { headers: { authorization: "Bearer " + tokens[0] } })).status, 403);
  assert.ok(!xml.toLowerCase().includes("access code"));
  const exporter = require("../exporter");
  assert.ok(exporter.csv([["=HYPERLINK(1)", "+1", "@x", "ok"]]).includes("'=HYPERLINK"), "formula cells are neutralised");

  // ---- Dry run: 12 simulated teams, never touches the live game ----
  const seqBefore = (await adminState()).orders.length;
  const dry = await fetch(base + "/api/admin/dryrun?seed=7", { method: "POST", headers: { ...admin, "content-type": "application/json" }, body: "{}" });
  const dryReport = await dry.json();
  assert.equal(dryReport.ok, true, JSON.stringify(dryReport.checks.filter((c) => !c.pass)));
  assert.ok(dryReport.checks.length >= 10 && dryReport.podium.length === 3);
  assert.equal((await adminState()).orders.length, seqBefore, "live state untouched");
  assert.equal((await fetch(base + "/api/admin/dryrun", { method: "POST", headers: { authorization: "Bearer " + tokens[0] } })).status, 403);

  // ---- Round 6 War Room ----
  // Dissolve every treaty, then ally two teams on purpose to test the ally rule.
  for (let i = 1; i <= 12; i++) await ctl("alliance", { team: i });
  assert.equal(
    (await cmd(0, "wbuy", { items: [{ item: "Heavy Bomber", qty: 1 }] })).status,
    "ROUND CLOSED",
    "war is closed until the admin starts it",
  );
  assert.ok((await ctl("warSettings", { entrants: 1, penalty: 15, defeatsToEnd: 2 })).error);
  assert.equal((await ctl("warSettings", { entrants: 4, penalty: 15, defeatsToEnd: 2 })).status, "Saved");
  assert.equal((await ctl("warStart")).status, "Saved");
  assert.ok((await ctl("warStart")).error, "cannot start twice");
  assert.ok((await ctl("warSettings", { entrants: 5, penalty: 15, defeatsToEnd: 2 })).error, "settings lock at start");
  const war0 = (await adminState()).war,
    E = war0.board.map((x) => x.id),
    expected = (await adminState()).board.filter((r) => !r.eliminated && r.country).slice(0, 4).map((r) => r.id);
  assert.deepEqual(E, expected, "only the top four enter");
  const outsider = (await adminState()).board.find((r) => !E.includes(r.id)).id;
  const w = (id, type, body) => cmd(id - 1, type, body),
    buy = (id, list) => w(id, "wbuy", { items: list.map(([item, qty]) => ({ item, qty })) });
  assert.equal((await buy(outsider, [["Heavy Bomber", 1]])).status, "NOT ELIGIBLE");
  assert.equal((await buy(E[0], [["Laser Cannon", 1]])).status, "BAD ITEM");
  assert.equal((await buy(E[0], [["Heavy Bomber", 0]])).status, "BAD QTY");
  assert.equal((await buy(E[0], [["Heavy Bomber", 51]])).status, "BAD QTY");
  assert.equal((await w(E[0], "wbuy", { items: [] })).status, "BAD QTY");

  // A purchase inside the budget.
  let tb = await treasury(E[0] - 1);
  let r = await buy(E[0], [["Missile Shield", 2], ["Heavy Bomber", 2]]);
  assert.equal(r.status, "ACCEPTED");
  assert.equal(r.penalty, 0);
  close(await treasury(E[0] - 1), tb - (2 * 12 + 2 * 14), "purchase cost");
  // Over budget: $15B penalty, then the last-added units come off until it fits.
  const T = await treasury(E[1] - 1);
  r = await buy(E[1], [["Nuclear Strike", 5], ["Heavy Bomber", 3]]);
  const nukesKept = Math.min(5, Math.floor((T - 15) / 350));
  assert.equal(r.status, "ACCEPTED");
  assert.equal(r.penalty, 15);
  assert.equal(r.removed["Heavy Bomber"], 3, "last-added units go first");
  assert.equal(r.removed["Nuclear Strike"] || 0, 5 - nukesKept);
  close(await treasury(E[1] - 1), T - 15 - 350 * nukesKept, "penalty plus purchase");
  assert.ok(nukesKept >= 1, "test needs at least one nuclear unit");
  // Nuclear Strike is banned once IMF loans plus grants pass $250B.
  assert.equal((await w(E[2], "loan", { amount: 300 })).status, "Pending");
  await queue("loan", true);
  assert.equal((await buy(E[2], [["Nuclear Strike", 1]])).status, "NUKES BANNED");
  assert.equal((await buy(E[2], [["Missile Destroyer", 2]])).status, "ACCEPTED");
  assert.equal((await buy(E[3], [["Heavy Bomber", 1], ["Missile Destroyer", 1]])).status, "ACCEPTED");
  // Deploy: only owned units, and deployment costs money.
  const dep = (id, list) => w(id, "wdeploy", { items: list.map(([item, qty]) => ({ item, qty })) });
  assert.equal((await dep(E[0], [["Heavy Bomber", 3]])).status, "NO HOLDINGS");
  tb = await treasury(E[0] - 1);
  assert.equal((await dep(E[0], [["Heavy Bomber", 2], ["Missile Shield", 2]])).status, "ACCEPTED");
  close(await treasury(E[0] - 1), tb - 2 * 5, "deployment cost");
  assert.equal((await dep(E[2], [["Missile Destroyer", 2]])).status, "ACCEPTED");
  assert.equal((await dep(E[3], [["Missile Destroyer", 1]])).status, "ACCEPTED");
  assert.equal((await dep(E[1], [["Nuclear Strike", 1]])).status, "ACCEPTED");
  // Pause and resume.
  assert.equal((await ctl("warSwitch", { open: false })).status, "Saved");
  assert.equal((await dep(E[0], [["Heavy Bomber", 1]])).status, "ROUND CLOSED");
  assert.equal((await ctl("warSwitch", { open: true })).status, "Saved");

  // Attacks. Aggregates only are visible to everyone else.
  const atk = (id, target, list) => w(id, "wattack", { target, items: list.map(([item, qty]) => ({ item, qty })) });
  assert.equal((await atk(E[0], E[0], [["Heavy Bomber", 1]])).status, "BAD COUNTERPARTY");
  assert.equal((await atk(E[0], E[2], [["Missile Shield", 1]])).status, "BAD ITEM");
  assert.equal((await atk(E[0], E[2], [["Heavy Bomber", 3]])).status, "NO HOLDINGS");
  r = await atk(E[0], E[2], [["Heavy Bomber", 1]]);
  assert.equal(r.status, "ACCEPTED");
  assert.equal(r.damage, 100);
  assert.equal(r.defeated, false);
  assert.equal(r.defenseLeft, 90, "190 defense minus 100 attack");
  let boardNow = (await read(E[1] - 1)).war.board;
  assert.equal(boardNow.find((x) => x.id === E[2]).defense, 90);
  assert.equal(boardNow.find((x) => x.id === E[0]).attack, 100, "one bomber left, used one up");
  r = await atk(E[0], E[2], [["Heavy Bomber", 1]]);
  assert.equal(r.defeated, true, "defense at zero means defeated");
  assert.equal((await adminState()).board.find((x) => x.id === E[2]).eliminated, true);
  assert.equal((await atk(E[0], E[3], [["Heavy Bomber", 1]])).status, "NO HOLDINGS", "units are used up when launched");
  assert.equal((await atk(E[1], E[2], [["Nuclear Strike", 1]])).status, "BAD COUNTERPARTY", "cannot hit a defeated team");
  assert.ok((await w(E[2], "wbuy", { items: [{ item: "Heavy Bomber", qty: 1 }] })).error, "a defeated team is out of the game");
  // The second defeat ends the war by itself (the admin set it to two).
  const nukeHit = await atk(E[1], E[3], [["Nuclear Strike", 1]]);
  assert.equal(nukeHit.status, "ACCEPTED");
  assert.equal(nukeHit.damage, 500);
  assert.equal(nukeHit.defeated, true);
  assert.equal((await read(E[1] - 1)).war.ended, true);
  assert.equal((await buy(E[0], [["Heavy Bomber", 1]])).status, "ROUND CLOSED");
  const teamWar = (await read(E[0] - 1)).war;
  assert.equal(teamWar.fleets, undefined, "teams never see other fleets");
  assert.ok(teamWar.mine.owned["Heavy Bomber"] === 0);
  const screenWar = await call("/api/display", null, { authorization: "Bearer " + tokens[0] });
  assert.ok(screenWar.war.board.length === 4 && !screenWar.board);
  assert.ok(!JSON.stringify(screenWar).includes("Heavy Bomber"), "display shows aggregates only");
  assert.ok(
    (await adminState()).board.every((t) => t.treasury >= 0),
    "no negative cash after the war",
  );
  await ctl("phase", { turn: 2, mode: "Final Summit", open: false });
  // ---- Round 7 Final Summit: sealed Share or Betray ----
  const sw = (id, choice) => cmd(id - 1, "summit", { choice }),
    summitSheet = async () =>
      (await fetch(base + "/api/admin/export?sheet=Summit", { headers: admin })).text();
  assert.equal((await sw(E[0], "share")).status, "ROUND CLOSED", "closed until finalists are called");
  assert.ok((await ctl("summitFinalists", { teams: [E[0], E[0]] })).error, "two different teams");
  assert.ok((await ctl("summitFinalists", { teams: [E[0], E[2]] })).error, "a defeated team cannot be a finalist");
  assert.equal((await ctl("summitPrize", { prize: 20 })).status, "Saved");
  assert.ok((await ctl("summitPrize", { prize: 500 })).error);
  assert.equal((await ctl("summitFinalists")).status, "Saved");
  const liveBoard = (await adminState()).board.filter((r) => !r.eliminated && r.country),
    [F1, F2] = liveBoard.slice(0, 2).map((r) => r.id),
    bystander = liveBoard[2].id;
  assert.deepEqual((await adminState()).summit.finalists.map((f) => f.id), [F1, F2], "top two by composite");
  assert.equal((await sw(bystander, "share")).status, "NOT ELIGIBLE");
  assert.equal((await sw(F1, "maybe")).status, "BAD ITEM");
  assert.equal((await sw(F1, "betray")).status, "ACCEPTED");
  assert.equal((await sw(F1, "share")).status, "ALREADY TAKEN", "a choice cannot be changed");
  // Nothing about the choice leaks before the reveal.
  const noLeak = (v, label) => assert.ok(!/betray|share/.test(JSON.stringify(v)), label);
  noLeak((await adminState()).summit, "admin view stays sealed");
  noLeak((await read(F2 - 1)).summit, "the other finalist cannot see it");
  noLeak((await call("/api/display", null, { authorization: "Bearer " + tokens[0] })).summit, "display stays sealed");
  noLeak((await call("/api/admin/backup", null, admin)).summit, "backup stays sealed");
  assert.ok((await summitSheet()).includes("not revealed"));
  assert.equal((await read(F1 - 1)).summit.submitted, true);
  assert.equal((await read(F2 - 1)).summit.submitted, false);
  assert.equal((await adminState()).summit.lockedIn, 1);
  // Reveal and settlement guards.
  assert.ok((await ctl("summitReveal")).error, "both must lock in");
  assert.ok((await ctl("summitReveal", { fill: "share" })).error, "filling needs a reason");
  assert.ok((await ctl("settle")).error, "settle waits for the reveal");
  assert.ok((await ctl("summitPrize", { prize: 30 })).error, "prize locks once choices exist");
  const beforeReveal = (await adminState()).board;
  assert.equal(
    (await ctl("summitReveal", { fill: "share", reason: "Finalist did not respond" })).status,
    "Saved",
  );
  const afterReveal = (await adminState()).board,
    gain = (id) =>
      afterReveal.find((r) => r.id === id).composite - beforeReveal.find((r) => r.id === id).composite;
  close(gain(F1), 20, "the betrayer takes the whole prize");
  close(gain(F2), 0, "the other finalist gets nothing");
  const finalResult = (await adminState()).summit.result;
  assert.equal(finalResult.outcome, "betray-share");
  assert.ok((await ctl("summitReveal")).error, "reveal happens once");
  assert.equal((await sw(F2, "betray")).status, "ROUND CLOSED");
  assert.equal(
    (await call("/api/display", null, { authorization: "Bearer " + tokens[0] })).summit.result.outcome,
    "betray-share",
  );
  assert.ok(!(await summitSheet()).includes("not revealed"));
  assert.ok(
    (await call("/api/admin/backup", null, admin)).audit.some(
      (a) => a.action === "summit reveal" && a.after.reason === "Finalist did not respond",
    ),
  );
  // Payout table for every pair of choices.
  const summitRules = require("../summit");
  for (const [a, c, outcome, pa, pc] of [
    ["share", "share", "share-share", 10, 10],
    ["betray", "share", "betray-share", 20, 0],
    ["share", "betray", "betray-share", 0, 20],
    ["betray", "betray", "betray-betray", 0, 0],
  ]) {
    const sim = {
        teams: [{ id: 1, name: "A", country: "" }, { id: 2, name: "B", country: "" }],
        portal: { mode: "Final Summit" },
        audit: [],
        summit: { prize: 20 },
      },
      fake = { rows: () => [], news() {}, countries: [] };
    summitRules.admin(sim, { type: "summitFinalists", teams: [1, 2] }, fake);
    summitRules.act(sim, sim.teams[0], { choice: a });
    summitRules.act(sim, sim.teams[1], { choice: c });
    summitRules.admin(sim, { type: "summitReveal" }, fake);
    assert.equal(sim.summit.result.outcome, outcome);
    assert.deepEqual(
      [sim.teams[0].summitBonus, sim.teams[1].summitBonus],
      [pa, pc],
      `${a}+${c}`,
    );
  }

  assert.ok(
    (await cmd(0, "trade", { asset: "Gold", side: "buy", qty: 100 })).error,
  );
  await ctl("settle");
  assert.equal((await read(0)).me.liabilities, 0);
  assert.ok((await ctl("news", { text: "late" })).error);
  await call("/api/logout", {}, { authorization: "Bearer " + tokens[0] });
  assert.ok((await read(0)).error);
  assert.ok((await post("reset", { pin: "wrong", confirm: "RESET" })).error);
  assert.ok((await read(1)).me);
  assert.ok((await post("reset", { pin, confirm: "RESET" })).ok);
  assert.ok((await read(1)).error);
  console.log(
    "Passed scoped access, legacy cards/dossiers, alliance revocation, funding, vault, UN, order undo/override, crisis cards, export, dry run, War Room weapons rules, Final Summit, settlement, and logout.",
  );
}
run()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => {
    child.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  });
