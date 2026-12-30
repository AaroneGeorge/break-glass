#!/usr/bin/env python3
"""Write docs/attack-report.md from one attack run's outputs (attack/run.sh calls it).

Inputs, all in the run directory given as the first argument:
  results.txt   libtest --logfile output ("ok <test>", "failed <test>", "ignored <test>")
  tests.log     cargo test output with --nocapture (measurement lines start with "[")
  libfuzzer.txt the attack/fuzz/run.sh summary line (optional)
  testnet.json  attack/scripts/testnet.ts output (optional)
  meta.json     commit, date, toolchain, settings
The Scout summary is read from docs/scout/*.md and docs/scout/COMMIT.
"""
import json
import os
import re
import subprocess
import sys

ROWS = [
    (1, "Spoofed verdict", "A Sandbox, exploit, verifier or constructor that fails with a paying code; the full code table through the Registry"),
    (2, "Re-entry", "19 re-entry paths from inside the frame, a hostile verifier calling back, a claim on one pool touching another"),
    (3, "Budget burn", "Memory, depth, write and event bombs inside the frame; settlement starved of budget; a CPU burner sent on-chain"),
    (4, "Copier race", "A copier redirecting or replaying a claim; a thief running the Wasm for real against freeze first"),
    (5, "Squatting", "Registering a pool one does not control; Guard call-list caps"),
    (6, "Verifier swap / pin change", "Pins stored at register; verifier swapped to always-fine or always-broken; pool code change; a swap under an arm; a swap no claim detected"),
    (7, "Notice abuse", "Claims during the notice; early withdraw; withdraw and claim in one ledger; re-register after a payout"),
    (8, "Overflow", "Terms at and past every bound; the largest bounty; payout and loss arithmetic at the edges"),
    (9, "1-bp griefing / floor", "Scrap losses under the floor; arm spam costs a rising bond and a cooldown; the attacker's cost table"),
    (10, "Auth replay", "Claims need no signature inside the frame; a signature binds its exact arguments"),
    (11, "Write-byte under-count", "Entries a claim writes; an unpadded claim on-chain"),
    (12, "Testnet reset / archival", "Bumps keep everything alive past every TTL; commitments age out; withdraw after a long idle; the live deployment's TTL health"),
    (13, "Token handling", "Non-SAC bounty token; fee-on-transfer and lying pool tokens; a clawback asset as escrow"),
    (14, "Commit spam", "Commitments kept until used or too old; a copier committing first; a copier deleting a commitment"),
    (15, "Ratchet rounding drift", "The open ratchet only raises the floor; a donation then the ratchet then normal use"),
    (16, "Hostile caller of run_armed", "Calling the Sandbox's armed path directly, armed or not; another kit's Sandbox"),
    (17, "Forged role getter", "A squatter's Guard with a getter that lies; boolean getters"),
    (18, "Found-broken (1003) misuse", "Freezing a really broken pool for the fee only; 1003 on a healthy pool; 1003 under an arm"),
    (19, "Arm window and bond", "Reveal window edges; late reveal; one arm at a time; cooldown; where the bond goes; arm after a pin change"),
    (20, "Thaw failed / role taken back", "The protocol takes the Guard's role back during an arm; expiry after that; the owner unfreezing under an arm"),
    (21, "Floor lag / in-frame loss (F7)", "Donate + gulp and ratchet under an arm, a donation left for the exploit's own gulp, fees from 244 normal swaps, then the real exploit: paid at the measured bps, frozen, bond back; normal swaps in the frame never paid; the floor still marks a drained pool"),
    (22, "Second pool shape: OZ FungibleVault", "OpenZeppelin's own FungibleVault with OZ Pausable and the Guard as `pauser`: the thief refused with OZ's EnforcedPause (#1000); the owner moving the role with its own `set_pauser` under an arm; the owner unpausing under an arm, then the claim pauses again; a squatter's Guard; donations before and under an arm; normal use and dust in the frame"),
    (23, "Lifting someone else's freeze (F8)", "A stranger arms a pool the team froze, or a found-broken pool, on Comet and on the OZ vault, then reveals junk or lets it expire; the owner freezes during an arm; only the owner releases a hold, then arming works again; a held pool registered again with a new Guard; one call of a longer unfreeze list"),
    (24, "Empty pool after a full exit (F9)", "Every holder leaves a vault that earned yield, then a new deposit: never reads broken; an emptied vault and an emptied Comet pool read healthy (and Comet takes no join); an exploit holding every share or LP share exits them all: not paid"),
    (25, "Owner freeze before a sealed reveal (F10)", "The owner freezes the pool (Comet) or pauses the vault (OZ) just before a sealed reveal: the claim still proves and pays, and the pool stays frozen"),
    (26, "Unpaid loss under an arm (F11)", "A proven loss under the floor and fake 1006/1007 codes under an arm keep the freeze and return the bond; a reveal that proves nothing still slashes and lifts only the arm's own freeze"),
    (27, "Rising arm bond (F12)", "The arm bond doubles after each slashed or expired arm, stops at 64 times, steps back one per 720 ledgers, and a returned bond adds no strike"),
    (28, "A vault that deploys capital (F14)", "A vault whose `total_assets` counts assets held elsewhere is refused by the vault verifier at construction; one that starts deploying after registration pays nothing for a holder's redemption (1003) and never slashes the finder; an open `earn` moving capital out inside the claim's frame reads no fall (1006)"),
    (29, "Authorization bug, the canary (F15)", "The repro of finding F15: a missing-auth `withdraw` takes the verifier's own canary position under an arm at an unchanged share price: paid, frozen, bond back, a copier meets OZ's pause. The canary's limit: the theft of another holder is not paid, and the grace keeps the vault paused. Normal use and extra shares at the verifier never pay; a Comet verifier without its LP canary is refused"),
    (30, "Grace hold after a slash or expiry (F16)", "A griefer's junk reveal keeps the pool frozen for the grace; `end_grace` refused until the grace is over, then open to anyone; an owner hold made during the arm is never turned into a grace; the griefing cost with the grace (the bond doubles every cycle)"),
    (31, "OZ AccessControl role (has_role Guard)", "A `has_role` Guard on OpenZeppelin `AccessControl`: armed through `#[only_role(caller, \"pauser\")]`, paid, a copier meets EnforcedPause; the admin revoking the role under an arm returns the bond; a target whose `has_role` ignores its account and a Guard without the role cannot register"),
    (32, "A copier arms with a pending reveal's Wasm (F17)", "The repro of finding F17: a copier arms first with the Wasm of a pending sealed reveal and his own payee; the reveal still pays its committed payee and the arm ends Superseded (bond back), inline, by address (also in the arm's own ledger), on the OZ vault and on the grace terms; a copier of an armed reveal gets nothing; the protocol's second account cannot dodge paying; an arm keeps its priority over later commitments; an older claim that proves nothing leaves the arm alone; a copier (or a finder) who cannot receive his bond back cannot make the claim or `expire` fail (F20)"),
    (33, "Freeze check (F18)", "After a proven loss the same exploit runs against the frozen pool: `freeze_blocks` true on Comet (inline, by address, armed) and on the OZ vault (share price and canary theft), false on a vault whose pause leaves withdraw open (paid all the same, and a thief's real run still works there) and when the Guard lost the role; no check when nothing is proven; costs measured"),
    (34, "Arm budget and minimum bond (F19)", "Five arms a period on the demo terms, then ArmBudget; the budget comes back when the period ends with no owner action; an expire after window and grace lifts at once, one inside the grace (or on its last ledger) holds only through the window's end plus the grace; bonded terms whose one arm does not fit the budget, or whose bond is under 1% of the bounty, are refused"),
]
# Judge-path rows (run 9 and later): what a judge reads or clicks first. Read from r9.json (attack/r9/run.sh) when
# the run directory has one; without it this report is unchanged.
R9_ROWS = {
    35: "Claims audit", 36: "Honesty lint", 37: "Links resolve", 38: "Tested = shipped = deployed", 39: "First screen",
    40: "Replay button and narration", 41: "Live demo griefing: pair states", 42: "RPC outage and wrong network",
    43: "CSP and headers", 44: "Injection through shown strings", 45: "No secret in the bundle or the repo",
    46: "Doomed reveal guard", 47: "protect state file misuse", 48: "Fresh clone, empty HOME, --prebuilt",
    49: "Deployed site smoke, spare-pair count", 50: "Missing tools and bad environment", 51: "Images match the site",
    52: "Small screens and keyboard",
}


sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "r9"))
from r9lib import red_controls, red_label, row_verdict  # noqa: E402 (the runner's summary uses the same test)


def r9_commit(run):
    """The commit of a run directory: meta.json (attack/run.sh), else the name run-<n>-<commit>."""
    try:
        return json.load(open(os.path.join(run, "meta.json")))["commit"]
    except (OSError, ValueError, KeyError):
        return os.path.basename(os.path.normpath(run)).rsplit("-", 1)[-1]


def r9_rows(run, root, reruns=()):
    """[(row, must, result, lines, red, why, commit)] from r9.json: a row is FAIL if a check failed, INCONCLUSIVE if
    one was, if one was skipped, or if no red control is on record (a row that cannot fail is not evidence; a red
    control in attack/r9/evidence/red-controls.json counts while its spec is unchanged), SKIP if every check was
    skipped. `reruns`: later run directories; a row one of them holds replaces the first run's row and carries that
    directory's commit."""
    p = os.path.join(run, "r9.json")
    if not os.path.isfile(p):
        return None
    by, at = {}, {}
    for d in (run, *reruns):
        q = os.path.join(d, "r9.json")
        if not os.path.isfile(q):
            continue
        mine = {}
        for l in open(q):
            if l.strip():
                x = json.loads(l)
                mine.setdefault(x["row"], []).append(x)
        for row, ls in mine.items():
            by[row], at[row] = ls, r9_commit(d)
    recorded = {c: red_controls(root, c, "HEAD") for c in set(at.values())}
    out = []
    for row in sorted(by):
        ls, rec = by[row], recorded[at[row]].get(row, ())
        r, why = row_verdict(ls, rec)
        out.append((row, any(x["must"] for x in ls), r, ls, red_label(ls, rec), why, at[row]))
    return out


def brief(note, n=260):
    """A check's note for the table: URLs as code (a quoted address, never half a link), cut between words."""
    note = re.sub(r"https?://[^\s)'\"`,;]+", lambda m: "`" + m.group(0) + "`", note)
    if len(note) <= n:
        return note
    cut = note[:n + 1]
    cut = cut[:cut.rfind(" ")] if " " in cut else note[:n]
    if cut.count("`") % 2:  # the cut fell inside a quoted address: drop that address
        cut = cut[:cut.rfind("`")]
    return cut.rstrip(" ,;:(") + " ..."


def row_notes(root):
    """[(row, date, note)] from attack/r9/evidence/row-notes.json: why a row that is not PASS stands as it does, or
    where a row that no r9.json holds (one run by hand on the deployed site) was run and what it gave."""
    try:
        notes = json.load(open(os.path.join(root, "attack/r9/evidence/row-notes.json")))["notes"]
    except (OSError, ValueError, KeyError):
        return []
    return [(n["row"], n["date"], n["note"]) for n in notes]


TOOL = {3: "unit + testnet", 4: "unit + testnet", 6: "unit + testnet", 11: "unit + testnet", 12: "unit + testnet"}

