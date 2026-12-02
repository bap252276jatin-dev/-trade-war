"use strict";
const $ = (s) => document.querySelector(s),
  esc = (v) =>
    String(v ?? "").replace(
      /[&<>"']/g,
      (x) =>
        ({
          "&": "&amp;",
          "<": "&lt;",
          ">": "&gt;",
          '"': "&quot;",
          "'": "&#39;",
        })[x],
    );
const money = (n) =>
  "$" +
  Number(n).toLocaleString("en-US", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }) +
  "B";
const num = (n) => Number(n).toLocaleString("en-US");
const pct = (c) =>
  Math.abs(c) < 0.00005
    ? "– 0.00%"
    : (c > 0 ? "▲ +" : "▼ ") + (c * 100).toFixed(2) + "%";
let skew = 0; // server clock minus browser clock, so timers follow server time
const badge =
  '<span class="badge"><img src="/udyamita-logo.png" alt="Udyamita" onerror="this.parentNode.textContent=\'✺ Udyamita\'"></span>';
let sortBy = "composite",
  state,
  tab = "Overview",
  projector = false,
  key = "",
  epoch = 0,
  ver = 0,
  waiting = false,
  toastTimer;
const role = () =>
  location.hash === "#/admin"
    ? "admin"
    : location.hash === "#/display"
      ? "display"
      : "team";
const token = () => localStorage.getItem("samrajya-token") || "",
  pin = () => sessionStorage.getItem("samrajya-pin") || "";
