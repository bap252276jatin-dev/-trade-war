<!-- coderabbit-ai-generated:v1 -->

<!-- coderabbit-ai-generated-section:v1:6c11ded9f11fc4dd0f4061414009599d174f758c9d68435fbd4506c7698f1e71 -->

# Samrajya: Trade & War

Samrajya is a live competition for twelve delegations. The team portal, organizer console and broadcast screen share a game engine, with separate views of its state.

## Start an event

Requires Node 18 or later. Run `npm ci`, configure a private `ADMIN_PIN` and a stable random `SESSION_SECRET` in the server environment, then run `npm start`. The default address is http://localhost:3000. The first start creates twelve teams with random four-digit codes. Open `/#/admin`, sign in, and use **Team editor → Reveal access codes** to distribute the codes privately. Assign countries and set opening portfolios there. Replacing a code, logging out, signing in on another device, or resetting the event invalidates the old team token. Refreshing the page preserves it.

| Route | Audience and contents |
| --- | --- |
| `/` | Signed-out visitors see only the login portal. Signed-in players see their country, and active allies when applicable. |
| `/#/admin` | PIN-protected operator controls. **Standings / Screen** compares all twelve teams by composite score or net worth. Its projector toggle hides the console navigation. |
| `/#/display` | Standby before sign-in. A signed-in device (sign in with the organizer PIN on the projector laptop) shows the round title card, timer, commodity prices, War Room totals, the Final Summit and a news ticker, in large type. This route never shows standings. |

## Run a round

- **Master control:** Select the chapter, round number, global phase and market status. Advance one round at a time; advancing charges interest, collects an IMF installment and applies the configured missed-payment penalty. Publish news, commodity price shocks, encrypted Shadow Files and UN resolutions here.
- **Diplomacy and Bazaar:** Solo delegations trade from their own accounts. Treaty acceptance or an organizer override enables pooled trading, bids, transfers, and bloc votes. War arsenals belong to each team and are never pooled. Joint orders use the acting team's funds or goods first and credit that team with the purchase or sale proceeds. An approved betrayal transfers the configured share from allies, applies the diplomacy penalty, announces the event and dissolves the pact. Dissolution ends shared access and cancels the members' pending requests.
- **Shadow Vault:** A team submits an offer at or above the asking price. Approval charges the team and unlocks its own copy of the intel and a single covert operation. **Round desk** separately operates the sealed cards, powers and private puzzle dossiers in chapters 3 and 4.
- **Finance & UN:** Loan and grant applications follow the approval policy. The organizer can set interest, default penalties, grant amount cap, stability threshold and economy boost. A bloc ballot uses each member's vote once. On finalization a resolution passes when FOR exceeds AGAINST; abstentions do not count toward either side. Passing applies its stimulus, sanctions, trading embargo or arms freeze.
- **War Room (Round 6):** Open **War & Summit** and set how many nations fight (default 6), the over-budget penalty (default $15B) and how many defeats end the war (default 3). Switch Master control to War Phase, then press **Start the war**: the top teams by composite score enter and everyone else watches. Teams buy, deploy and attack with a ten-weapon catalogue using dropdowns only. A bought list that does not fit the team's cash costs the penalty, then the last units on the list are removed until it fits. Only deployed units count; attack units are used up when launched, defense stays. Attack points come off the target's defense, and at zero the nation is defeated and out of the game. The war ends by itself at the set number of defeats. Nuclear Strike is banned for a team whose IMF loans plus grants pass the nuclear limit. Allies cannot attack each other. Teams see only totals of attack and defense for other nations; the big screen shows the same totals and never ranks anyone.
- **Approvals:** Review pending trades, bids, funding, Shadow File offers and betrayals. Amend applicable order fields before approval, reject a request, or enable automatic decisions by category.
- **Final Summit (Round 7):** Trading and new war orders stop. In **War & Summit**, set the prize (bonus composite points) and call the finalists: the top two active teams, or two you choose. Each finalist secretly chooses **Share** or **Betray** once. Share + Share splits the prize equally, Share + Betray gives the betrayer all of it, Betray + Betray gives nobody anything. Choices stay sealed, even on the organizer screen, until **Reveal** applies both at once. If a finalist will not choose, the organizer can fill that choice with Share and must give a reason, which is logged. Judges' scores are still entered in **Team editor**. **Settle** needs the reveal first, pays down debt with available cash, cancels pending applications and locks the final standings. Composite scoring weights relative net worth at 50%, average parameters at 30%, the judge's score at 20%, plus any Summit prize.
- **Crisis cards:** In **Crisis**, one click on a card applies its price shock, treasury change and point change (to every team or to the richest only), then shows a full-screen banner on every team phone and the big screen. Phones can dismiss it; the big screen keeps it until the organizer clears it. Each card can be pushed once; make a new card to repeat it.
- **Order undo and override:** In **Order log**, any accepted trade can be undone (the team is refunded exactly) or corrected to a new quantity. A reason is required and written to the audit log. An undo is refused, and changes nothing, if the units or proceeds have already moved on. Correcting an order needs the market to be open.
- **Export:** **Order log** downloads one Excel workbook (all sheets) or a single sheet as CSV. Team access codes and unrevealed Summit choices are never included.
- **Dry run:** **Order log** plays a whole event with 12 simulated teams (trading, a crisis, an undo, war, the Summit, settlement) on a throw-away state and reports which checks passed. It never reads or changes the live game.
- **Backup/reset:** Team editor can export a private JSON snapshot without team access codes. Reset requires both the admin PIN and the literal confirmation RESET. Export is for inspection and record keeping; use database or filesystem backups for restoration.

## Storage and deployment

Without a database, state is saved in `data/state.json`; `DATA_DIR` overrides the directory. Set `DATABASE_URL` for PostgreSQL. The server uses the migration in `migrations/` and serializes changes to the stored game document. Older shared inventories are allocated to individual team portfolios when first opened by this version. Back up existing state before upgrading. The Render Blueprint configures the database, PIN and secret.

Run one application instance: sessions, rate limits and live event notifications are held in memory. A server restart requires teams to sign in again. Preserve the vault encryption key across restarts: it is derived from `SESSION_SECRET` or, in local development without a secret, from the admin PIN. Protect storage and backups; the state contains private organizer and team data. The bundled Udyamita wordmark can be replaced by uploading the official artwork to `public/udyamita-logo.png`.

## Verification

Run `npm test` (or `node scripts/test-rounds.js`) for role access, alliance, approval, vault, ballot, order undo, crisis cards, export, dry run, War Room rules, Final Summit, settlement and reset checks on temporary file storage. To exercise PostgreSQL, set `TEST_DATABASE_URL` to a **fresh disposable database** before running the same command. Run `npm run test:load` (`DURATION_MS=300000 node scripts/simulate.js`) for the five-minute market contention test with twelve synthetic teams, followed by concurrent War Room purchases, deployments and attacks and the Final Summit, checking for negative balances and double fills.


<!-- /coderabbit-ai-generated:v1 -->