FINDINGS = [
    ("F1", "Medium", "registry", "The team takes the Guard's role back during an arm: the reveal gets 1008 (thaw failed) and the finder's bond goes to the team; `expire` also gives it to the team. A team could slash honest finders.",
     "d9a17be: `DisarmReason::RoleLost`, the bond goes back to the finder", ["row20_thaw_failed_returns_the_finders_bond", "row20_expiry_after_the_role_was_taken_returns_the_bond"]),
    ("F2", "High", "comet verifier", "Donate tokens to the pool (no gulp), call the open `ratchet`, then make normal swaps: paid as a proven loss (Paid 59.5 XLM, 119 bps). Outside a claim the pool reads 146 bps under the floor, so anyone gets a free 1003 freeze.",
     "d9a17be: held = min(token balance, the pool's own record)", ["row15_normal_use_after_a_donation_is_never_paid", "row18_normal_use_after_a_donation_never_reads_broken"]),
    ("F3", "Low", "registry", "A copier commits the finder's hash first, then replaces his own commitment slot, which deleted the shared entry: the finder's claim gets NoCommitment (12).",
     "d9a17be: commit never deletes or replaces a commitment; no per-account slot", ["row14_copier_cannot_delete_a_commitment_he_front_ran", "row14_commitments_are_kept_until_used_or_too_old"]),
    ("F4", "Low-Medium", "registry", "`withdraw` ignored a pin change no claim had detected: request the withdraw, repoint the verifier at the end of the notice, withdraw at once (API.md promises a full notice after a change, 27).",
     "d9a17be: `bump` records an unrecorded change; `withdraw` refuses with 27 while one is unrecorded", ["row06_undetected_pin_change_still_holds_the_escrow"]),
    ("F5", "Minor", "registry", "A proven armed claim reported frozen=true from the arm even when the owner had unfrozen the pool meanwhile.",
     "d9a17be: a proven armed claim freezes again", ["row20_owner_unfreezing_under_an_arm_only_exposes_the_owners_pool"]),
    ("F6", "Medium", "comet verifier", "Pool tokens of every kind were accepted. With a 10% fee-on-transfer Wasm token normal swaps were paid (Paid 66 XLM, 132 bps); a token whose admin lies about balance(pool) made a healthy pool read broken (free 1003 freeze).",
     "d9a17be: the verifier constructor refuses non-SAC pool tokens (`NotSac` = 3)", ["row13_verifier_refuses_a_fee_on_transfer_pool_token", "row13_verifier_refuses_a_lying_pool_token"]),
    ("F7", "Critical", "sandbox", "Found in our own review, not by this suite: proven meant the verifier's `ok` turning false, and `ok` compares with the floor set at deployment. After an arm, anyone donating 3.5% of TBLND and calling the open `gulp` (it works while frozen) lifted the value above the floor by more than the attack takes: the real exploit got NotPaid(1002), the finder's bond went to the protocol and the pool was unfrozen with the exploit public. Fees from normal swaps do the same over time. The suite missed it: its state machine had no swap, donate or gulp step and only safety invariants.",
     "385ed05: proven = a fall of more than 1 bp from `v0`, read in the claim's frame (the floor only marks 1003); the verifier's `prepare` books donations before `v0`; state machine gains swap, donate and gulp steps and the liveness invariant `real_exploit_on_a_healthy_pool_is_paid`", ["row21_donate_and_gulp_after_arm_then_a_real_exploit_is_paid_and_frozen", "row21_a_donation_left_unbooked_cannot_be_booked_inside_the_frame", "row21_fees_from_many_normal_swaps_then_a_real_exploit_pays_the_measured_bps", "row21_normal_swaps_inside_the_frame_are_never_paid", "sm_fixed_walk_through_every_branch"]),
    ("F8", "Critical", "registry, guard", "Found in review: anyone with one bond could lift a freeze he did not make. Arm a pool the team froze (or a found-broken pool), reveal junk or let it expire: the slash unfroze the pool. Also an owner freeze made during an arm was lifted by its end.",
     "f2ff328: the Guard records who froze the pool (`FrozenBy`); `arm` is refused on any frozen pool (`Frozen`, 29); the Registry's `unpause` lifts only an arm's own freeze; every other freeze is a hold only the owner lifts (`Guard.release`); state machine invariant `no_one_lifts_a_freeze_they_did_not_make`", ["row23_team_freeze_is_not_lifted_by_a_strangers_junk_reveal", "row23_found_broken_freeze_is_not_lifted_by_arm_and_expire", "row23_oz_team_pause_is_not_lifted_by_arm_and_expire", "row23_owner_freeze_during_an_arm_survives_the_slash_and_the_expiry", "row23_only_the_owner_releases_a_hold_and_arming_works_again_after", "row23_a_pool_held_under_its_old_guard_stays_held_under_a_new_one", "row23_forwarding_one_call_of_a_longer_unfreeze_list_keeps_the_hold", "sm_fixed_walk_through_every_branch"]),
    ("F9", "High", "vault verifier, comet verifier", "Found in review: after every holder left a vault that had earned yield, the ratcheted floor stayed at the old price; a new deposit restarted the price under it, so a do-nothing claim read 1003 and paused a healthy vault for free. An empty pool (supply 0) read broken too.",
     "f2ff328: the vault verifier's floor is fixed at the empty-vault price (OZ's virtual offset) with no ratchet; zero supply reads `ok`. A review of that fix found zero supply read value 0, so an exploit holding every share that exited them all was paid the whole bounty; that fix read zero supply as OZ's price for the next share (vault) or `i128::MAX` (Comet); since F15 the canary keeps the supply above zero, so no exploit can hold every share", ["row24_vault_full_exit_after_yield_then_a_new_deposit_never_reads_broken", "row24_emptied_vault_reads_healthy", "row24_emptied_comet_pool_reads_healthy", "row24_an_exploit_holding_every_vault_share_redeems_them_and_is_not_paid", "row24_an_exploit_holding_every_comet_lp_share_exits_and_is_not_paid"]),
    ("F10", "High", "sandbox", "Found in review: an owner who freezes the pool just before a sealed reveal turns a real exploit into 1002 (the exploit fails on the frozen pool), and the exploit is public. The protocol could dodge paying.",
     "f2ff328: every claim lifts the freeze inside its own frame (`Guard.thaw`, a `try_` call for sealed claims); after a proof the pool stays frozen under a hold", ["row25_owner_freeze_just_before_a_sealed_reveal_still_proves_and_pays", "row25_oz_owner_pause_just_before_a_sealed_reveal_still_pays"]),
    ("F11", "Medium", "registry", "Found in review: under an arm, a proven loss under `min_loss_bps` (1007) or a broken reading without a fall (1006) slashed the finder and unfroze the pool after the reveal made the exploit public.",
     "f2ff328: under an arm 1006 and 1007 return the bond and keep the pool frozen under a hold (`DisarmReason::Unpaid`); 1002 still slashes and lifts the arm's own freeze", ["row26_proven_under_the_floor_under_an_arm_keeps_the_freeze_and_returns_the_bond", "row26_fake_codes_1006_and_1007_under_an_arm_keep_the_freeze", "row26_not_proven_under_an_arm_still_slashes_and_lifts_the_arms_own_freeze"]),
    ("F12", "Medium", "registry", "Found in review: a griefer could keep a pool frozen 13 ledgers in 15 for the same bond each time (5,760 XLM a day at the demo's 5 XLM).",
     "f2ff328: `arm_bond(pool)` = bond x 2^strikes; a slashed or expired arm adds a strike (at most 6), one decays per 720 ledgers; cost table in `docs/threat-model.md`", ["row27_the_arm_bond_doubles_after_each_slashed_or_expired_arm", "row09_arm_spam_costs_a_rising_bond_and_waits_out_a_cooldown"]),
    ("F13", "Low", "vault verifier, example vault", "Found in review: the vault verifier spoke a custom vault interface (`sync`, a record getter), so it could not read a stock OpenZeppelin vault.",
     "f2ff328: the verifier calls only OZ `FungibleVault` (`query_asset`, `total_assets`, `total_supply`, `decimals`); the example vault is OZ's own `FungibleVault` with one planted bug. The stock-vault test is in the contract tests (`crates/tests/src/ozvault.rs` `vault_verifier_reads_a_stock_oz_fungible_vault`, failing on 418532a); here row 22 runs on the OZ example", ["row22_donations_before_and_under_an_arm_do_not_hide_the_drain", "row22_thief_with_the_wasm_is_refused_by_ozs_enforced_pause_after_the_arm", "row22_normal_use_and_dust_in_the_frame_are_never_paid"]),
    ("F14", "High", "vault verifier", "Found in review: the vault verifier counted `min(balance, total_assets)`, so on a vault that deploys capital (`total_assets` above its own balance) a holder's ordinary redemption, paid out of the idle balance, read as a loss and was paid (probe Paid 12.57% after yield and a 90% deployment, on c5fdb4e).",
     "bf721a3: the verifier supports only vaults whose `total_assets` is backed by their own balance: its constructor refuses any other (`NotIdle`, 5) and a reading that finds `total_assets` above the balance is not `ok` (a claim gets 1003 and pays nothing). A review of that fix found capital moved out inside a claim's frame (an open `earn` on an idle vault) still read as a fall (probe Paid 49.96%); now the value follows `total_assets`, so it reads 1006", ["row28_a_vault_that_deploys_capital_is_refused_at_construction", "row28_capital_deployed_after_registration_never_pays_a_redemption", "row28_an_open_earn_inside_the_claims_frame_is_never_paid"]),
    ("F15", "High", "vault verifier, comet verifier", "Found in review: an authorization bug (a `withdraw` that never asks for the operator's authorization) takes one holder's position at an unchanged share price. The claim read 1002, the armed finder was slashed, the pool was unfrozen and the exploit was public.",
     "bf721a3: each verifier holds a canary position of its own (vault shares; LP shares that CometKit places) and reads loss = the larger of the per-share drop and the canary's drop; no canary, no verifier (`NoCanary`). Only the canary is watched: the theft of another holder is still not paid (documented in `docs/threat-model.md`)", ["row29_missing_auth_theft_of_the_canary_under_an_arm_is_paid", "row29_theft_of_another_holder_is_not_paid_and_the_grace_keeps_the_vault_paused", "row29_normal_use_around_the_canary_is_never_paid", "row29_a_comet_verifier_without_its_lp_canary_is_refused"]),
    ("F16", "Medium", "registry, guard", "Found in review: a slashed or expired arm unpaused the pool at once, though a slashed reveal had just made its Wasm public.",
     "88e2afa: `terms.grace_ledgers` (at most 17,280; the demo uses 720): the arm's freeze becomes a grace hold (`FrozenBy::Grace`, event `grace_held`); the owner may release it at any time, anyone may end it after it (`end_grace`); arms are refused meanwhile; the strike's decay starts after it", ["row30_a_griefers_junk_reveal_keeps_the_freeze_for_the_grace_then_anyone_ends_it", "row30_an_owner_hold_made_during_an_arm_is_not_turned_into_a_grace", "row30_griefing_cost_with_the_grace", "row29_theft_of_another_holder_is_not_paid_and_the_grace_keeps_the_vault_paused"]),
    ("F17", "Critical", "registry", "Found in review: `arm` needs no earlier commitment and a sealed claim was refused while armed, so a copier who read the Wasm of a pending sealed reveal armed first with his own payee: the reveal got `Armed` (21) and his own reveal a ledger later took the whole bounty, on any bonded pool. The copier tests had used no bond, where arming is off.",
     "2e68e5e: a sealed claim (inline or by address) whose commitment is no newer than the open arm settles under it, pays its committed payee and ends the arm `Superseded` (bond back, no strike, no grace, the pool held `Proven`); a commitment made after the arm is still refused while it is open", ["row32_a_copier_who_arms_first_cannot_take_a_sealed_claim", "row32_a_copier_who_arms_first_cannot_take_a_claim_by_address", "row32_a_copier_who_arms_first_on_the_oz_vault_gains_nothing", "row32_an_arm_older_than_the_commitment_keeps_its_priority", "row04_copier_cannot_redirect_a_sealed_claim_or_replay_it", "sm_fixed_walk_through_every_branch"]),
    ("F18", "Enhancement", "registry, sandbox", "Found in review: a paid claim said nothing about whether the freeze it set blocks the attack, so a pool whose pause leaves the exploited path open paid for a freeze that protects nothing, silently.",
     "2e68e5e: after a proven loss the Registry runs the same exploit again in a second rolled-back frame with the pool frozen (`Sandbox.run_frozen`, `run_frozen_at`; 1010 when the Guard cannot freeze) and reports `freeze_blocks` in `Outcome::Paid` and the `claimed` event; it never changes the payout", ["row33_the_freeze_blocks_the_comet_attack_on_every_claim_path", "row33_the_pause_blocks_the_oz_vault_attacks", "row33_a_vault_whose_pause_leaves_exits_open_is_paid_and_reported_not_blocked"]),
    ("F19", "Medium", "registry", "Found in review: the permissionless freeze had no bound. Re-arming after every grace kept a pool frozen about 733 ledgers in 734 (about 6,000 XLM a day at the demo's 5 XLM bond), an `expire` sent late started a full grace of its own, and any bond above zero was accepted.",
     "2e68e5e, 6841d15, 9e4f8fd: the arm budget (at most 4,320 ledgers of arm-held freeze per 17,280-ledger period, each arm reserving `arm_window + grace_ledgers + 1`; `ArmBudget`, 33; view `arm_budget`), an expiry's grace counted from the window's end and held through its last ledger (an off-by-one found in review of the fix), and a bond of at least 1% of the bounty", ["row34_arms_can_hold_a_pool_for_at_most_the_budget_in_a_day", "row34_an_expire_after_the_window_and_the_grace_lifts_the_freeze_at_once", "row34_an_expire_on_the_last_grace_ledger_still_holds_through_it", "row34_bonded_terms_whose_one_arm_does_not_fit_the_budget_or_bond_too_low_are_refused"]),
    ("F20", "High", "registry", "Found in review of the F17 fix: ending an arm returned its bond with a plain transfer. A copier who armed first and then made his account unable to receive (removed the bond token's trustline, or merged it when the bond was too small to create it again) made the honest sealed claim that ended his arm fail whole, with its Wasm public in the failed transaction; a finder who could not receive made `expire` fail for good on the `RoleLost` and `PinChanged` paths.",
     "9e4f8fd: a bond whose recipient cannot receive it joins the pool's escrow (`bond_to` is then the Registry), so the account an arm pays can never make the step that ends it fail", ["row32_a_copier_who_cannot_take_his_bond_back_cannot_block_the_sealed_claim", "row32_an_expire_whose_finder_cannot_receive_the_bond_still_ends_the_arm"]),
    ("F21", "Medium", "SDK, CLI (`protect`)", "Found in run 9 (row 47): a resumed `protect` accepted a Registry or Guard id from its state file if any contract existed at that id. A state file that was edited, stale or another vault's could name a stranger's Guard, and the run then handed it the freeze role (`set_pauser`; on Comet `set_controller`). Confirmed on testnet with the code before the fix: tx `fcbab042e95c5d40465dd9cd88aad796eb8286e3bbac6f7a4241ff2f02671bd8` set a throwaway vault's pauser to a second key's Guard. No contract changed.",
     "55aba03, c1a798f: before anything is saved or sent, a recorded Registry must be the caller's own kit from the deployment's KitFactory, a recorded Guard must run the Registry's Guard code with the caller as owner, this target and the expected getter and calls, and a recorded verifier must be the deployment's code on this target; the CLI reads the state file strictly (target, key, network, passphrase, types) and refuses an RPC on another network", ["r9:47"], "`attack/r9/sdk/protect_state.test.ts` (27 tests), `attack/r9/protect_state.ts` (testnet cases 3, 4, 9)"),
    ("F22", "Low", "SDK (claim helpers)", "Found in run 9 (row 46): `force` and `allowPinChange` were read as truthy, so `force: \"false\"` (a string from a file, an environment variable or a JS caller) sent an armed reveal whose simulation said it would be slashed. Seen on testnet: tx `30d2647a6d104a7f525125883dce82bf96bb7831d405fab12c6fac7140b2c16e`, NotPaid(1002), bond slashed (a throwaway finder). `cli/bg claim` was not affected: it takes `--force` only as a flag.",
     "340ec01: only the boolean `true` forces a claim or skips the pin check", ["r9:46"], "`attack/r9/sdk/refuse.test.ts` (force absent, false, undefined, 0, \"false\", \"true\", 1, {}; allowPinChange likewise)"),
]
EARLIER = [
    ("R2-a", "registry (second spike)", "u32 overflow in `notice_ledgers`", "fixed in the spike's third iteration; bounds now 2..=535,680", "row08_terms_out_of_range_are_refused"),
    ("R2-b", "registry (second spike)", "1-bp griefing: a scrap loss paid and froze the pool", "fixed in the spike's third iteration; `min_loss_bps` floor >= 10", "row09_floor_refuses_scraps_and_keeps_the_registration"),
]
INVARIANTS = ["never_pays_above_the_bounty", "never_pays_when_not_proven", "pool_is_frozen_after_any_paid_claim", "bond_is_conserved", "escrow_is_conserved",
              "real_exploit_on_a_healthy_pool_is_paid (liveness: a real exploit on a pool that reads healthy in the claim's frame is paid, frozen or not, and an armed finder is never slashed for it)",
              "no_one_lifts_a_freeze_they_did_not_make (F8: no step but the owner's lifts a freeze its caller did not make, no arm starts on a frozen pool, and the Guard's record matches the pool; since F19 an `expire` after the window and the grace may lift the arm's own freeze)",
              "first_discloser_is_paid (F17: a copier who arms with the Wasm of a pending sealed reveal never gets it refused, and gets back exactly his bond)"]


