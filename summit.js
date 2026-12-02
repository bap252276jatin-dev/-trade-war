"use strict";
// Round 7 Final Summit: the top two teams secretly choose Share or Betray.
//   Share + Share   -> the prize is split equally
//   Share + Betray  -> the betrayer takes the whole prize
//   Betray + Betray -> both get nothing
// "Prize" is bonus composite points (an editable setting). Choices stay sealed,
// even from the admin screen, until the admin reveals both at once.
const crypto = require("crypto");

function need(ok, msg) {
  if (!ok) throw Object.assign(new Error(msg), { status: 400 });
}
function init(s) {
  const m = (s.summit ??= {});
  m.finalists ??= []; // exactly two team ids once selected
  m.choices ??= {}; // id -> "share" | "betray" (sealed until reveal)
  m.prize ??= 10; // composite points up for grabs
  m.result ??= null;
  return m;
}

// ---- Team action: { type: "summit", choice: "share" | "betray" } ----
function act(s, t, b) {
  const m = init(s),
    mode = (s.portal || {}).mode;
  const reject = (status) => ({ status });
  if (mode !== "Final Summit" || !m.finalists.length || m.result)
    return reject("ROUND CLOSED");
  if (!m.finalists.includes(t.id) || t.eliminated) return reject("NOT ELIGIBLE");
  if (!["share", "betray"].includes(b.choice)) return reject("BAD ITEM");
  if (m.choices[t.id]) return reject("ALREADY TAKEN");
  m.choices[t.id] = b.choice;
  return { status: "ACCEPTED" };
}

// ---- Admin controls (via portal.admin default branch) ----
function admin(s, b, ctx) {
  const m = init(s);
  switch (b.type) {
    case "summitFinalists": {
      need((s.portal || {}).mode === "Final Summit", "Enter Final Summit first");
      need(!m.result && !Object.keys(m.choices).length, "Choices are already sealed");
      let ids;
      if (Array.isArray(b.teams) && b.teams.length) ids = b.teams.map(Number);
      else
        ids = ctx
          .rows(s)
          .filter((r) => !r.eliminated && r.country)
          .slice(0, 2)
          .map((r) => r.id);
      need(
        ids.length === 2 &&
          ids[0] !== ids[1] &&
          ids.every((id) => s.teams.some((t) => t.id === id && !t.eliminated)),
        "Choose two active teams",
      );
      m.finalists = ids;
      ctx.news(s, "The two finalists have been called to the Final Summit.");
      return { status: "Saved" };
    }
    case "summitPrize": {
      const prize = Number(b.prize);
      need(!m.result && !Object.keys(m.choices).length, "The prize is locked");
      need(Number.isFinite(prize) && prize >= 0 && prize <= 100, "Prize 0 to 100");
      m.prize = prize;
      return { status: "Saved" };
    }
    case "summitReveal": {
      need(m.finalists.length === 2 && !m.result, "Nothing to reveal");
      const missing = m.finalists.filter((id) => !m.choices[id]);
      let filled = [];
      if (missing.length) {
        // Escape hatch if a team will not press a button: Share, with a logged reason.
        need(
          b.fill === "share" && String(b.reason || "").trim(),
          "Both finalists must lock in, or fill with Share and give a reason",
        );
        for (const id of missing) m.choices[id] = "share";
        filled = missing;
      }
      const [a, c] = m.finalists,
        pair = [m.choices[a], m.choices[c]],
        awards = { [a]: 0, [c]: 0 };
      let outcome;
      if (pair[0] === "share" && pair[1] === "share") {
        outcome = "share-share";
        awards[a] = awards[c] = m.prize / 2;
      } else if (pair[0] === "betray" && pair[1] === "betray") {
        outcome = "betray-betray";
      } else {
        outcome = "betray-share";
        awards[pair[0] === "betray" ? a : c] = m.prize;
      }
      for (const id of m.finalists) {
        const t = s.teams.find((x) => x.id === id);
        t.summitBonus = (t.summitBonus || 0) + awards[id];
      }
      m.result = { outcome, choices: { ...m.choices }, awards, filled };
      s.audit.push({
        id: crypto.randomUUID(),
        at: new Date().toISOString(),
        actor: "admin",
        action: "summit reveal",
        before: null,
        after: { ...m.result, reason: String(b.reason || "").slice(0, 300) },
      });
      ctx.news(
        s,
        {
          "share-share": "Final Summit: both finalists chose Share. The prize is split.",
          "betray-betray": "Final Summit: both finalists chose Betray. Nobody wins the prize.",
          "betray-share": "Final Summit: one finalist betrayed the other and takes the whole prize.",
        }[outcome],
      );
      return { status: "Saved" };
    }
    default:
      return null;
  }
}

// ---- Views ----
const label = (s, ctx, id) => {
  const t = s.teams.find((x) => x.id === id) || {};
  return {
    id,
    country: t.country || t.name,
    flag: ctx.countries.find((c) => c[0] === t.country)?.[1] || "⚑",
  };
};
function view(s, ctx, role, t) {
  const m = init(s);
  const out = {
    finalists: m.finalists.map((id) => label(s, ctx, id)),
    lockedIn: m.finalists.filter((id) => m.choices[id]).length,
    prize: m.prize,
    result: m.result
      ? {
          outcome: m.result.outcome,
          choices: Object.fromEntries(
            Object.entries(m.result.choices).map(([id, c]) => [
              label(s, ctx, Number(id)).country,
              c,
            ]),
          ),
          awards: Object.fromEntries(
            Object.entries(m.result.awards).map(([id, v]) => [
              label(s, ctx, Number(id)).country,
              v,
            ]),
          ),
        }
      : null,
  };
  if (role === "team" && t) {
    out.finalist = m.finalists.includes(t.id);
    out.submitted = !!m.choices[t.id]; // a team knows it has locked in; the pick stays sealed here
  }
  if (role === "admin") out.submittedIds = m.finalists.filter((id) => m.choices[id]);
  return out;
}

module.exports = { act, admin, view, init };