async function api(path, data) {
  const r = await fetch(path, {
    method: data ? "POST" : "GET",
    cache: "no-store",
    headers: {
      "content-type": "application/json",
      ...(role() === "admin"
        ? { "x-admin-pin": pin() }
        : {
            authorization: "Bearer " + token(),
            ...(role() === "display" && pin() ? { "x-admin-pin": pin() } : {}),
          }),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  const serverDate = Date.parse(r.headers.get("date") || "");
  if (serverDate) skew = serverDate - Date.now();
  const v = await r.json();
  if (!r.ok && arguments[2] === true)
    return { error: v.error || "Request failed" };
  if (!r.ok)
    throw Object.assign(Error(v.error || "Request failed"), {
      status: r.status,
    });
  return v;
}
function toast(s) {
  $("#toast").textContent = s;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("#toast").textContent = ""), 4000);
}
const options = (items) =>
  items
    .map((x) =>
      Array.isArray(x)
        ? '<option value="' + esc(x[0]) + '">' + esc(x[1]) + "</option>"
        : "<option>" + esc(x) + "</option>",
    )
    .join("");
const select = (name, label, items) =>
  "<label>" +
  esc(label) +
  '<select name="' +
  name +
  '">' +
  options(items) +
  "</select></label>";
const input = (name, label, type = "text", value = "", extra = "required") =>
  "<label>" +
  esc(label) +
  '<input name="' +
  name +
  '" type="' +
  type +
  '" value="' +
  esc(value) +
  '" ' +
  extra +
  "></label>";
const form = (type, title, fields, button, hint = "") =>
  '<form class="portal-card" data-command="' +
  type +
  '"><h3>' +
  esc(title) +
  "</h3>" +
  (hint ? "<p>" + esc(hint) + "</p>" : "") +
  fields +
  '<button class="button primary">' +
  esc(button) +
  "</button></form>";
const card = (title, body) =>
  '<article class="portal-card"><h3>' +
  esc(title) +
  "</h3>" +
  body +
  "</article>";
const metric = (l, v) =>
  '<div class="metric"><span>' +
  esc(l) +
  "</span><strong>" +
  esc(v) +
  "</strong></div>";
const names = ["Military", "Economy", "Tech", "Diplomacy", "Stability"];
const holdingsList = (inv) => {
  const held = Object.entries(inv || {}).filter(([, n]) => n > 0);
  return (
    '<div class="holdings"><span>Commodities</span>' +
    (held.length
      ? held
          .map(
            ([a, n]) =>
              '<span class="chip"><b>' + esc(a) + "</b> " + num(n) + "</span>",
          )
          .join("")
      : '<span class="chip empty">None held</span>') +
    "</div>"
  );
};
const groupHeld = (asset) =>
  state.members.reduce((n, t) => n + (t.inventory?.[asset] || 0), 0);
const groupCash = () => state.members.reduce((n, t) => n + t.treasury, 0);
const exchangeRows = (withHeld) =>
  state.prices
    .map((p) => {
      const held = withHeld ? groupHeld(p.asset) : 0;
      return (
        '<div class="metric"><span>' +
        esc(p.asset) +
        (held ? '<small class="held">you hold ' + num(held) + "</small>" : "") +
        '</span><strong>$' +
        num(p.price) +
        ' <em class="chg ' +
        (p.change > 0.00005 ? "up" : p.change < -0.00005 ? "down" : "") +
        '">' +
        pct(p.change) +
        "</em></strong></div>"
      );
    })
    .join("");
// One plain-language line telling a team what to do right now.
function nowCard() {
  const m = state.mode,
    ph = state.phase;
  let head, text, go;
  const sm = state.summit,
    wr = state.war;
  if (m === "Final Summit" && sm.finalist && !sm.result && !sm.submitted) {
    head = "You are a finalist";
    text = "Choose Share or Betray. Your choice is secret and final.";
    go = "Final Summit";
  } else if (m === "Final Summit" && sm.finalist && !sm.result) {
    head = "Choice locked in";
    text = "Waiting for the other finalist and the reveal.";
    go = "Final Summit";
  } else if (m === "Final Summit" && sm.result) {
    head = "The Final Summit is decided";
    text = outcomeText[sm.result.outcome];
    go = "Finance & UN";
  } else if (m === "Final Summit") {
    head = "Final Summit";
    text = sm.finalists.length
      ? "Two finalists are deciding. Settle with allies and repay your debt."
      : "Trading is over. Settle with allies and repay your debt.";
    go = "Finance & UN";
  } else if (m === "War Phase" && wr.started && wr.entrant && !wr.defeated && !wr.ended) {
    head = "War Room is open";
    text = "Buy, deploy and attack. Defense at zero means defeat.";
    go = "War Room";
  } else if (m === "War Phase") {
    head = wr.ended ? "The war is over" : wr.started ? "You are watching the war" : "War is about to begin";
    text = wr.started ? "Follow the battle in the War Room." : "Wait for the organizers to open the War Room.";
    go = "War Room";
  } else if (ph === 3) {
    head = "Sealed card round";
    text = "Choose Honour or Betray. You can choose only once.";
    go = "Round actions";
  } else if (ph === 4) {
    head = "Shadow Files round";
    text = "Clear the quiz first, then enter your decryption code.";
    go = "Round actions";
  } else if (ph === 5) {
    head = "Lending and UN round";
    text = "Apply for a loan or grant, and cast your vote.";
    go = "Finance & UN";
  } else if (state.open) {
    head = "Market is open";
    text = "Buy or sell commodities in the Bazaar.";
    go = "Bazaar";
  } else {
    head = "Standing by";
    text = "Waiting for the organizers to open the next round.";
  }
  const offer = state.offers.some((o) => o.to === state.me.id);
  return (
    '<section class="now"><div class="kicker">What to do now</div><h3>' +
    esc(head) +
    "</h3><p>" +
    esc(text) +
    "</p>" +
    (offer
      ? '<p class="alert-line">You have a treaty offer waiting.</p><button type="button" class="btn2" data-tab="Diplomacy">Open Diplomacy</button> '
      : "") +
    (go
      ? '<button type="button" class="btn2 go" data-tab="' +
        esc(go) +
        '">Go to ' +
        esc(go) +
        " →</button>"
      : "") +
    "</section>"
  );
}
const buildStats = (t) =>
  card(
    t.flag + " " + (t.country || t.name),
    '<div class="kicker">' +
      esc(t.name) +
      "</div>" +
      metric("Cash", money(t.treasury)) +
      metric("Commodity holdings", money(t.holdings)) +
      metric("Debt", money(t.liabilities)) +
      metric("Net worth", money(t.net)) +
      holdingsList(t.inventory) +
      t.scores
        .map(
          (v, i) =>
            '<div class="metric">' +
            names[i] +
            '<meter min="0" max="100" value="' +
            v +
            '"></meter>' +
            v +
            "</div>",
        )
        .join(""),
  );
function login(admin, roster = []) {
  $("#app").innerHTML =
    '<div class="login-world"><div class="entry"><section class="entry-art"><div>' +
    badge +
    '<h1>SAMRAJYA</h1><h2>Trade &amp; War</h2></div><img class="palace-scene" src="/palace.svg" alt=""><div class="kicker art-foot">✦ &nbsp; Rise of Empires &nbsp; ✦</div></section><form class="entry-form"><div class="kicker">Royal Secretariat &nbsp; / &nbsp; Access</div><h2>' +
    (admin ? "Organizer access" : "Team Login Portal") +
    "</h2><p>" +
    (admin
      ? "Sign in to the control room."
      : "Select your delegation and enter your private team code.") +
    "</p>" +
    (admin
      ? ""
      : select(
          "name",
          "Delegation",
          roster.map((t) => t.name),
        )) +
    input(
      "code",
      admin ? "Admin PIN" : "Secret team code",
      "password",
      "",
      'required autocomplete="current-password"',
    ) +
    '<p class="auth-error" role="alert"></p><button class="button primary wide">' +
    (admin ? "Open Admin Panel" : "Enter War Room") +
    " &nbsp; →</button></form></div></div>";
  $(".entry-form").onsubmit = async (e) => {
    e.preventDefault();
    const b = Object.fromEntries(new FormData(e.target));
    try {
      if (admin) {
        sessionStorage.setItem("samrajya-pin", b.code);
        await api("/api/admin/state");
      } else {
        const r = await api("/api/login", b);
        localStorage.setItem("samrajya-token", r.token);
      }
      tab = "Overview";
      key = "";
      await load(true);
    } catch (err) {
      if (admin) sessionStorage.removeItem("samrajya-pin");
      $(".auth-error").textContent = err.message;
    }
  };
}
function news() {
  return card(
    "News wire",
    state.news.length
      ? state.news
          .slice(0, 8)
          .map((n) => "<p>" + esc(n.text) + "</p>")
          .join("")
      : "<p>No bulletins yet.</p>",
  );
}
const teams = (other = false) =>
  state.roster
    .filter((t) => !other || t.id !== state.me?.id)
    .map((t) => [t.id, t.name + (t.country ? " · " + t.country : "")]);
const assets = () => state.prices.map((a) => a.asset);
const currentView = "admin",
  refresh = () => load(true),
  admin = () => {},
  paint = () => {},
  title = () => "",
  teamSummary = () => "",
  openLogin = () => route();
function overview() {
  let m = state.members;
  return (
    nowCard() +
    (m.length > 1
      ? '<section class="bloc"><div class="kicker">ALLIANCE BLOC ACTIVE</div><h3>' +
        m
          .map((x) => esc(x.flag + " " + (x.country || x.name)))
          .join(" &nbsp;·&nbsp; ") +
        "</h3>" +
        metric("Pooled cash", money(m.reduce((n, t) => n + t.treasury, 0))) +
        metric(
          "Combined power",
          m.reduce((n, t) => n + t.scores.reduce((a, b) => a + b, 0), 0),
        ) +
        "</section>"
      : '<div class="kicker">Individual command</div>') +
    '<div class="tiles">' +
    m.map(buildStats).join("") +
    "</div>" +
    news()
  );
}
function market() {
  return (
    '<div class="forms">' +
    card(
      "Live exchange",
      exchangeRows(true),
    ) +
    form(
      "trade",
      "Market order",
      select("side", "Side", ["buy", "sell"]) +
        select("asset", "Commodity", assets()) +
        input(
          "qty",
          "Units (multiples of 100)",
          "number",
          1000,
          'min="100" step="100" required',
        ) +
        '<div class="chips quick">' +
        [1000, 10000, 100000]
          .map(
            (n) =>
              '<button type="button" class="btn2" data-qty="' +
              n +
              '">' +
              num(n) +
              "</button>",
          )
          .join("") +
        '<button type="button" class="btn2" data-qty="max">Max</button></div><p class="estimate" aria-live="polite"></p>',
      "Place order",
    ) +
    form(
      "bid",
      state.members.length > 1 ? "Coordinated bloc bid" : "Market bid",
      select("asset", "Commodity", assets()) +
        input("qty", "Units", "number", 100, 'step="100" min="100" required') +
        input("limit", "Maximum unit price ($)", "number", 1000000),
      "Submit bid",
      "Fills at market price if within your limit.",
    ) +
    "</div>"
  );
}
function diplomacy() {
  let m = state.members;
  return (
    '<div class="forms">' +
    (m.length > 1
      ? form(
          "transfer",
          "Transfer to an ally",
          select(
            "target",
            "Recipient",
            m.filter((x) => x.id !== state.me.id).map((x) => [x.id, x.name]),
          ) +
            select("asset", "Resource", ["Cash", ...assets()]) +
            input("amount", "Amount ($B for cash)", "number", 1),
          "Transfer",
        ) +
        form("break", "Leave the alliance", "", "Dissolve alliance") +
        form(
          "betray",
          "Covert betrayal",
          "",
          "Request betrayal",
          "Seize part of the shared resources and dissolve the pact.",
        )
      : "") +
    form(
      "propose",
      "Propose a treaty",
      select(
        "target",
        "Solo delegation",
        teams(true).filter(
          ([id]) => !state.roster.find((x) => x.id === id).alliance,
        ),
      ),
      "Send proposal",
    ) +
    state.offers
      .filter((o) => o.to === state.me.id)
      .map((o) =>
        form(
          "accept",
          "Treaty from " + state.roster.find((t) => t.id === o.from).name,
          input("offer", "", "hidden", o.id),
          "Accept treaty",
        ),
      )
      .join("") +
    "</div>"
  );
}
function files() {
  return (
    '<div class="forms">' +
    state.files
      .map((f) =>
        f.intel
          ? form(
              "covert",
              "Shadow Vault · " + f.title,
              input("file", "", "hidden", f.id) +
                select("target", "Rival delegation", teams(true)),
              f.used ? "Operation spent" : "Execute operation",
              f.intel,
            )
          : form(
              "file",
              f.title,
              input("file", "", "hidden", f.id) +
                input(
                  "amount",
                  "Offer ($B)",
                  "number",
                  f.price,
                  'step=".1" min=".1" required',
                ),
              "Request file",
              "Encrypted · asking price " + money(f.price),
            ),
      )
      .join("") +
    (state.files.length
      ? ""
      : card("Shadow Vault", "<p>No files are on offer yet.</p>")) +
    "</div>"
  );
}
function finance() {
  return (
    '<div class="forms">' +
    form(
      "loan",
      "IMF loan",
      input("amount", "Principal ($B)", "number", 100),
      "Apply for loan",
    ) +
    form(
      "grant",
      "Development grant",
      input("amount", "Request ($B)", "number", 50),
      "Apply for grant",
      "One grant per team, subject to the configured cap.",
    ) +
    form(
      "repay",
      "Debt settlement",
      input("amount", "Repayment ($B)", "number", 50),
      "Repay debt",
    ) +
    state.bills
      .map((b) =>
        b.result
          ? card(b.title, esc(b.result))
          : form(
              "ballot",
              b.title,
              input("bill", "", "hidden", b.id) +
                select("choice", "Vote", ["FOR", "AGAINST", "ABSTAIN"]) +
                (state.members.length > 1
                  ? select("joint", "Representation", [
                      ["", "My country"],
                      ["yes", "Whole alliance"],
                    ])
                  : ""),
              b.voted ? "Vote recorded" : "Cast vote",
              b.effect,
            ),
      )
      .join("") +
    "</div>"
  );
}
// ---------- Round 6 War Room (team phone) ----------
const qtyOptions = (max) =>
  Array.from({ length: max + 1 }, (_, i) => "<option>" + i + "</option>").join("");
const wrow = (name, info, max, disabled = false) =>
  '<label class="wrow"><span><b>' +
  esc(name) +
  "</b><small>" +
  esc(info) +
  '</small></span><select name="w:' +
  esc(name) +
  '"' +
  (disabled ? " disabled" : "") +
  ' aria-label="' +
  esc(name) +
  ' quantity">' +
  qtyOptions(max) +
  "</select></label>";
const battlefield = (w = state.war) =>
  card(
    "Battlefield",
    w.board.length
      ? w.board
          .map(
            (x) =>
              '<div class="metric troop' +
              (x.defeated ? " down" : "") +
              '"><span>' +
              esc(x.flag) +
              " " +
              esc(x.country) +
              (x.defeated ? " · DEFEATED" : "") +
              "</span><strong>ATK " +
              num(x.attack) +
              " · DEF " +
              num(x.defense) +
              "</strong></div>",
          )
          .join("") +
        "<p class=\"hint\">The war ends when " +
        w.defeatsToEnd +
        " nations are defeated.</p>"
      : "<p>No nations have entered yet.</p>",
  );
const warReports = (w) =>
  w.log.length
    ? card("War reports", w.log.map((l) => "<p>" + esc(l.text) + "</p>").join(""))
    : "";
function war() {
  const w = state.war,
    me = state.me;
  if (!w.started)
    return card("War Room", "<p>The war has not begun. Wait for the organizers to open it.</p>");
  if (w.ended)
    return card("The war is over", "<p>Final reports are below.</p>") + battlefield() + warReports(w);
  if (!w.entrant)
    return (
      card("You are watching", "<p>Only the strongest nations were chosen to fight. Follow the battle here.</p>") +
      battlefield() +
      warReports(w)
    );
  if (w.defeated || me.eliminated)
    return card("Your nation has fallen", "<p>You are out of the war. Follow the battle here.</p>") + battlefield() + warReports(w);
  const mine = w.mine,
    own = (n) => mine.owned[n] || 0,
    ready = (n) => own(n) - (mine.deployed[n] || 0),
    cat = w.catalogue,
    undeployed = cat.filter((c) => ready(c.name) > 0),
    strikers = cat.filter((c) => c.attack > 0 && (mine.deployed[c.name] || 0) > 0),
    foes = w.board.filter((x) => !x.defeated && x.id !== me.id && !state.members.some((m) => m.id === x.id));
  return (
    (w.open ? "" : card("War paused", "<p>The organizers have paused the war. Orders are closed for now.</p>")) +
    card(
      "Your forces",
      metric("Strike power ready", num(mine.attack)) +
        metric("Defense left", num(mine.defense)) +
        metric("Cash", money(me.treasury)) +
        holdingsLine("Owned", mine.owned) +
        holdingsLine("Deployed", mine.deployed),
    ) +
    form(
      "wbuy",
      "Buy weapons",
      cat
        .map((c) =>
          wrow(
            c.name,
            c.branch + " · $" + c.acquire + "B · ATK " + c.attack + " · DEF " + c.defense,
            10,
            c.name === "Nuclear Strike" && w.nukesBanned,
          ),
        )
        .join("") + '<p class="wcost" aria-live="polite"></p>',
      "Buy",
      "Weapons in a bought list must fit your cash. If they do not, you pay a $" +
        w.penalty +
        "B penalty and the last units on the list are removed." +
        (w.nukesBanned ? " Nuclear Strike is banned for you because of IMF funding." : ""),
    ) +
    (undeployed.length
      ? form(
          "wdeploy",
          "Deploy weapons",
          undeployed
            .map((c) =>
              wrow(c.name, "Ready: " + ready(c.name) + " · deploy $" + c.deploy + "B", Math.min(10, ready(c.name))),
            )
            .join("") + '<p class="wcost" aria-live="polite"></p>',
          "Deploy",
          "Only deployed units count. Defense stays in place. Attack units are used up when launched.",
        )
      : card("Deploy weapons", "<p>Buy weapons first. Units you own but have not deployed will appear here.</p>")) +
    (strikers.length && foes.length
      ? form(
          "wattack",
          "Launch an attack",
          select("target", "Target nation", foes.map((x) => [x.id, x.flag + " " + x.country + " · DEF " + num(x.defense)])) +
            strikers
              .map((c) => wrow(c.name, "Deployed: " + mine.deployed[c.name] + " · ATK " + c.attack + " each", Math.min(10, mine.deployed[c.name])))
              .join("") +
            '<p class="wcost" aria-live="polite"></p>',
          "Attack",
          "Attack points are taken off the target's defense. At zero, that nation is defeated.",
        )
      : card("Launch an attack", "<p>" + (strikers.length ? "No enemy nation can be attacked right now." : "Deploy attack weapons to launch a strike.") + "</p>")) +
    battlefield() +
    warReports(w)
  );
}
const holdingsLine = (label, inv) => {
  const held = Object.entries(inv || {}).filter(([, n]) => n > 0);
  return (
    '<div class="holdings"><span>' + esc(label) + "</span>" +
    (held.length
      ? held.map(([a, n]) => '<span class="chip"><b>' + esc(a) + "</b> " + num(n) + "</span>").join("")
      : '<span class="chip empty">None</span>') +
    "</div>"
  );
};
function updateWar(f) {
  const out = f.querySelector(".wcost");
  if (!out || !state?.war) return;
  const cat = state.war.catalogue,
    type = f.dataset.command,
    picks = [...f.querySelectorAll("select[name^='w:']")]
      .map((s) => [cat.find((c) => c.name === s.name.slice(2)), Number(s.value)])
      .filter(([c, q]) => c && q > 0);
  out.className = "wcost";
  if (!picks.length) return void (out.textContent = "Choose how many units.");
  if (type === "wattack") {
    const power = picks.reduce((n, [c, q]) => n + c.attack * q, 0),
      t = state.war.board.find((x) => x.id === Number(f.elements.target.value));
    out.textContent =
      "Strike power " + num(power) + (t ? " against defense " + num(t.defense) + (power >= t.defense ? " · this would defeat them" : "") : "");
    return;
  }
  const cost = picks.reduce((n, [c, q]) => n + q * (type === "wbuy" ? c.acquire : c.deploy), 0);
  out.textContent = "Cost " + money(cost) + " · your cash " + money(state.me.treasury);
  if (cost > state.me.treasury) {
    out.classList.add("warn");
    out.textContent +=
      type === "wbuy"
        ? " · Over budget: $" + state.war.penalty + "B penalty and the last units are removed."
        : " · Not enough cash.";
  }
}

// ---------- Round 7 Final Summit (finalists only) ----------
const outcomeText = {
  "share-share": "Both finalists chose Share. The prize is split equally.",
  "betray-share": "One finalist betrayed the other and takes the whole prize.",
  "betray-betray": "Both finalists chose Betray. Nobody wins the prize.",
};
const summitResult = (m) =>
  m.result
    ? card(
        "The result",
        "<p>" + esc(outcomeText[m.result.outcome]) + "</p>" +
          Object.entries(m.result.choices)
            .map(([c, v]) => metric(c, v.toUpperCase() + " · +" + (m.result.awards[c] || 0) + " points"))
            .join(""),
      )
    : "";
function finale() {
  const m = state.summit,
    names = m.finalists.map((f) => f.flag + " " + f.country).join(" vs ");
  if (m.result) return summitResult(m);
  if (state.me.eliminated) return card("Final Summit", "<p>You are out of the game.</p>");
  if (m.submitted)
    return card(
      "Your choice is locked in",
      "<p>You cannot change it. " + m.lockedIn + " of 2 finalists have locked in. The organizers will reveal both choices together.</p>",
    );
  const pick = (choice, label, hint) =>
    '<form class="portal-card" data-command="summit"><h3>' + esc(label) + "</h3><p>" + esc(hint) +
    '</p><input type="hidden" name="choice" value="' + choice + '"><button class="button primary">Lock in ' + esc(label) + "</button></form>";
  return (
    card("The finalists", "<p>" + esc(names) + "</p><p>Prize: " + num(m.prize) + " points. Choose in secret. Your choice cannot be changed.</p>") +
    pick("share", "Share", "If both share, the prize is split equally.") +
    pick("betray", "Betray", "If only you betray, you take the whole prize. If both betray, nobody wins.")
  );
}

function standings() {
  return (
    '<button class="btn2" id="project">' +
    (projector ? "Exit projector view" : "Open projector view") +
    "</button> " +
    select("sort", "Rank by", [
      [sortBy, sortBy === "net" ? "Net worth" : "Composite score"],
      ...(sortBy === "net"
        ? [["composite", "Composite score"]]
        : [["net", "Net worth"]]),
    ]) +
    '<div class="tiles">' +
    state.board
      .slice()
      .sort((a, b) => b[sortBy] - a[sortBy])
      .map(
        (t, i) =>
          "<section><h3>#" +
          (i + 1) +
          " · " +
          esc(t.name) +
          "</h3>" +
          metric("Composite", t.composite.toFixed(2)) +
          metric("Alliance", t.alliance || "Solo") +
          buildStats(t) +
          card(
            "Loan breakdown",
            state.loans
              .filter((l) => l.borrower === t.id || l.lender === t.id)
              .map((l) =>
                metric(
                  l.kind + " · " + (l.borrower === t.id ? "borrowed" : "lent"),
                  money(l.balanceCents / 1e11),
                ),
              )
              .join("") || "No loans",
          ) +
          "</section>",
      )
      .join("") +
    "</div>"
  );
}
const teamSel = () => select("team", "Team", teams()),
  targetSel = () => select("target", "Target", teams());
function control() {
  return (
    '<div class="forms">' +
    form(
      "phase",
      "Game clock",
      select("chapter", "Round actions", [
        [state.phase, "Current chapter " + state.phase],
        [0, "None"],
        [3, "Betrayal cards"],
        [4, "Dossier clearance"],
        [5, "Lending"],
      ]) +
        select("mode", "Phase", [
          state.mode,
          ...["Normal", "Alliance Phase", "War Phase", "Final Summit"].filter(
            (x) => x !== state.mode,
          ),
        ]) +
        input("turn", "Round", "number", state.turn) +
        select(
          "open",
          "Market",
          state.open ? ["Open", "Closed"] : ["Closed", "Open"],
        ),
      "Apply phase",
    ) +
    form(
      "settle",
      "Final Summit",
      "",
      "Settle and lock results",
      "Close treaties and settle outstanding debt at the end of the summit.",
    ) +
    form(
      "news",
      "Issue a bulletin",
      input("text", "Headline") +
        select("asset", "Optional price shock", ["", ...assets()]) +
        input("shock", "Shock (%)", "number", 0),
      "Broadcast",
    ) +
    form(
      "alliance",
      "Alliance override",
      teamSel() +
        select("target", "Partner", [["", "Dissolve alliance"], ...teams()]),
      "Update alliance",
    ) +
    form(
      "settings",
      "Rules",
      Object.entries(state.settings)
        .map(([k, v]) =>
          input(
            k,
            {
              steal: "Betrayal theft (%)",
              penalty: "Betrayal diplomacy penalty",
              interest: "Interest per round (%)",
              defaultPenalty: "Default stability penalty",
              grantCap: "Grant cap ($B)",
              grantBoost: "Grant economy boost",
              grantStability: "Minimum stability for grants",
            }[k],
            "number",
            v,
          ),
        )
        .join(""),
      "Save rules",
    ) +
    form(
      "publishFile",
      "Create Shadow File",
      input("title", "Public title") +
        input("intel", "Private decrypted intel") +
        input("price", "Asking price ($B)", "number", 10),
      "Publish encrypted file",
    ) +
    form(
      "resolution",
      "Publish resolution",
      input("title", "Resolution title") +
        select("effect", "Effect", [
          "Trade embargo",
          "Arms freeze",
          "Stimulus",
          "Sanctions",
        ]) +
        input("amount", "Economic effect ($B)", "number", 10) +
        targetSel(),
      "Publish vote",
    ) +
    state.bills
      .filter((b) => !b.result)
      .map((b) =>
        form(
          "finalizeVote",
          b.title,
          input("id", "", "hidden", b.id),
          "Finalize ballot",
          b.count + " votes",
        ),
      )
      .join("") +
    "</div>"
  );
}
function editor() {
  const optional = (name, label, type = "number") =>
    input(name, label, type, "", "");
  return (
    '<div class="forms">' +
    form(
      "teamMode",
      "Team controls",
      teamSel() +
        select("mode", "Phase override", [
          ["", "Follow global phase"],
          "Normal",
          "Alliance Phase",
          "War Phase",
        ]) +
        select("market", "Trading override", [
          ["", "Follow global market"],
          "Open",
          "Closed",
        ]),
      "Save overrides",
    ) +
    form(
      "editor",
      "Edit delegation",
      teamSel() +
        select("country", "Country", ["", ...state.countries]) +
        optional("cash", "New cash ($B)") +
        select("asset", "Commodity", assets()) +
        optional("qty", "New quantity") +
        select(
          "parameter",
          "Parameter",
          names.map((v, i) => [i, v]),
        ) +
        optional("score", "New parameter score") +
        optional("judge", "Judges score") +
        optional("code", "Replacement 4-digit code", "password"),
      "Save delegation",
      "Leave optional fields empty to keep existing values.",
    ) +
    card(
      "Private team codes",
      '<button type="button" class="btn2" id="reveal-codes">Reveal access codes</button><div id="team-codes"></div>',
    ) +
    card(
      "State backup",
      '<button class="btn2" id="backup">Export private JSON backup</button>',
    ) +
    form(
      "reset",
      "Reset event",
      input("pin", "Re-enter admin PIN", "password") +
        input("confirm", "Type RESET"),
      "Reset game",
    ) +
    "</div>"
  );
}
function queue() {
  return (
    '<div class="forms">' +
    form(
      "auto",
      "Approval policy",
      select(
        "kind",
        "Request type",
        ["trade", "bid", "loan", "grant", "file", "betray"].map((k) => [
          k,
          k + " · " + (state.auto[k] ? "Automatic" : "Manual"),
        ]),
      ) + select("open", "Decision mode", ["Manual", "Automatic"]),
      "Save policy",
    ) +
    state.requests
      .filter((q) => q.status === "Pending")
      .map((q) =>
        form(
          "decision",
          q.body.type + " · " + state.roster.find((x) => x.id === q.team).name,
          input("id", "", "hidden", q.id) +
            Object.entries(q.body)
              .filter(([k]) =>
                [
                  "qty",
                  "amount",
                  "limit",
                  "target",
                  "asset",
                  "side",
                ].includes(k),
              )
              .map(([k, v]) => input(k, k, "text", v))
              .join("") +
            select("approve", "Decision", ["Approve", "Reject"]),
          "Apply decision",
        ),
      )
      .join("") +
    "</div>"
  );
}
// ---------- Organizer tabs: War & Summit, Crisis, Order log ----------
const teamName = (id) => {
  const t = state.roster.find((x) => x.id === Number(id));
  return t ? (t.country || t.name) : "Team " + id;
};
function adminWar() {
  const w = state.war,
    m = state.summit,
    status = !w.started ? "Not started" : w.ended ? "Ended" : w.open ? "Running" : "Paused",
    live = state.mode === "War Phase";
  const control = !w.started
    ? form(
        "warSettings",
        "War settings",
        input("entrants", "Nations that fight (top teams)", "number", w.settings.entrants, 'min="2" max="12" required') +
          input("penalty", "Over-budget penalty ($B)", "number", w.settings.penalty, 'min="0" max="100" required') +
          input("defeatsToEnd", "War ends after this many defeats", "number", w.settings.defeatsToEnd, 'min="1" max="11" required'),
        "Save settings",
        "Locked once the war starts.",
      ) +
      form(
        "warStart",
        "Start the war",
        "",
        "Start the war",
        (live ? "" : "Switch Master control to War Phase first. ") + "This picks the top teams by composite score and opens the War Room.",
      )
    : w.ended
      ? card("War over", "<p>The war has ended. Move on to the Final Summit.</p>")
      : form(
          "warSwitch",
          "Pause or resume",
          select("open", "Orders", ["Open", "Paused"]),
          "Apply",
        ) + form("warEnd", "End the war now", "", "End war");
  const fleets = w.board.length
    ? card(
        "Forces (organizers only)",
        w.board
          .map((x) => {
            const f = w.fleets[x.id] || { owned: {}, deployed: {} };
            const line = Object.entries(f.owned)
              .filter(([, n]) => n > 0)
              .map(([k, n]) => k + " ×" + n + " (" + (f.deployed[k] || 0) + " out)")
              .join(", ");
            return (
              '<div class="metric troop' + (x.defeated ? " down" : "") + '"><span>' + esc(x.flag) + " " + esc(x.country) +
              (x.defeated ? " · DEFEATED" : "") + "<small class=\"held\">" + esc(line || "No weapons") +
              "</small></span><strong>ATK " + num(x.attack) + " · DEF " + num(x.defense) + "</strong></div>"
            );
          })
          .join(""),
      )
    : "";
  const orders = w.orders.length
    ? card(
        "Latest war orders",
        w.orders
          .slice(0, 12)
          .map((o) => metric(teamName(o.team) + " · " + o.type.slice(1), o.status + (o.note ? " · " + o.note : "") + (o.damage ? " · " + o.damage + " dmg" : "")))
          .join(""),
      )
    : "";
  const sealed = m.finalists.length
    ? card(
        "Finalists",
        m.finalists.map((f) => metric(f.flag + " " + f.country, m.submittedIds.includes(f.id) ? "Locked in" : "Waiting")).join("") +
          (m.result ? "<p>" + esc(outcomeText[m.result.outcome]) + "</p>" : "<p class=\"hint\">Choices stay sealed even here until you reveal.</p>"),
      )
    : "";
  const choose = [["", "Top two by score"], ...state.roster.map((t) => [t.id, t.name + (t.country ? " · " + t.country : "")])];
  return (
    card("War Room status", metric("Status", status) + metric("Nations in the war", w.board.length) + metric("Defeated", w.board.filter((x) => x.defeated).length)) +
    control +
    fleets +
    orders +
    card("Round 7 · Final Summit", "<p>Switch Master control to Final Summit first. The top two active teams become finalists unless you pick them.</p>") +
    form("summitPrize", "Prize points", input("prize", "Points up for grabs", "number", m.prize, 'min="0" max="100" step="1" required'), "Save prize", "Locked once a finalist has chosen.") +
    form("summitFinalists", "Call the finalists (automatic)", "", "Pick top two") +
    form("summitFinalists", "Call the finalists (manual)", select("first", "Finalist 1", choose.slice(1)) + select("second", "Finalist 2", choose.slice(1)), "Set finalists") +
    sealed +
    form(
      "summitReveal",
      "Reveal both choices",
      select("fill", "If a finalist has not chosen", [["wait", "Wait. Do not reveal"], ["share", "Fill with Share"]]) +
        input("reason", "Reason (needed to fill)", "text", "", ""),
      "Reveal now",
      "Both choices are shown and applied at the same moment. This cannot be undone.",
    )
  );
}
const paramLabels = ["Military", "Economy", "Tech", "Diplomacy", "Stability"];
const crisisEffect = (c) =>
  [
    c.asset ? c.asset + " " + (c.shock > 0 ? "+" : "") + c.shock + "%" : "",
    c.cash ? (c.cash > 0 ? "+" : "-") + "$" + Math.abs(c.cash) + "B cash" : "",
    c.parameter !== "" && c.points ? (c.points > 0 ? "+" : "") + c.points + " " + paramLabels[c.parameter] : "",
  ]
    .filter(Boolean)
    .join(" · ") + " · " + (c.scope === "all" ? "all teams" : "richest team");
function adminCrisis() {
  const cards = state.crises
    .map(
      (c) =>
        '<form class="portal-card" data-command="crisisPush"><h3>' + esc(c.title) + "</h3><p>" + esc(c.text) +
        '</p><p class="hint">' + esc(crisisEffect(c)) + '</p><input type="hidden" name="id" value="' + esc(c.id) +
        '"><button class="button primary"' + (c.pushedAt ? " disabled" : "") + ">" + (c.pushedAt ? "Already pushed" : "Push now") + "</button></form>",
    )
    .join("");
  return (
    (state.banner
      ? form("bannerClear", "Banner on screen: " + state.banner.title, "", "Clear banner", "Every phone can dismiss it. The big screen keeps it until you clear it.")
      : card("Banner", "<p>No banner is showing.</p>")) +
    '<div class="grid-cards">' + cards + "</div>" +
    form(
      "crisisSave",
      "New crisis card",
      input("title", "Title", "text", "") +
        input("text", "Message everyone will read", "text", "") +
        select("asset", "Price shock on", [["", "None"], ...assets()]) +
        input("shock", "Price change (%)", "number", 0, 'min="-100" max="300" step="1"') +
        select("scope", "Who is hit", [["all", "All teams"], ["richest", "Richest team only"]]) +
        input("cash", "Treasury change ($B, minus takes money)", "number", 0, 'min="-1000" max="1000" step="0.1"') +
        '<label>Parameter<select name="parameter"><option value="">None</option>' +
        paramLabels.map((n, i) => '<option value="' + i + '">' + n + "</option>").join("") +
        "</select></label>" +
        input("points", "Points change", "number", 0, 'min="-100" max="100" step="1"'),
      "Save card",
      "A saved card does nothing until you push it.",
    )
  );
}
let dryReport = null;
function adminOrders() {
  const open = state.orders.filter((o) => o.status === "ACCEPTED" && o.undoable),
    pick = open.map((o) => [o.id, "#" + o.id + " · " + o.teamName + " · " + o.side + " " + num(o.qty) + " " + o.asset]),
    list = state.orders
      .slice(0, 15)
      .map((o) => metric("#" + o.id + " " + o.teamName + " " + o.side + " " + num(o.qty) + " " + o.asset, o.status + (o.undoReason ? " · " + o.undoReason : "")))
      .join("");
  return (
    card(
      "Export",
      '<p class="hint">Excel opens the workbook with every sheet. Team access codes and sealed choices are never included.</p>' +
        '<button type="button" class="button primary" id="export-xml">Download Excel workbook</button>' +
        '<label>One sheet as CSV<select id="csv-sheet">' +
        ["Teams", "Inventory", "Trades", "Requests", "WarOrders", "RoundActions", "Loans", "Summit", "News", "Audit"].map((x) => "<option>" + x + "</option>").join("") +
        '</select></label><button type="button" class="button" id="export-csv">Download CSV</button>',
    ) +
    card(
      "Dry run",
      '<p class="hint">Plays a whole event with 12 simulated teams on a throw-away copy. It never touches the live game.</p>' +
        '<button type="button" class="button primary" id="dry-run">Run dry run</button>' +
        (dryReport
          ? "<p>" + (dryReport.ok ? "All checks passed." : "Some checks failed.") + " Seed " + dryReport.seed + ".</p>" +
            dryReport.checks.map((c) => metric((c.pass ? "✓ " : "✗ ") + c.name, c.detail || "")).join("") +
            metric("Trades accepted", dryReport.stats.accepted + " of " + dryReport.stats.trades) +
            metric("War orders accepted", dryReport.stats.warAccepted + " of " + dryReport.stats.warOrders) +
            metric("Nations defeated", dryReport.stats.defeated) +
            metric("Summit outcome", dryReport.stats.outcome)
          : ""),
    ) +
    (pick.length
      ? form("orderUndo", "Undo an order", select("id", "Order", pick) + input("reason", "Reason (logged)", "text", ""), "Undo order", "Refunds the team exactly. Refused if the units or cash have already moved.") +
        form("orderOverride", "Correct an order", select("id", "Order", pick) + input("qty", "Correct quantity (units, multiples of 100)", "number", 100, 'min="100" step="100" required') + input("reason", "Reason (logged)", "text", ""), "Undo and re-run", "Reverses the order, then runs it again with the new quantity at the current price. The market must be open.")
      : card("Undo or correct an order", "<p>No orders can be undone yet.</p>")) +
    card("Latest trades", list || "<p>No trades yet.</p>")
  );
}
async function download(path, filename) {
  try {
    const r = await fetch(path, { headers: { "x-admin-pin": pin() }, cache: "no-store" });
    if (!r.ok) throw Error((await r.json()).error || "Download failed");
    const url = URL.createObjectURL(await r.blob()),
      a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  } catch (e) {
    toast(e.message);
  }
}

// ---------- Big screen, banners, ticker ----------
const reduceMotion = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
let lastRound = null,
  roundCardUntil = 0,
  tickerText = null;
function displayScreen() {
  const w = state.war,
    m = state.summit,
    maxDef = Math.max(1, ...w.board.map((x) => x.defense));
  const prices =
    '<div class="screen-prices">' +
    state.prices
      .map(
        (p) =>
          '<div class="tile"><span>' + esc(p.asset) + "</span><strong>$" + num(p.price) + '</strong><em class="chg ' +
          (p.change > 0.00005 ? "up" : p.change < -0.00005 ? "down" : "") + '">' + pct(p.change) + "</em></div>",
      )
      .join("") +
    "</div>";
  const warPanel = w.started
    ? '<section class="screen-card"><h2>' + (w.ended ? "The war is over" : "War Room") + "</h2>" +
      w.board
        .map(
          (x) =>
            '<div class="troop-row' + (x.defeated ? " down" : "") + '"><span class="flag">' + esc(x.flag) + '</span><b>' + esc(x.country) +
            '</b><span class="bar"><i style="width:' + Math.round((x.defense / maxDef) * 100) + '%"></i></span><span class="nums">ATK ' + num(x.attack) +
            " · DEF " + num(x.defense) + "</span>" + (x.defeated ? '<span class="tag">DEFEATED</span>' : "") + "</div>",
        )
        .join("") + "</section>"
    : "";
  const summitPanel = m.finalists.length
    ? '<section class="screen-card"><h2>Final Summit</h2><p class="big">' +
      m.finalists.map((f) => esc(f.flag + " " + f.country)).join("  vs  ") + "</p><p>" +
      (m.result
        ? esc(outcomeText[m.result.outcome]) +
          "</p>" + Object.entries(m.result.choices).map(([c, v]) => '<p class="big">' + esc(c) + ": " + esc(v.toUpperCase()) + "</p>").join("")
        : "Choices locked in: " + m.lockedIn + " of 2</p>") +
      "</section>"
    : "";
  return (
    '<div class="screen' + (w.started || m.finalists.length ? " compact" : "") + '"><header class="screen-head">' + badge +
    '<div><div class="kicker">Round ' + state.turn + " · " + esc(state.mode) + (state.round && state.round !== state.mode ? " · " + esc(state.round) : "") +
    '</div><h1>SAMRAJYA: TRADE &amp; WAR</h1></div><div class="screen-clock" id="bigclock" aria-label="Round timer"></div></header>' +
    '<main class="screen-grid"><section class="screen-card wide"><h2>Exchange · Market ' + (state.open ? "open" : "closed") + "</h2>" + prices + "</section>" +
    warPanel + summitPanel + "</main></div>"
  );
}
function syncTicker() {
  const t = $("#ticker");
  if (!t) return;
  if (role() !== "display" || !state?.news) {
    t.hidden = true;
    tickerText = null;
    return;
  }
  const heads = state.news.slice(0, reduceMotion() ? 3 : 10).map((n) => n.text),
    text = heads.length ? heads.join("   ◆   ") : "Samrajya: Trade & War · Udyamita";
  t.hidden = false;
  if (text === tickerText) return; // keep the scroll running when nothing changed
  tickerText = text;
  const span = "<span>" + esc(text) + "</span>";
  t.innerHTML = '<div class="ticker-track" style="animation-duration:' + Math.max(30, Math.round(text.length * 0.22)) + 's">' + span + '<span aria-hidden="true">' + esc(text) + "</span></div>";
}
function syncOverlays() {
  const o = $("#overlay"),
    r = role();
  if (!o) return;
  const b = state?.banner;
  let html = "";
  if (b && !(r === "team" && sessionStorage.getItem("samrajya-banner") === b.id))
    html =
      '<div class="crisis" role="alertdialog" aria-modal="true" aria-labelledby="crisis-title"><div class="kicker">Breaking · Crisis</div><h2 id="crisis-title">' +
      esc(b.title) + "</h2><p>" + esc(b.text) + "</p>" +
      (r === "team" ? '<button class="button primary" id="dismiss-banner">Understood</button>' : "") + "</div>";
  else if (r === "display" && Date.now() < roundCardUntil)
    html =
      '<div class="round-card" role="status"><div class="kicker">Next up</div><h2>Round ' + state.turn + "</h2><p>" + esc(state.mode) +
      (state.round && state.round !== state.mode ? " · " + esc(state.round) : "") + "</p></div>";
  o.innerHTML = html;
  o.hidden = !html;
  const d = $("#dismiss-banner");
  if (d) {
    d.focus();
    d.onclick = () => {
      sessionStorage.setItem("samrajya-banner", b.id);
      syncOverlays();
    };
  }
}
function trackRound() {
  if (role() !== "display") return;
  const key = state.turn + "|" + state.mode + "|" + state.round;
  if (lastRound !== null && key !== lastRound) {
    roundCardUntil = Date.now() + 6000;
    setTimeout(syncOverlays, 6100);
  }
  lastRound = key;
}

const views = {
  "Round desk": () => '<div id="round-desk"></div>',
  "Round actions": () => court(),
  Overview: overview,
  Bazaar: market,
  Diplomacy: diplomacy,
  "Shadow Vault": files,
  "Finance & UN": finance,
  "War Room": war,
  "Final Summit": finale,
  "War & Summit": adminWar,
  Crisis: adminCrisis,
  "Order log": adminOrders,
  Orders: () =>
    card(
      "Request history",
      state.requests.map((q) => metric(q.body.type, q.status)).join("") ||
        "No requests",
    ),
  "Master control": control,
  Approvals: queue,
  "Team editor": editor,
  "Standings / Screen": standings,
};
function draw() {
  if (role() === "display" && state.waiting) {
    $("#app").innerHTML =
      '<header class="portal-header">' +
      badge +
      '<h1>SAMRAJYA: TRADE &amp; WAR</h1></header><section class="content"><div class="kicker">Big screen</div><h2>Broadcast standby</h2><p>Sign in on this device to show the live dispatch.</p><a href="#/admin" class="button primary">Organizer access</a></section>';
    return;
  }
  if (role() === "display") {
    trackRound();
    $("#app").innerHTML = displayScreen();
    syncTicker();
    syncOverlays();
    return;
  }
  const r = role(),
    admin = r === "admin",
    tabs = admin
      ? [
          "Master control",
          "Round desk",
          "War & Summit",
          "Crisis",
          "Order log",
          "Approvals",
          "Team editor",
          "Standings / Screen",
        ]
      : [
          "Overview",
          ...([3, 4, 5].includes(state.phase) ? ["Round actions"] : []),
          ...(state.mode !== "Final Summit" ? ["Bazaar"] : []),
          "Diplomacy",
          ...(state.files.length ? ["Shadow Vault"] : []),
          ...(state.phase === 5 ||
          state.bills.length ||
          state.me.liabilities > 0 ||
          state.mode === "Final Summit"
            ? ["Finance & UN"]
            : []),
          ...(state.mode === "War Phase" ? ["War Room"] : []),
          ...(state.mode === "Final Summit" && state.summit.finalist
            ? ["Final Summit"]
            : []),
          "Orders",
        ];
  if (!tabs.includes(tab)) tab = tabs[0];
  $("#app").innerHTML =
    '<div class="' +
    (projector ? "projector" : "") +
    '"><header class="portal-header">' +
    badge +
    '<div><div class="kicker">' +
    (admin
      ? "Organizer desk"
      : r === "display"
        ? "Public broadcast"
        : "Team command") +
    "</div><h1>SAMRAJYA: TRADE &amp; WAR</h1></div>" +
    (r === "display" ? "" : '<button id="logout">Logout</button>') +
    "</header>" +
    (r === "display"
      ? ""
      : '<nav class="tabs">' +
        tabs
          .map(
            (x) =>
              '<button class="' +
              (tab === x ? "selected" : "") +
              '" data-tab="' +
              esc(x) +
              '">' +
              esc(x) +
              "</button>",
          )
          .join("") +
        "</nav>") +
    '<section class="content"><div class="kicker">Round ' +
    state.turn +
    " · " +
    esc(state.mode) +
    " · Market " +
    (state.open ? "open" : "closed") +
    '<span id="clock"></span></div><h2>' +
    esc(
      r === "display"
        ? "The public dispatch"
        : tab === "Overview"
          ? state.me.country || state.me.name
          : tab,
    ) +
    "</h2>" +
    (r === "display"
      ? news() +
        card("Exchange", exchangeRows(false))
      : views[tab]()) +
    "</section></div>";
  syncTicker();
  syncOverlays();
  // On a phone the tab row scrolls sideways, so keep the open tab in view.
  document
    .querySelector(".tabs .selected")
    ?.scrollIntoView({ inline: "center", block: "nearest" });
  if (tab === "Round desk" && admin) adminGame();
  if ($("#export-xml"))
    $("#export-xml").onclick = () => download("/api/admin/export", "samrajya-export.xml");
  if ($("#export-csv"))
    $("#export-csv").onclick = () => {
      const sheet = $("#csv-sheet").value;
      download("/api/admin/export?sheet=" + sheet, "samrajya-" + sheet + ".csv");
    };
  if ($("#dry-run"))
    $("#dry-run").onclick = async (e) => {
      e.currentTarget.disabled = true;
      toast("Running 12 simulated teams. This takes a few seconds.");
      try {
        dryReport = await api("/api/admin/dryrun", {});
        toast(dryReport.ok ? "Dry run passed" : "Dry run found problems");
      } catch (err) {
        toast(err.message);
      }
      draw();
    };
  if (tab === "Round actions" && !admin) wireCourt();
  if ($("#logout"))
    $("#logout").onclick = async () => {
      if (admin) sessionStorage.removeItem("samrajya-pin");
      else {
        await api("/api/logout", {});
        localStorage.removeItem("samrajya-token");
      }
      route();
    };
  document.querySelectorAll("[data-tab]").forEach(
    (btn) =>
      (btn.onclick = () => {
        tab = btn.dataset.tab;
        draw();
        afterDraw();
        scrollTo({ top: 0 });
      }),
  );
  if ($("[name=sort]"))
    $("[name=sort]").onchange = (e) => {
      sortBy = e.target.value;
      draw();
    };
  if ($("#project"))
    $("#project").onclick = () => {
      projector = !projector;
      draw();
    };
  if ($("#reveal-codes"))
    $("#reveal-codes").onclick = async (e) => {
      const box = $("#team-codes"),
        button = e.currentTarget;
      if (box.childElementCount) {
        box.replaceChildren();
        button.textContent = "Reveal access codes";
        return;
      }
      try {
        const data = await api("/api/admin/teams");
        if (!box.isConnected) return;
        box.innerHTML = data.teams.map((t) => metric(t.name, t.code)).join("");
        button.textContent = "Hide access codes";
      } catch (err) {
        toast(err.message);
      }
    };
  if ($("#backup"))
    $("#backup").onclick = async () => {
      const url = URL.createObjectURL(
          new Blob([JSON.stringify(await api("/api/admin/backup"))], {
            type: "application/json",
          }),
        ),
        a = document.createElement("a");
      a.href = url;
      a.download = "samrajya-backup.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    };
}
async function load(force = false) {
  const ticket = ++ver,
    r = role();
  try {
    const data = await api(
      r === "admin"
        ? "/api/admin/state"
        : r === "display"
          ? "/api/display"
          : "/api/state",
    );
    if (ticket !== ver || r !== role()) return;
    const sig = JSON.stringify(data);
    if (force || sig !== key) {
      // Keep the active draft during market ticks, but never carry it across
      // a membership change or into a different request or ballot.
      const field = document.activeElement;
      const draft =
        !force &&
        field?.form?.dataset.command &&
        state?.mode === data.mode &&
        JSON.stringify(state?.members?.map((x) => x.id)) ===
          JSON.stringify(data.members?.map((x) => x.id))
          ? {
              type: field.form.dataset.command,
              identity: [...field.form.querySelectorAll("[type=hidden]")]
                .map((x) => x.value)
                .join("|"),
              name: field.name,
              values: [...field.form.elements]
                .filter(
                  (x) => x.name && !["password", "hidden"].includes(x.type),
                )
                .map((x) => [x.name, x.value]),
            }
          : null;
      key = sig;
      state = data;
      if (r === "team") {
        state.me.game = state.private;
        state.board = state.roster;
      }
      draw();
      if (draft) {
        const f = [...document.querySelectorAll("form[data-command]")].find(
          (x) =>
            x.dataset.command === draft.type &&
            [...x.querySelectorAll("[type=hidden]")]
              .map((i) => i.value)
              .join("|") === draft.identity,
        );
        if (f) {
          for (const [name, value] of draft.values) {
            const el = f.elements.namedItem(name);
            if (
              el &&
              (!el.options || [...el.options].some((o) => o.value === value))
            )
              el.value = value;
          }
          f.elements.namedItem(draft.name)?.focus({ preventScroll: true });
        }
      }
      afterDraw();
    }
  } catch (e) {
    if (ticket !== ver) return;
    if (e.status === 401 || e.status === 403) {
      if (r === "admin") sessionStorage.removeItem("samrajya-pin");
      else localStorage.removeItem("samrajya-token");
      await route();
    } else toast(e.message);
  }
}
async function route() {
  const n = ++epoch;
  ++ver;
  state = null;
  key = "";
  projector = false;
  lastRound = null;
  tickerText = null;
  tab = "Overview";
  $("#app").innerHTML = "";
  if ($("#overlay")) $("#overlay").hidden = true;
  if ($("#ticker")) $("#ticker").hidden = true;
  const r = role();
  if (r === "team" && !token()) {
    const roster = await api("/api/roster");
    if (n === epoch) login(false, roster);
  } else if (r === "admin" && !pin()) login(true);
  else await load(true);
}
document.addEventListener("submit", async (e) => {
  const f = e.target,
    type = f.dataset.command;
  if (!type) return;
  e.preventDefault();
  if (waiting) return;
  let b = { type, ...Object.fromEntries(new FormData(f)) };
  const ask =
    {
      summit: "Lock in " + String(b.choice).toUpperCase() + "? You cannot change it.",
      crisisPush: "Push this crisis to every phone and the big screen?",
      warStart: "Start the war and lock in the entrant list?",
      warEnd: "End the war now?",
      summitReveal: "Reveal both choices now? This cannot be undone.",
      orderUndo: "Undo this order?",
      orderOverride: "Undo this order and run it again with the new quantity?",
    }[type] ||
    (["reset", "settle", "betray", "break"].includes(type)
      ? "Confirm " + type + "?"
      : "");
  if (ask && !confirm(ask)) return;
  if (["wbuy", "wdeploy", "wattack"].includes(type)) {
    const items = Object.entries(b)
      .filter(([k, v]) => k.startsWith("w:") && Number(v) > 0)
      .map(([k, v]) => ({ item: k.slice(2), qty: Number(v) }));
    if (!items.length) return toast("Choose at least one unit");
    for (const k of Object.keys(b)) if (k.startsWith("w:")) delete b[k];
    b.items = items;
  }
  if (type === "warSwitch") b.open = b.open === "Open";
  if (type === "summitReveal" && b.fill !== "share") delete b.fill;
  if (type === "summitFinalists" && b.first && b.second) {
    b.teams = [Number(b.first), Number(b.second)];
    delete b.first;
    delete b.second;
  }
  waiting = true;
  try {
    if (type === "settings")
      b = { type, values: Object.fromEntries(new FormData(f)) };
    if (type === "decision") {
      const { id, approve, type, ...patch } = b;
      b = { id, approve: approve === "Approve", type, patch };
    }
    if (type === "phase" || type === "auto")
      b.open = ["Open", "Automatic"].includes(b.open);
    if (type === "bid") b.side = "buy";
    let requestId = f.dataset.requestId || crypto.randomUUID();
    f.dataset.requestId = requestId;
    const result = await api(
      role() === "admin"
        ? type === "reset"
          ? "/api/admin/reset"
          : "/api/admin/control"
        : "/api/action",
      { ...b, requestId },
    );
    toast([result.status || "Saved", result.note].filter(Boolean).join(" · "));
    await load(true);
  } catch (err) {
    toast(err.message);
  } finally {
    waiting = false;
  }
});
function clockTick() {
  const c = $("#clock"),
    big = $("#bigclock");
  if (!c && !big) return;
  const sec = state?.timerEnd
      ? Math.max(0, Math.round((state.timerEnd - Date.now() - skew) / 1000))
      : null,
    text =
      sec === null
        ? ""
        : String(Math.floor(sec / 60)).padStart(2, "0") + ":" + String(sec % 60).padStart(2, "0");
  if (c) c.textContent = text ? " · ⏱ " + text : "";
  if (big) big.textContent = text;
}
function afterDraw() {
  clockTick();
  updateEstimate(document.querySelector("form[data-command=trade]"));
  document
    .querySelectorAll("form[data-command=wbuy],form[data-command=wdeploy],form[data-command=wattack]")
    .forEach(updateWar);
}
setInterval(clockTick, 1000);
// Shows what an order will cost or earn before it is sent.
function updateEstimate(f) {
  const out = f?.querySelector(".estimate");
  if (!out) return;
  const p = state.prices.find((x) => x.asset === f.elements.asset.value),
    qty = Number(f.elements.qty.value),
    sell = f.elements.side.value === "sell";
  if (!p || !(qty >= 100)) return void (out.textContent = "");
  const value = (qty * p.price) / 1e9;
  let msg = (sell ? "You receive about " : "Estimated cost ") + money(value);
  out.className = "estimate";
  if (sell && qty > groupHeld(p.asset)) {
    msg += " · you only hold " + num(groupHeld(p.asset)) + " units";
    out.className = "estimate warn";
  } else if (!sell && value > groupCash()) {
    msg += " · not enough cash (" + money(groupCash()) + ")";
    out.className = "estimate warn";
  }
  out.textContent = msg;
}
document.addEventListener("click", (e) => {
  const b = e.target.closest("[data-qty]");
  if (!b) return;
  const f = b.closest("form"),
    p = state.prices.find((x) => x.asset === f.elements.asset.value);
  let q = b.dataset.qty;
  if (q === "max")
    q =
      f.elements.side.value === "sell"
        ? groupHeld(p.asset)
        : Math.floor((groupCash() * 1e9) / p.price);
  f.elements.qty.value = Math.max(100, Math.floor(Number(q) / 100) * 100);
  updateEstimate(f);
});
for (const ev of ["input", "change"])
  document.addEventListener(ev, (e) => {
    const f = e.target.closest?.("form[data-command=trade]");
    if (f) updateEstimate(f);
    const g = e.target.closest?.(
      "form[data-command=wbuy],form[data-command=wdeploy],form[data-command=wattack]",
    );
    if (g) updateWar(g);
  });
window.onhashchange = route;
let timer;
const stream = new EventSource("/events");
stream.onmessage = () => {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    if (state) load();
  }, 50);
};
stream.onopen = () => {
  if (state) load();
};
route().catch((e) => toast(e.message));

window.addEventListener("storage", (e) => {
  if (e.key === "samrajya-token") route();
});