def read(p, default=""):
    try:
        with open(p) as f:
            return f.read()
    except OSError:
        return default


def main():
    run, root = sys.argv[1], sys.argv[2]
    meta = json.loads(read(os.path.join(run, "meta.json"), "{}"))
    results = {}
    for line in read(os.path.join(run, "results.txt")).splitlines():
        m = re.match(r"(ok|failed|ignored) (\S+)", line)
        if m:
            results[m.group(2).split("::")[-1]] = m.group(1)
    log = read(os.path.join(run, "tests.log"))
    notes = [l.strip() for l in log.splitlines() if re.match(r"^\[(row\d\d|cost|fuzz|sm|sm-fixed|F6)\]", l.strip())]
    tn = json.loads(read(os.path.join(run, "testnet.json"), "null") or "null")
    tn_rows = {}
    if tn:
        for r in tn["rows"]:
            tn_rows.setdefault(r["row"], []).append(r)
    explorer = (tn or {}).get("explorer", "https://stellar.expert/explorer/testnet")
    link = lambda h: f"[{h[:10]}...]({explorer}/tx/{h})"
    commit, date = meta.get("commit", "?"), meta.get("date", "?")

    out = []
    w = out.append
    w("# Break Glass attack report")
    w("")
    w(f"Run **{meta.get('run', '?')}** on commit **{commit}**, {date}. Generated by `attack/run.sh` from a clean export of that commit")
    w(f"(contracts built with `stellar contract build`, tests against the built Wasm in enforcing auth mode, never `mock_all_auths`).")
    w(f"Toolchain {meta.get('rustc', '?')}; soroban-sdk 30.0.0; stellar CLI {meta.get('stellar', '?')}.")
    w("")
    total = len(results)
    passed = sum(1 for v in results.values() if v == "ok")
    failed = [k for k, v in results.items() if v != "ok"]
    rows_fail = 0
    table = []
    for n, name, what in ROWS:
        tests = sorted(k for k in results if k.startswith(f"row{n:02d}_"))
        ok_unit = all(results[t] == "ok" for t in tests) and bool(tests)
        tr = tn_rows.get(n, [])
        ok_tn = all(r["pass"] for r in tr)
        status = "PASS" if ok_unit and ok_tn else "FAIL"
        rows_fail += status == "FAIL"
        unit = f"{sum(results[t] == 'ok' for t in tests)}/{len(tests)} unit"
        tnet = f", {sum(r['pass'] for r in tr)}/{len(tr)} testnet" if tr else (", testnet not run" if n in TOOL else "")
        table.append(f"| {n} | {name} | {what} | {TOOL.get(n, 'unit')} | {status} ({unit}{tnet}) | {commit} | {date[:10]} |")
    w(f"**Result: {len(ROWS) - rows_fail} of {len(ROWS)} rows PASS; {passed} of {total} tests pass"
      + (f"; testnet {sum(r['pass'] for r in tn['rows'])} of {len(tn['rows'])} rows pass" if tn else "; testnet rows not run in this pass") + ".**")
    r9 = r9_rows(run, root, sys.argv[3:])
    if r9 is not None:
        must = [x for x in r9 if x[1]]
        w("")
        w(f"**Judge-path rows (run 9): {sum(x[2] == 'PASS' for x in must)} of {len(must)} must-pass rows PASS"
          + f"; {sum(x[2] == 'PASS' for x in r9 if not x[1])} of {sum(1 for x in r9 if not x[1])} nice-to-have rows PASS.**")
    if failed:
        w("")
        w("Failing tests: " + ", ".join(f"`{t}`" for t in sorted(failed)))
    w("")
    w("## Rows")
    w("")
    w("Unit = a Rust test against the built Wasm in the Soroban test host (`attack/src/rows_*.rs`). Testnet = a real")
    w("transaction on Stellar testnet through the SDK (`attack/scripts/testnet.ts`), on a stack deployed from the same commit.")
    w("")
    w("| Row | Attack | What it tests | Tool | Result | Commit | Date |")
    w("|---|---|---|---|---|---|---|")
    out.extend(table)
    w("")
    w("## Findings")
    w("")
    w("F1 to F6 were found by this suite before run 1 (pre-runs on 9d8d51c and the working tree, 25 Dec 2026), reported")
    w("to the contract track with a failing test, fixed, and are now guarded by the tests named. F7 was found by an outside")
    w("review after run 2; its guards were written to fail on the old code first (each `row21_*` paying test and the fixed")
    w("walk fail on de6d3e5, see History). F8 to F13 were found in review after run 4; rows 23 to 27 were written")
    w("first and 13 of their 14 tests fail on 418532a (the 14th, `row26_not_proven_under_an_arm_still_slashes_and_lifts_the_arms_own_freeze`,")
    w("pins the old behaviour that stays), as does `vault_verifier_reads_a_stock_oz_fungible_vault`. Removing the Guard's")
    w("arm-only check makes the fixed walk fail on `no_one_lifts_a_freeze_they_did_not_make`. A review of those fixes found")
    w("three more holes, each now under F8 or F9: zero supply read value 0, so an exploit holding every share that exited")
    w("them all was paid the whole bounty; a held pool registered again with a new Guard lost its hold; one forwarded call of")
    w("a longer unfreeze list cleared the hold. Their four tests (`row24_an_exploit_holding_every_*`, `row23_a_pool_held_*`,")
    w("`row23_forwarding_one_call_*`) fail on 47a126a and pass on the fix. F14 to F16 were found in review")
    w("after run 5; their regression tests (`crates/tests/src/canary.rs`, `crates/tests/src/grace.rs`) fail on the c5fdb4e")
    w("contracts (the redemption probe pays 12.57%, the canary theft gets NotPaid(1002), the pool is unpaused after a slash")
    w("and after an expiry) and pass on the fix; rows 28 to 31 add the attack angles. Row 31 is the second Guard role shape,")
    w("not a finding. F17 to F19 were found in review after run 6. Rows 32 and 34 were written first and all 12 of their")
    w("tests fail on 57032af (the finder's sealed claim gets 21 after a copier arms first; a sixth arm a day is taken; a late")
    w("`expire` starts a full grace), as do the bonded variants of the copier tests and the state machine's fixed walk")
    w("(`first_discloser_is_paid`); row 33 needs the new outcome and does not compile there. A review of those fixes")
    w("found F20 (a bond refund the copier could make fail) and an off-by-one in the expiry's grace; their three tests")
    w("fail on 554e5cf, the last commit before the fix, and pass on it.")
    frows = []
    r9_result = {row: r for row, _, r, *_ in (r9 or [])}
    for fid, sev, where, what, fix, guards, *shown in FINDINGS:
        if all(g.startswith("r9:") for g in guards):
            # a finding outside the contracts, held by judge-path rows (r9.json) rather than by Rust tests
            # the rows' own verdict: an INCONCLUSIVE row is neither a pass nor a failed guard
            rs = [r9_result.get(int(g[3:])) for g in guards] if r9 is not None else []
            now = ("PASS" if all(x == "PASS" for x in rs) else "FAIL" if "FAIL" in rs else "INCONCLUSIVE") if r9 is not None \
                else ("row " if len(guards) == 1 else "rows ") + ", ".join(g[3:] for g in guards) + " of run 9"
        else:
            now = "PASS" if all(results.get(g) == "ok" for g in guards) else "FAIL"
        frows.append((fid, now, f"| {fid} | {sev} | {where} | {what} | {fix} | {shown[0] if shown else ', '.join(f'`{g}`' for g in guards)} | {now} |"))
    for fid, where, what, fix, guard in EARLIER:
        now = "PASS" if results.get(guard) == "ok" else "FAIL"
        frows.append((fid, now, f"| {fid} | (spike) | {where} | {what} | {fix} | `{guard}` | {now} |"))
    # the sentence is written only when it is true: a guard that failed or gave no verdict is named instead
    open_guards = [fid for fid, now, _ in frows if now in ("FAIL", "INCONCLUSIVE")]
    if open_guards:
        w(f"Run {meta.get('run', '?')} does not confirm every guard: see the Now column for {', '.join(open_guards)}.")
    else:
        w(f"Run {meta.get('run', '?')} confirms each guard passes.")
    w("")
    w("| Id | Severity | Where | What | Fix | Guarded by | Now |")
    w("|---|---|---|---|---|---|---|")
    for _, _, line in frows:
        w(line)
    w("")
    w("Not a contract bug, recorded so nobody chases it: in the row 3 settlement-starvation sweep, at 102% and 105% of a")
    w("claim's measured cost the Soroban test host panics after the call has already settled (it records the auth tree")
    w("with the budget spent). The state after it is a full settlement (paid, escrow down, frozen), never half; on-chain")
    w("the transaction is atomic either way. The test classifies by the state left behind.")
    w("")
    if tn:
        try:
            dep = json.loads(subprocess.run(["git", "-C", root, "show", f"{tn.get('commit') or commit}:deployments/testnet.json"], capture_output=True, text=True, check=True).stdout)
        except Exception:
            dep = {}
        dep_reg = dep.get("contracts", {}).get("registry", "?")
        stack_reg = tn.get("stack", {}).get("registry", "?")
        acct = lambda a: f"[{a[:8]}...]({explorer}/contract/{a})" if a and a != "?" else "?"
        w("## Testnet rows")
        w("")
        w(f"Rows 3, 4, 6 and 11 ran on a fresh stack the run deployed from commit {tn.get('commit', '?')} (Registry {acct(stack_reg)}),")
        w(f"with the run's own `bg-attack-*` identities. Row 12 checked the published deployment, `deployments/testnet.json` at that")
        w(f"commit (Registry {acct(dep_reg)}, deployed at ledger {dep.get('ledger', '?')}). Run at {tn.get('date', '?')}; {tn.get('seconds', '?')} s;")
        w(f"fees {tn.get('feesXlm', '?')} XLM.")
        w("")
        w("| Row | Check | Result | Ran on | Detail | Transactions |")
        w("|---|---|---|---|---|---|")
        for r in tn["rows"]:
            on = f"published deployment {acct(dep_reg)}" if r["row"] == 12 else f"fresh stack {acct(stack_reg)}"
            w(f"| {r['row']} | {r['what']} | {'PASS' if r['pass'] else 'FAIL'} | {on} | {r['detail'].replace('|', '/')} | {' '.join(link(h) for h in r['txs'])} |")
        if tn.get("race"):
            w("")
            w("### Row 4: freeze first against a pre-signed thief")
            w("")
            w("Before each arm the thief simulated and signed his real run against the live pool. The arm then landed,")
            w("one ledger passed, and both transactions were sent together, alternating which went first. So the thief")
            w("always met a frozen pool: freeze first wins by design, not by luck. A true race is the plain sealed claim,")
            w("with no freeze before the reveal: see the baseline below.")
            w("")
            w("| Trial | Sent first | Claim | Thief | Pool unchanged | Still frozen | Winner |")
            w("|---|---|---|---|---|---|---|")
            for r in tn["race"]:
                c, t = r["claim"], r["thief"]
                yn = lambda b: "yes" if b else "NO"
                led = lambda x: f"L{x['ledger']}" if x.get("ledger") is not None else "not in a ledger"
                w(f"| {r['trial']} | {r['sentFirst']} | {link(c['hash']) if c.get('hash') else '-'} {led(c)} | {link(t['hash']) if t.get('hash') else '-'} {led(t)}: {'DRAINED' if t['ok'] else t.get('error')} | {yn(r['poolUnchanged'])} | {yn(r['frozenAfter'])} | {r['winner']} |")
            wins = sum(r["winner"] == "finder" for r in tn["race"])
            same = sum(r["claim"].get("ledger") == r["thief"].get("ledger") for r in tn["race"])
            w("")
            w(f"The thief's run failed on the frozen pool {wins} of {len(tn['race'])} times (thief {sum(r['winner'] == 'THIEF' for r in tn['race'])}); {same} trials had both in the same ledger.")
            w("The thief's error #14 is Comet's own `ErrFreezeOnlyWithdrawals`: the pool was frozen by the arm before his run applied.")
        w("")
    ev_dir = os.path.join(root, "deployments/evidence")
    races = sorted(f for f in (os.listdir(ev_dir) if os.path.isdir(ev_dir) else []) if re.match(r"race-\d{4}-\d\d-\d\d\.json$", f))
    if races:
        rv = json.loads(read(os.path.join(ev_dir, races[-1]), "{}") or "{}")
        ff, bl = rv.get("freezeFirst", {}), rv.get("baseline", {})
        if ff and bl:
            ft, bt = ff["tally"], bl["tally"]
            w("### Race baseline: two ready transactions in the same ledger")
            w("")
            w(f"From `deployments/evidence/{races[-1]}` (`./run.sh --race` on commit {rv.get('commit', '?')}, {rv.get('date', '?')[:16]}Z; a fresh")
            w("protected Comet pool per trial). In both modes the thief's real run is signed before anything else and sent in the")
            w("same moment as the finder's reveal, alternating which is sent first. Freeze first: the finder armed a ledger before.")
            w("Baseline: a plain sealed claim with no arm (only the commitment's hash was public a ledger before).")
            w("")
            w("| Mode | Trials | Finder paid, thief refused | Thief drained the pool | Neither |")
            w("|---|---|---|---|---|")
            w(f"| freeze first (arm) | {ft['trials']} | {ft['finder']} | {ft['thief']} | {ft['neither']} |")
            w(f"| baseline (plain sealed claim) | {bt['trials']} | {bt['finder']} | {bt['thief']} | {bt['neither']} |")
            w("")
            same = sum(1 for r in bl["trials"] if r["claim"].get("ledger") is not None and r["claim"].get("ledger") == r["thief"].get("ledger"))
            first = sum(1 for r in bl["trials"] if (r["sentFirst"] == "claim") == (r["winner"] == "finder"))
            w(f"Without the arm the thief drained the pool {bt['thief']} of {bt['trials']} times. Both transactions landed in the same")
            w(f"ledger in {same} of {bt['trials']} trials, and the order the network applies them in decides, not the order they were")
            w(f"sent: the side sent first won {first} of {bt['trials']}. When the thief's run applies first the reveal finds the pool")
            w("already broken (1003: frozen, nothing paid). That is the race the arm takes away: once the arm has landed, the")
            w("thief's run can only meet a frozen pool.")
            w("")
            w("Read the baseline as an upper bound for a copier who must react with one transaction. Its thief is pre-signed:")
            w("his run exists before the reveal is sent, so both are two ready transactions in the same ledger. A real copier")
            w("would first have to see the reveal, which Stellar's RPC and Horizon do not show before it is applied (there is")
            w("no public mempool; watching the queue needs a node of his own on the network), then build, sign and send his run")
            w("in time for the same ledger. We did not build one. A copier who does run such a node and sends many copies from")
            w("many accounts can do better than one copy, because stellar-core orders a ledger's transactions by their hashes,")
            w("not by fee or arrival. So the protection rests on freeze first, which leaves nothing to race once the arm has")
            w(f"landed, not on the plain sealed claim winning the order ({bt['thief']} of {bt['trials']} lost here).")
            w("")
            w("| Trial | Sent first | Claim | Thief | Pool unchanged | Winner |")
            w("|---|---|---|---|---|---|")
            for r in bl["trials"]:
                c, t = r["claim"], r["thief"]
                w(f"| {r['trial']} | {r['sentFirst']} | {link(c['hash']) if c.get('hash') else '-'} L{c.get('ledger')} {c.get('outcome', '')} | {link(t['hash']) if t.get('hash') else '-'} L{t.get('ledger')}: {'DRAINED' if t['ok'] else t.get('error')} | {'yes' if r['poolUnchanged'] else 'NO'} | {r['winner']} |")
            w("")
    w("## History (superseded runs)")
    w("")
    w(f"Kept for the record; none of these results count for run {meta.get('run', '?')}.")
    w("")
    w("| When (UTC, 25 Dec) | Code | Testnet target | What ran | Outcome |")
    w("|---|---|---|---|---|")
    w("| 10:30-12:30 | 9d8d51c, then the working tree with fixes in progress | none | unit rows 1-20 | found F1-F6 (failing tests sent to the contract track) |")
    w("| 12:34-12:42 | working tree before d9a17be (pre-fix stack) | fresh stack | rows 3, 6, 11, 12 | all pass; superseded: re-run on the fixed code below |")
    w("| 12:52-13:06 | 18edffa (fixed contracts) | fresh stack | full run with 16 races | 75/75 tests, 5/5 testnet rows; superseded because race 1's pre-signed thief transaction expired (txTooLate) while the unpadded-claim check ran on the same pool, so only 15 races were contested. Fixed in 2e9a68f (the unpadded claim gets its own pool; a race counts only if the thief's transaction reached a ledger). |")
    if meta.get("run") not in ("1", None):
        w("| 13:07-13:24 | 2e9a68f | fresh stack | run 1: the full suite with 16 races | 20/20 rows, 75/75 tests, 5/5 testnet rows. Superseded by run 2 after a review (11 findings, fixed in 95aa5ef to f85206b). Among them, in the contracts: under an arm the pin-changed and found-broken paths published `frozen = true` without checking (now the result of a real freeze call; `crates/tests/src/flows.rs` `pin_change_under_an_arm_publishes_the_real_freeze_state`), and the Comet verifier's reading overflowed I256 above about 2^51 per token (now total up to `i128::MAX`; `crates/tests/src/verifier.rs` `verifier_reading_is_total_at_extreme_balances`). Row 3 now uses the real 400M-instruction testnet limit, not 600M. |")
    if meta.get("run") not in ("1", "2", None):
        w("| 14:33-14:51 | f85206b | fresh stack | run 2: the full suite with 16 races | 20/20 rows, 75/75 tests, 5/5 testnet rows. Superseded by run 3: a review found F7 (a real exploit read as not proven once value accrued above the deploy-time floor). The new guards were first run against the de6d3e5 contracts: the two repros of the finding (`crates/tests/src/flows.rs` `f7_*`), three of the paying `row21_*` tests and the state machine's fixed walk (liveness invariant) fail there, and pass on the fix. |")
    if meta.get("run") not in ("1", "2", "3", None):
        w("| 16:27 (testnet rows) | 385ed05 | fresh stack | run 3: the full suite with 16 races | 21/21 rows, 80/80 tests, 5/5 testnet rows. Superseded by run 4, which adds row 22 (a share vault on OpenZeppelin `Pausable` as a second pool shape) and its six tests. The product contracts' Wasm is the same as in the deployment of 25 Dec built from 11b17f1. |")
    if meta.get("run") not in ("1", "2", "3", "4", "5", None):
        w("| 20:02 | a9cbe7e | fresh stack | run 5: the full suite with 16 races | 27/27 rows, 104/104 tests, 5/5 testnet rows. Superseded by run 6: reviews found F14 to F16 (a vault that deploys capital paid for a normal redemption; an authorization bug left the share price alone, so the finder was slashed and the vault reopened; a slashed arm reopened the pool at once) and asked for an OZ `AccessControl` role shape (row 31). |")
    if meta.get("run") not in ("1", "2", "3", "4", None):
        w("| 17:55 (testnet rows) | 3c3778e | fresh stack | run 4: the full suite with 16 races | 22/22 rows, 86/86 tests, 5/5 testnet rows. Superseded by run 5: a review found F8 to F13 (a stranger could lift another's freeze for one bond, a free 1003 on an emptied vault, an owner freeze before a sealed reveal, an unpaid loss under an arm, cheap repeated arms, a non-OZ vault interface). Rows 23 to 27 fail on 418532a, the last commit before the fix (13 of 14 tests), and pass on the fix. |")
    w("")
    w("## State machine (proptest)")
    w("")
    sm = [l for l in notes if l.startswith("[sm")]
    smt = "sm_registry_lifecycle_holds_the_eight_invariants"
    w(f"`attack/src/sm.rs`: random sequences of up to 24 operations (commit, sealed claim, copier claim, a copier arming with a pending reveal's Wasm, arm, armed claim, expire,")
    w(f"request withdraw, withdraw, register again, owner unfreeze, owner hold, ratchet, a thief's real run, a trader's fee-paying round trip,")
    w(f"a donation, anyone's gulp, anyone's end of a grace hold, ledger advance) over three pools (the third with a grace),")
    w(f"{meta.get('sm_cases', '?')} sequences plus one fixed walk through every branch. After every step it checks:")
    w("")
    for i in INVARIANTS:
        name, _, why = i.partition(" (")
        w(f"- `{name}`" + (f" ({why}" if why else ""))
    w("")
    w(f"Result: random sequences **{results.get(smt, 'not run').upper()}**, fixed walk **{results.get('sm_fixed_walk_through_every_branch', 'not run').upper()}**.")
    tot = {}
    for l in sm:
        if l.startswith("[sm]"):
            for k, v in re.findall(r"([a-z-]+) (\d+)", l):
                tot[k] = tot.get(k, 0) + int(v)
    if tot:
        w(f"Across the random sequences: {tot.get('steps', 0)} steps, {tot.get('paid', 0)} paid claims, {tot.get('not-paid', 0)} not-paid claims, {tot.get('arms', 0)} arms, {tot.get('withdrawals', 0)} withdrawals, {tot.get('round-trips', 0)} fee-paying round trips, {tot.get('refused', 0)} arms refused on a frozen pool, {tot.get('holds-kept', 0)} holds kept past an arm's end.")
    for l in sm:
        if l.startswith("[sm-fixed]"):
            w(f"Fixed walk: {l[11:]}.")
    w("")
    w("## Fuzzing")
    w("")
    w(f"Time per proptest target: {meta.get('fuzz_secs', '?')} s (and at least 12 cases). Each run prints its seed; `BG_FUZZ_SEED` replays it.")
    w("")
    w("| Target | Over | Result |")
    w("|---|---|---|")
    fz = {m.group(1): l for l in notes for m in [re.match(r"\[fuzz\] ([a-z-]+): \d", l)] if m}
    for key, test, over in [("codec", "fuzz_codec", "`decode_loss`, `encode_loss`, `loss_bps`, `payout` on random and boundary values"),
                            ("verdicts", "fuzz_verdicts_through_the_registry", "random Sandbox codes under random terms, through a real Registry and Guard"),
                            ("claim-inputs", "fuzz_claim_inputs", "claims with random bytes, truncated and bit-flipped exploits, wrong salts and payees, young commitments")]:
        line = fz.get(key, "").split(": ", 1)[-1]
        w(f"| proptest `{test}` | {over} | {results.get(test, 'not run').upper()}: {line} |")
    co = [l for l in notes if l.startswith("[fuzz] claim-inputs outcomes")]
    lf = read(os.path.join(run, "libfuzzer.txt")).strip()
    w(f"| cargo-fuzz (libFuzzer) `codec` | the same codec properties, coverage-guided, overflow checks on | {lf.replace('[cargo-fuzz] codec: ', '') or 'not run'} |")
    if co:
        w("")
        w(co[0][7:] + ".")
    w("")
    w("## Scout")
    w("")
    sc_commit = read(os.path.join(root, "docs/scout/COMMIT")).strip() or "?"
    w(f"CoinFabrik `cargo-scout-audit` 0.3.19 on commit {sc_commit}. Reports and the full triage: `docs/scout/`.")
    w("")
    w("| Contract | Critical | Medium | Enhancement |")
    w("|---|---|---|---|")
    tc = tm = te = 0
    for n in ["registry", "sandbox", "guard", "launcher", "kit-factory", "cometkit", "comet-value-per-share"]:
        md = read(os.path.join(root, f"docs/scout/{n}.md"))
        m = re.search(r"\| \S+ \| Analyzed \| (\d+) \| (\d+) \| (\d+) \| (\d+) \|", md)
        if m:
            c, me, _mi, e = map(int, m.groups())
            tc, tm, te = tc + c, tm + me, te + e
            w(f"| {n} | {c} | {me} | {e} |")
        else:
            w(f"| {n} | ? | ? | ? |")
    w(f"| **total** | **{tc}** | **{tm}** | **{te}** |")
    w("")
    w("Triage: 0 true positives. The Critical findings are counters, an intended XOR and arithmetic whose bounds the code")
    w("checks on the line before; every crate also builds with `overflow-checks = true`, so an overflow traps the whole call.")
    w("")
    w("## Measurements")
    w("")
    cost = [l for l in notes if l.startswith("[cost]")]
    if cost:
        w("Attacker's cost per action (row 9; Soroban test host resources of the call):")
        w("")
        w("| Call | Instructions | Memory bytes | Disk read bytes | Write entries | Write bytes |")
        w("|---|---|---|---|---|---|")
        for l in cost:
            w("| " + l[7:].strip() + " |")
        w("")
    w("Other measurements printed by the tests:")
    w("")
    w("```")
    for l in notes:
        if not l.startswith("[sm") and not l.startswith("[fuzz]") and not l.startswith("[cost]"):
            w(l)
    w("```")
    w("")
    if r9 is not None:
        w("## Judge-path rows (run 9)")
        w("")
        w("What a judge reads or clicks first: the public texts, the site, the SDK and CLI guards, a fresh clone. Run by")
        w("`attack/r9/run.sh` on the same commit; one line per check in `r9.json` of the run directory. A row passes only")
        w("if each of its checks passed and its red control (one planted violation) failed as it should. A row that was")
        w("run again on a later commit names that commit beside its result.")
        w("")
        w("| Row | Check | Must | Result | Checks | Red control | Not passed |")
        w("|---|---|---|---|---|---|---|")
        first = r9_commit(run)
        for row, must, r, ls, reds, why, at in r9:
            checks = [x for x in ls if x["sub"] != "red-control"]
            bad = "; ".join([why] * bool(why) + [f"{x['sub']}: {x['result']}" + (f" ({brief(x['note'])})" if x["note"] else "") for x in checks if x["result"] != "PASS"])
            on = "" if at == first else f" (on `{at}`)"
            w(f"| {row} | {R9_ROWS.get(row, '?')} | {'yes' if must else 'no'} | {r}{on} | {sum(x['result'] == 'PASS' for x in checks)} of {len(checks)} | {reds} | {bad.replace('|', '/') or '-'} |")
        w("")
        notes = [n for n in row_notes(root) if n[0] in R9_ROWS]  # rows above, and rows no r9.json holds
        if notes:
            w("Notes on the rows (a note changes no result; a row no `r9.json` holds is not in the table or its count):")
            w("")
            for row, date, note in notes:
                w(f"- **Row {row}** ({date}). {note}")
            w("")
    w("## How to run it")
    w("")
    w("```")
    w("attack/run.sh                      # unit rows, state machine, fuzzers on HEAD; writes this file")
    w("attack/run.sh --testnet            # also the testnet rows (needs the stellar CLI; bg-attack-* identities)")
    w("attack/run.sh --commit <c> --run N # a numbered run on a fixed commit")
    w("attack/scout.sh [commit]           # CoinFabrik Scout (slow; nightly)")
    w("```")
    w("")
    with open(os.path.join(root, "docs/attack-report.md"), "w") as f:
        f.write("\n".join(out))
    print(f"docs/attack-report.md: {len(ROWS) - rows_fail}/{len(ROWS)} rows pass, {passed}/{total} tests")
    return 1 if rows_fail else 0


if __name__ == "__main__":
    sys.exit(main())
