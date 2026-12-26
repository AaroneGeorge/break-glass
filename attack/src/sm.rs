//! State-machine property test over the Registry lifecycle.
//!
//! proptest draws a sequence of operations (commit, sealed claim, copier claim, a copier arming with the Wasm of a
//! pending sealed reveal, arm, armed claim, expire, request
//! withdraw, withdraw, register again, owner unfreeze, owner hold, ratchet, a thief running the attack for real, a
//! trader's normal round trip that pays fees, a donation, anyone's `gulp`, anyone's `end_grace`, ledger advance) over
//! three pools of one kit: one without a bond (sealed claims only), one with a bond (freeze first) and one with a
//! bond and a grace hold (`GRACE` ledgers after a slashed or expired arm). Every call goes to the built Wasm in
//! enforcing auth mode; refusals are part of the run. After every step these invariants are checked:
//!
//! 1. `never_pays_above_the_bounty`: a payout is at most the registration's bounty, and the payouts of one
//!    registration add up to at most its bounty (so at most one payout).
//! 2. `never_pays_when_not_proven`: a payout only for a real exploit Wasm on a pool that read healthy before the
//!    claim, never for the do-nothing Wasm or a copier's reveal, and exactly `amount` reaches the committed payee.
//! 3. `pool_is_frozen_after_any_paid_claim`: right after a payout the pool is frozen.
//! 4. `bond_is_conserved`: no XLM is created or lost across all accounts and the Registry, and a bond goes back to
//!    the finder or to the protocol, nowhere else.
//! 5. `escrow_is_conserved`: the Registry holds exactly the live escrows plus the open bonds, an escrow falls only
//!    by a payout, and it leaves by `withdraw` only after a payout or a full notice, never while armed.
//! 6. `real_exploit_on_a_healthy_pool_is_paid` (liveness, finding F7): a settled claim with a real exploit Wasm,
//!    on a pool that reads healthy where the claim reads it (a do-nothing probe of the Sandbox does not answer
//!    1003), with the exploit's capital in place, is paid, frozen or not (the Sandbox thaws in its frame, F10), and
//!    under an arm the bond goes back to the finder: never slashed. Fees, donations, `gulp` and `ratchet` in
//!    between must not change that. On de6d3e5 (loss judged against the deploy-time floor) the fixed walk fails it.
//! 7. `no_one_lifts_a_freeze_they_did_not_make` (finding F8): a step that is not the owner's lifts no freeze, except
//!    an arm's own freeze when that arm ends in that step (never on the grace pool: there the end of an arm never
//!    lifts a freeze) and a grace hold that `end_grace` ends after its last ledger; an arm never starts on a frozen
//!    pool; and the Guard's record of who holds the freeze always matches the pool (frozen exactly when a holder is
//!    recorded). With the
//!    Guard's arm-only check removed (what 418532a did: any slashed or expired arm unfroze), the fixed walk fails it:
//!    "Expire { pool: 1 } lifted a freeze held by Owner".
//! 8. `first_discloser_is_paid` (finding F17): when a copier arms with the Wasm of a pending sealed reveal and his
//!    arm applies first, the reveal is never refused for it (`Armed`, 21); a real exploit on a healthy pool pays the
//!    committed payee (invariant 6), and the copier gets back exactly his bond. On 57032af the fixed walk fails it:
//!    "first_discloser_is_paid: a copier's arm refused the reveal it copied".
//!
//! "Healthy" in 2 and 6 is the Sandbox's own first reading (after `prepare`), taken with a rolled-back probe.
//!
//! `BG_SM_CASES` sets the number of sequences (default 24, up to 24 steps each).
use crate::common::*;
use bg_testkit::*;
use proptest::prelude::*;
use soroban_sdk::{Address, Bytes, BytesN};
use std::vec;
use std::vec::Vec as V;

#[derive(Debug, Clone)]
enum Op {
    Commit {
        pool: u8,
        who: u8,
        ex: u8,
    },
    ClaimSealed {
        pool: u8,
        who: u8,
    },
    CopierClaim {
        pool: u8,
        who: u8,
    },
    /// `who`'s sealed reveal is pending; a copier (the thief) arms with its Wasm and his own payee, applied first,
    /// then the reveal lands in the same ledger.
    CopierArm {
        pool: u8,
        who: u8,
    },
    Arm {
        pool: u8,
        who: u8,
        ex: u8,
    },
    ClaimArmed {
        pool: u8,
    },
    Expire {
        pool: u8,
    },
    RequestWithdraw {
        pool: u8,
    },
    Withdraw {
        pool: u8,
    },
    Register {
        pool: u8,
    },
    Unfreeze {
        pool: u8,
    },
    /// The owner freezes and holds the pool through its Guard (`Guard.hold`).
    Hold {
        pool: u8,
    },
    Ratchet {
        pool: u8,
    },
    Thief {
        pool: u8,
    },
    /// A trader's normal round trip: A in (pct% of a third of the A reserve), every B received back. Fees only.
    Swap {
        pool: u8,
        pct: u8,
    },
    /// Anyone sends pct% of a token's reserve to the pool, without `gulp`.
    Donate {
        pool: u8,
        tok: u8,
        pct: u8,
    },
    /// Anyone calls Comet's open `gulp` (it works while frozen).
    Gulp {
        pool: u8,
        tok: u8,
    },
    /// Anyone calls the Registry's `end_grace`.
    EndGrace {
        pool: u8,
    },
    Advance(u8),
}

fn op() -> impl Strategy<Value = Op> {
    let p = 0u8..3;
    prop_oneof![
        4 => (p.clone(), 0u8..3, 0u8..3).prop_map(|(pool, who, ex)| Op::Commit { pool, who, ex }),
        4 => (p.clone(), 0u8..3).prop_map(|(pool, who)| Op::ClaimSealed { pool, who }),
        1 => (p.clone(), 0u8..3).prop_map(|(pool, who)| Op::CopierClaim { pool, who }),
        2 => (p.clone(), 0u8..2).prop_map(|(pool, who)| Op::CopierArm { pool, who }),
        3 => (p.clone(), 0u8..2, 0u8..3).prop_map(|(pool, who, ex)| Op::Arm { pool, who, ex }),
        3 => p.clone().prop_map(|pool| Op::ClaimArmed { pool }),
        1 => p.clone().prop_map(|pool| Op::Expire { pool }),
        1 => p.clone().prop_map(|pool| Op::RequestWithdraw { pool }),
        1 => p.clone().prop_map(|pool| Op::Withdraw { pool }),
        1 => p.clone().prop_map(|pool| Op::Register { pool }),
        1 => p.clone().prop_map(|pool| Op::Unfreeze { pool }),
        1 => p.clone().prop_map(|pool| Op::Hold { pool }),
        1 => p.clone().prop_map(|pool| Op::Ratchet { pool }),
        1 => p.clone().prop_map(|pool| Op::Thief { pool }),
        2 => (p.clone(), 1u8..=100).prop_map(|(pool, pct)| Op::Swap { pool, pct }),
        2 => (p.clone(), 0u8..2, 1u8..=10).prop_map(|(pool, tok, pct)| Op::Donate { pool, tok, pct }),
        2 => (p.clone(), 0u8..2).prop_map(|(pool, tok)| Op::Gulp { pool, tok }),
        2 => p.clone().prop_map(|pool| Op::EndGrace { pool }),
        3 => (1u8..=8).prop_map(Op::Advance),
        1 => Just(Op::Advance(GRACE as u8)),
    ]
}

/// The exploit Wasm by index: two real attacks (two amounts) and the do-nothing Wasm.
fn wasm(ex: u8) -> &'static [u8] {
    [EXPLOIT_COMET, EXPLOIT_COMET_ONE, HARMLESS][ex as usize % 3]
}

struct Ghost {
    /// Payouts of the current registration of each pool.
    paid_in_epoch: [i128; 3],
    /// The last commitment each (pool, payee) made: (ex, salt).
    commits: V<((u8, u8), (u8, BytesN<32>))>,
    /// The open arm's reveal data per pool: (payee, ex, salt, copied), as the finder knows it. `copied`: a copier's
    /// arm, made with the Wasm of someone else's reveal.
    arms: [Option<(Address, u8, BytesN<32>, bool)>; 3],
    n: u8,
    total_xlm: i128,
    /// Counters for the report: [steps, paid, not paid, refused, armed, withdrawn, round trips, arms refused on a
    /// frozen pool, holds that outlived an arm's end, grace holds set, grace holds ended by anyone, copiers' arms
    /// that applied before the reveal they copied].
    stats: [u32; 12],
}

struct World {
    w: W,
    pools: [Spawned; 3],
    terms: [Terms; 3],
    trader: Trader,
    g: Ghost,
}

/// What a claim needs for invariant 6, taken just before it.
struct Pre {
    payee_before: i128,
    healthy: bool,
    live: bool,
}

fn who(w: &W, i: u8) -> Address {
    match i % 3 {
        0 => w.finder.clone(),
        1 => w.whitehat.clone(),
        _ => w.thief.clone(),
    }
}

impl World {
    fn new() -> World {
        let mut w = W::new();
        let t0 = w.terms(0);
        let t1 = w.terms(BOND);
        let t2 = w.terms_grace(BOND);
        let p0 = w.spawn(t0.clone());
        let p1 = w.spawn(t1.clone());
        let p2 = w.spawn(t2.clone());
        w.fund_inline(EXPLOIT_COMET);
        w.fund_inline(EXPLOIT_COMET_ONE);
        let total_xlm = xlm_total(&w, &[]);
        let trader = Trader::new(&w);
        World {
            w,
            pools: [p0, p1, p2],
            terms: [t0, t1, t2],
            trader,
            g: Ghost {
                paid_in_epoch: [0; 3],
                commits: V::new(),
                arms: [None, None, None],
                n: 0,
                total_xlm,
                stats: [0; 12],
            },
        }
    }

    fn salt(&mut self) -> BytesN<32> {
        self.g.n = self.g.n.wrapping_add(1);
        let mut b = [0u8; 32];
        b[0] = 0x5a;
        b[1] = self.g.n;
        BytesN::from_array(&self.w.env, &b)
    }

    /// The Sandbox's own first reading (after `prepare`): a do-nothing probe that is rolled back. 1003 = broken.
    fn healthy(&self, p: usize) -> bool {
        let sb = sandbox::Client::new(&self.w.env, &self.w.sandbox);
        let sp = &self.pools[p];
        err(sb.try_run_inline(&sp.pool, &sp.verifier, &sp.guard, &Bytes::from_slice(&self.w.env, HARMLESS))) != 1003
    }

    /// Invariant 6's preconditions other than the Wasm: healthy where the claim reads it, the exploit's capital
    /// covers the attack (it needs about the pool's A reserve), and a sealed claim's Guard can thaw (it holds the role).
    fn pre(&self, p: usize, ex: u8, payee: &Address, armed: bool) -> Pre {
        let w = &self.w;
        let sp = &self.pools[p];
        let capital = ex < 2 && w.bal(&w.a, &w.inline_addr(wasm(ex))) >= w.comet(&sp.pool).get_balance(&w.a);
        // A paid sealed claim under the payee's own open arm (he committed, then armed) ends it Superseded and returns
        // his bond as well: count it as his before the claim.
        let own_bond = match w.reg().arm_of(&sp.pool) {
            Some(a) if !armed && &a.finder == payee => a.bond,
            _ => 0,
        };
        Pre {
            payee_before: w.bal(&w.xlm, payee) + own_bond,
            healthy: self.healthy(p),
            live: capital && (armed || w.guard(&sp.guard).armed()),
        }
    }

    /// Check the outcome of a settled claim against invariants 1 to 3.
    #[allow(clippy::too_many_arguments)]
    fn on_claim(&mut self, p: usize, out: &Outcome, ex: u8, payee: &Address, pre: &Pre, honest: bool) {
        let w = &self.w;
        let (before, healthy) = (pre.payee_before, pre.healthy);
        // 6. real_exploit_on_a_healthy_pool_is_paid
        if ex < 2 && honest && healthy && pre.live {
            assert!(
                matches!(out, Outcome::Paid(..)),
                "real_exploit_on_a_healthy_pool_is_paid: a real exploit on a healthy pool got {out:?}"
            );
        }
        self.g.stats[if matches!(out, Outcome::Paid(..)) { 1 } else { 2 }] += 1;
        if let Outcome::Paid(amount, bps, frozen, _) = out {
            let bounty = self.terms[p].bounty;
            // 1. never_pays_above_the_bounty
            assert!(*amount > 0 && *amount <= bounty, "never_pays_above_the_bounty: {amount} > {bounty}");
            self.g.paid_in_epoch[p] += amount;
            assert!(self.g.paid_in_epoch[p] <= bounty, "never_pays_above_the_bounty: one registration paid twice");
            assert_eq!(*amount, bg_iface::payout(bounty, *bps, self.terms[p].full_at_bps));
            // 2. never_pays_when_not_proven
            assert!(ex < 2, "never_pays_when_not_proven: the do-nothing Wasm was paid");
            assert!(honest, "never_pays_when_not_proven: a copier's reveal was paid");
            assert!(healthy, "never_pays_when_not_proven: paid on a pool that was already broken");
            assert_eq!(w.bal(&w.xlm, payee) - before, *amount, "never_pays_when_not_proven: payee got the amount");
            // 3. pool_is_frozen_after_any_paid_claim
            assert!(*frozen && w.frozen(&self.pools[p].pool), "pool_is_frozen_after_any_paid_claim");
        }
    }

    /// Invariants 4 and 5 on the whole world.
    fn check(&self) {
        let w = &self.w;
        // 4. bond_is_conserved: nothing created or lost.
        assert_eq!(xlm_total(w, &[]), self.g.total_xlm, "bond_is_conserved: total XLM changed");
        // 5. escrow_is_conserved: the Registry holds the live escrows plus the open bonds, nothing else.
        let mut held = 0;
        for (i, sp) in self.pools.iter().enumerate() {
            if let Some(r) = w.reg().registration(&sp.pool) {
                held += r.escrow;
                assert_eq!(
                    r.escrow,
                    r.terms.bounty - self.g.paid_in_epoch[i],
                    "escrow_is_conserved: escrow fell without a payout"
                );
            }
            if let Some(a) = w.reg().arm_of(&sp.pool) {
                held += a.bond;
            }
        }
        assert_eq!(w.bal(&w.xlm, &w.registry), held, "escrow_is_conserved: Registry balance != escrows + bonds");
    }

    /// Per pool: (frozen, the Guard's record, an arm open, the open arm's last ledger or 0).
    fn freezes(&self) -> [(bool, FrozenBy, bool, u32); 3] {
        let f = |sp: &Spawned| {
            let arm = self.w.reg().arm_of(&sp.pool);
            (self.w.frozen(&sp.pool), self.w.frozen_by(&sp.guard), arm.is_some(), arm.map_or(0, |a| a.until))
        };
        [f(&self.pools[0]), f(&self.pools[1]), f(&self.pools[2])]
    }

    /// Invariant 7 across one step.
    fn check_freezes(&mut self, o: &Op, before: [(bool, FrozenBy, bool, u32); 3], now: u32) {
        let after = self.freezes();
        let owners = matches!(o, Op::Unfreeze { .. } | Op::Hold { .. });
        for p in 0..3 {
            let ((f0, by0, a0, until0), (f1, by1, a1, _)) = (before[p].clone(), after[p].clone());
            assert_eq!(
                f1,
                by1 != FrozenBy::Nobody,
                "no_one_lifts_a_freeze_they_did_not_make: record {by1:?}, frozen {f1}"
            );
            if by0 != FrozenBy::Grace && by1 == FrozenBy::Grace {
                self.g.stats[9] += 1;
                assert!(by0 == FrozenBy::Arm && a0 && !a1, "a grace hold only ever follows an arm's own freeze");
            }
            if owners || !f0 || f1 {
                continue;
            }
            let grace = self.terms[p].grace_ledgers;
            // An arm's own freeze ends with the arm when there is no grace, and (F19) when `expire` comes after the
            // window and the grace both passed: the arm held the pool as long as its terms let it.
            let late_expire = matches!(o, Op::Expire { pool } if *pool as usize == p) && now > until0 + grace;
            let arm_end = by0 == FrozenBy::Arm && a0 && !a1 && (grace == 0 || late_expire);
            let graced = by0 == FrozenBy::Grace
                && matches!(o, Op::EndGrace { pool } if *pool as usize == p)
                && now > self.w.guard(&self.pools[p].guard).grace_until();
            if graced {
                self.g.stats[10] += 1;
            }
            assert!(
                arm_end || graced,
                "no_one_lifts_a_freeze_they_did_not_make: {o:?} lifted a freeze held by {by0:?} (arm open {a0} -> {a1}, grace {grace})"
            );
        }
        for p in 0..3 {
            let ((f0, by0, a0, _), (f1, _, a1, _)) = (before[p].clone(), after[p].clone());
            if !owners && f0 && f1 && by0 != FrozenBy::Arm && a0 && !a1 {
                self.g.stats[8] += 1;
            }
        }
    }

    fn step(&mut self, o: &Op) {
        let before = self.freezes();
        let now = self.w.env.ledger().sequence();
        self.step_inner(o);
        self.check_freezes(o, before, now);
    }

    fn step_inner(&mut self, o: &Op) {
        let e = self.w.env.clone();
        match *o {
            Op::Commit { pool, who: wi, ex } => {
                let p = pool as usize;
                let payee = who(&self.w, wi);
                let s = self.salt();
                let h = self.w.commitment(&payee, &self.pools[p].pool, wasm(ex), &s);
                self.w.sign(
                    &payee,
                    inv(&self.w.registry, "commit", self.w.v((payee.clone(), self.pools[p].pool.clone(), h.clone()))),
                );
                if matches!(self.w.reg().try_commit(&payee, &self.pools[p].pool, &h), Ok(Ok(_))) {
                    self.g.commits.retain(|(k, _)| *k != (pool, wi));
                    self.g.commits.push(((pool, wi), (ex, s)));
                }
            }
            Op::ClaimSealed { pool, who: wi } | Op::CopierClaim { pool, who: wi } => {
                let copier = matches!(o, Op::CopierClaim { .. });
                let p = pool as usize;
                // The copier replays someone else's (pool, ex, salt) with his own payee.
                let src = if copier { (wi + 1) % 3 } else { wi };
                let Some((_, (ex, s))) = self.g.commits.iter().find(|(k, _)| *k == (pool, src)).cloned() else {
                    return;
                };
                let payee = who(&self.w, wi);
                let pre = self.pre(p, ex, &payee, false);
                self.w.unsigned();
                let r =
                    self.w.reg().try_claim_sealed(&payee, &self.pools[p].pool, &Bytes::from_slice(&e, wasm(ex)), &s);
                if let Ok(Ok(out)) = r {
                    self.on_claim(p, &out, ex, &payee, &pre, !copier);
                    self.g.commits.retain(|(k, _)| *k != (pool, src));
                }
                // A sealed claim committed no later than the open arm settles under it; a paid one ends the arm.
                if self.w.reg().arm_of(&self.pools[p].pool).is_none() {
                    self.g.arms[p] = None;
                }
            }
            Op::CopierArm { pool, who: wi } => {
                let p = pool as usize;
                let pl = self.pools[p].pool.clone();
                let Some((_, (ex, s))) = self.g.commits.iter().find(|(k, _)| *k == (pool, wi)).cloned() else {
                    return;
                };
                let payee = who(&self.w, wi);
                // The reveal is only sent (and its Wasm only public) once it would be taken: the commitment at least
                // a ledger old, the registration live.
                let h = self.w.commitment(&payee, &pl, wasm(ex), &s);
                let now = e.ledger().sequence();
                let Some(c) = self.w.reg().commit_of(&pl, &h) else { return };
                if c.at >= now || self.w.reg().registration(&pl).map(|r| r.paid).unwrap_or(true) {
                    return;
                }
                // The copier is never the reveal's own payee.
                let copier = if payee == self.w.thief { self.w.finder.clone() } else { self.w.thief.clone() };
                let cs = self.salt();
                let ch = self.w.commitment(&copier, &pl, wasm(ex), &cs);
                let bond = self.w.bond_of(&pl);
                let c0 = self.w.bal(&self.w.xlm, &copier);
                self.w.sign(&copier, self.w.arm_inv(&copier, &pl, &ch, bond));
                let armed = matches!(self.w.reg().try_arm(&copier, &pl, &ch), Ok(Ok(_)));
                if armed {
                    self.g.stats[11] += 1;
                }
                let pre = self.pre(p, ex, &payee, false);
                self.w.unsigned();
                match self.w.reg().try_claim_sealed(&payee, &pl, &Bytes::from_slice(&e, wasm(ex)), &s) {
                    Ok(Ok(out)) => {
                        self.on_claim(p, &out, ex, &payee, &pre, true);
                        self.g.commits.retain(|(k, _)| *k != (pool, wi));
                        // 8. first_discloser_is_paid: the copier gets back exactly his bond.
                        if armed && matches!(out, Outcome::Paid(..)) {
                            assert_eq!(
                                self.w.bal(&self.w.xlm, &copier),
                                c0,
                                "first_discloser_is_paid: the copier kept more or less than his bond"
                            );
                        }
                    }
                    r => {
                        let code = err(r);
                        assert!(
                            !(armed && code == 21),
                            "first_discloser_is_paid: a copier's arm refused the reveal it copied (Armed, 21)"
                        );
                    }
                }
                if self.w.reg().arm_of(&pl).is_none() {
                    self.g.arms[p] = None;
                } else if armed {
                    self.g.arms[p] = Some((copier, ex, cs, true));
                }
            }
            Op::Arm { pool, who: wi, ex } => {
                let p = pool as usize;
                let finder = who(&self.w, if wi == 0 { 0 } else { 2 });
                let payee = self.w.whitehat.clone();
                let s = self.salt();
                let h = self.w.commitment(&payee, &self.pools[p].pool, wasm(ex), &s);
                let bond = self.w.bond_of(&self.pools[p].pool);
                let was_frozen = self.w.frozen(&self.pools[p].pool);
                self.w.sign(&finder, self.w.arm_inv(&finder, &self.pools[p].pool, &h, bond));
                match self.w.reg().try_arm(&finder, &self.pools[p].pool, &h) {
                    Ok(Ok(_)) => {
                        // 7. no_one_lifts_a_freeze_they_did_not_make: an arm only ever freezes an open pool.
                        assert!(
                            !was_frozen,
                            "no_one_lifts_a_freeze_they_did_not_make: an arm started on a frozen pool"
                        );
                        self.g.stats[4] += 1;
                        assert!(self.w.frozen(&self.pools[p].pool), "arm freezes at once");
                        assert_eq!(self.w.reg().arm_of(&self.pools[p].pool).unwrap().bond, bond);
                        self.g.arms[p] = Some((payee, ex, s, false));
                    }
                    r => {
                        if was_frozen && err(r) == 29 {
                            self.g.stats[7] += 1;
                        }
                    }
                }
            }
            Op::ClaimArmed { pool } => {
                let p = pool as usize;
                let Some((payee, ex, s, copied)) = self.g.arms[p].clone() else { return };
                let arm = self.w.reg().arm_of(&self.pools[p].pool);
                let pre = self.pre(p, ex, &payee, true);
                let finder_before = arm.as_ref().map(|a| self.w.bal(&self.w.xlm, &a.finder));
                let owner_before = self.w.bal(&self.w.xlm, &self.w.owner);
                self.w.unsigned();
                let r = self.w.reg().try_claim_armed(&payee, &self.pools[p].pool, &Bytes::from_slice(&e, wasm(ex)), &s);
                if let (Ok(Ok(out)), Some(a)) = (r, arm) {
                    self.g.arms[p] = None;
                    self.on_claim(p, &out, ex, &payee, &pre, !copied);
                    // 4. bond_is_conserved: the bond went to the finder or to the protocol, nowhere else.
                    let to_finder = self.w.bal(&self.w.xlm, &a.finder) - finder_before.unwrap();
                    let to_owner = self.w.bal(&self.w.xlm, &self.w.owner) - owner_before;
                    assert!(
                        (to_finder == a.bond && to_owner == 0) || (to_finder == 0 && to_owner == a.bond),
                        "bond_is_conserved: bond {} split {to_finder} / {to_owner}",
                        a.bond
                    );
                    // 6. real_exploit_on_a_healthy_pool_is_paid: and never slashed for it.
                    if ex < 2 && pre.healthy && pre.live && !copied {
                        assert_eq!(to_finder, a.bond, "real_exploit_on_a_healthy_pool_is_paid: the finder was slashed");
                    }
                }
            }
            Op::Expire { pool } => {
                let p = pool as usize;
                self.w.unsigned();
                if matches!(self.w.reg().try_expire(&self.pools[p].pool), Ok(Ok(_))) {
                    self.g.arms[p] = None;
                }
            }
            Op::RequestWithdraw { pool } => {
                let p = pool as usize;
                let pl = self.pools[p].pool.clone();
                self.w.sign(&self.w.owner, inv(&self.w.registry, "request_withdraw", self.w.v((pl.clone(),))));
                let _ = self.w.reg().try_request_withdraw(&pl);
            }
            Op::Withdraw { pool } => {
                let p = pool as usize;
                let pl = self.pools[p].pool.clone();
                let before = self.w.reg().registration(&pl);
                let armed = self.w.reg().arm_of(&pl).is_some();
                let now = e.ledger().sequence();
                self.w.sign(&self.w.owner, inv(&self.w.registry, "withdraw", self.w.v((pl.clone(),))));
                if let Ok(Ok(amount)) = self.w.reg().try_withdraw(&pl) {
                    let r = before.expect("withdrew a registration that did not exist");
                    // 5. escrow_is_conserved: only after a payout or a full notice, never while armed.
                    assert!(!armed, "escrow_is_conserved: withdrawn while armed");
                    assert!(
                        r.paid || r.withdraw_at.map(|at| now >= at).unwrap_or(false),
                        "escrow_is_conserved: withdrawn before the notice"
                    );
                    assert_eq!(amount, r.escrow);
                    self.g.paid_in_epoch[p] = 0;
                    self.g.stats[5] += 1;
                }
            }
            Op::Register { pool } => {
                let p = pool as usize;
                let sp = &self.pools[p];
                let t = self.terms[p].clone();
                let w = &self.w;
                w.sign(
                    &w.owner,
                    inv(
                        &w.registry,
                        "register",
                        w.v((sp.pool.clone(), sp.guard.clone(), sp.verifier.clone(), w.xlm.clone(), t.clone())),
                    )
                    .child(w.transfer_inv(&w.xlm, &w.owner, &w.registry, t.bounty)),
                );
                if matches!(w.reg().try_register(&sp.pool, &sp.guard, &sp.verifier, &w.xlm, &t), Ok(Ok(()))) {
                    self.g.paid_in_epoch[p] = 0;
                }
            }
            Op::Unfreeze { pool } => {
                let g = self.pools[pool as usize].guard.clone();
                let f = soroban_sdk::Symbol::new(&e, "set_freeze_status");
                let a: soroban_sdk::Vec<soroban_sdk::Val> =
                    soroban_sdk::vec![&e, soroban_sdk::IntoVal::into_val(&false, &e)];
                self.w.sign(&self.w.owner, inv(&g, "forward", self.w.v((f.clone(), a.clone()))));
                let _ = self.w.guard(&g).try_forward(&f, &a);
            }
            Op::Hold { pool } => {
                let g = self.pools[pool as usize].guard.clone();
                self.w.sign(&self.w.owner, inv(&g, "hold", soroban_sdk::Vec::<soroban_sdk::Val>::new(&e)));
                let _ = self.w.guard(&g).try_hold();
            }
            Op::Ratchet { pool } => {
                ratchet(&self.w, &self.pools[pool as usize].verifier);
            }
            Op::Thief { pool } => {
                self.g.n = self.g.n.wrapping_add(1);
                let n = 128u8.wrapping_add(self.g.n);
                let _ = self.w.run_for_real(EXPLOIT_COMET, &self.pools[pool as usize].pool, n);
            }
            Op::Swap { pool, pct } => {
                let sp = &self.pools[pool as usize].pool;
                let (a, b) = (self.w.a.clone(), self.w.b.clone());
                let tb = soroban_sdk::token::TokenClient::new(&e, &b);
                let b0 = tb.balance(&self.trader.who);
                let amt = (self.w.comet(sp).get_balance(&a) / 3 * pct as i128 / 100).max(1);
                if self.trader.swap(&self.w, sp, &a, amt, &b) {
                    let back = tb.balance(&self.trader.who) - b0;
                    if back > 0 {
                        assert!(self.trader.swap(&self.w, sp, &b, back, &a), "the way back of a round trip");
                    }
                    self.g.stats[6] += 1;
                }
            }
            Op::Donate { pool, tok, pct } => {
                let sp = self.pools[pool as usize].pool.clone();
                let t = if tok == 0 { self.w.a.clone() } else { self.w.b.clone() };
                let amt = (self.w.comet(&sp).get_balance(&t) * pct as i128 / 100).max(1);
                self.w.donate(&t, &sp, amt);
            }
            Op::Gulp { pool, tok } => {
                let sp = self.pools[pool as usize].pool.clone();
                let t = if tok == 0 { self.w.a.clone() } else { self.w.b.clone() };
                self.w.unsigned();
                let _ = self.w.comet(&sp).try_gulp(&t);
            }
            Op::EndGrace { pool } => {
                self.w.unsigned();
                let _ = self.w.reg().try_end_grace(&self.pools[pool as usize].pool);
            }
            Op::Advance(n) => self.w.advance(n as u32),
        }
        self.g.stats[0] += 1;
        self.check();
    }
}

fn cases() -> u32 {
    std::env::var("BG_SM_CASES").ok().and_then(|v| v.parse().ok()).unwrap_or(24)
}

proptest! {
    #![proptest_config(ProptestConfig { cases: cases(), max_shrink_iters: 64, ..ProptestConfig::default() })]

    #[test]
    fn sm_registry_lifecycle_holds_the_eight_invariants(ops in prop::collection::vec(op(), 4..24)) {
        let mut world = World::new();
        world.check();
        for o in &ops {
            world.step(o);
        }
        let s = world.g.stats;
        std::println!(
            "[sm] steps {} paid {} not-paid {} arms {} withdrawals {} round-trips {} refused {} holds-kept {}",
            s[0],
            s[1],
            s[2],
            s[4],
            s[5],
            s[6],
            s[7],
            s[8]
        );
    }
}

/// One fixed sequence that walks every branch at least once (so a run with few random cases still covers them).
#[test]
fn sm_fixed_walk_through_every_branch() {
    use Op::*;
    let ops = [
        Commit { pool: 0, who: 1, ex: 2 },
        Advance(1),
        ClaimSealed { pool: 0, who: 1 },
        Commit { pool: 0, who: 1, ex: 0 },
        CopierClaim { pool: 0, who: 2 },
        Advance(1),
        CopierClaim { pool: 0, who: 2 },
        // F7: anyone lifts pool 0's value 3.2% with a donation of B booked by gulp, more than the attack takes.
        Donate { pool: 0, tok: 1, pct: 4 },
        Gulp { pool: 0, tok: 1 },
        ClaimSealed { pool: 0, who: 1 },
        Arm { pool: 1, who: 0, ex: 2 },
        Advance(1),
        ClaimArmed { pool: 1 },
        Advance(3),
        Arm { pool: 1, who: 1, ex: 1 },
        Advance(8),
        Expire { pool: 1 },
        Advance(3),
        Arm { pool: 1, who: 0, ex: 0 },
        Thief { pool: 1 },
        // F7 under an arm: a fee-paying round trip (refused: frozen), 15% of A left without gulp (the attack's own
        // gulp would book it inside the frame), and the open ratchet.
        Swap { pool: 1, pct: 100 },
        Donate { pool: 1, tok: 0, pct: 15 },
        Ratchet { pool: 1 },
        Advance(1),
        ClaimArmed { pool: 1 },
        RequestWithdraw { pool: 0 },
        Withdraw { pool: 0 },
        Unfreeze { pool: 0 },
        Register { pool: 0 },
        Ratchet { pool: 0 },
        Thief { pool: 0 },
        Swap { pool: 0, pct: 50 },
        Commit { pool: 0, who: 0, ex: 2 },
        Advance(1),
        ClaimSealed { pool: 0, who: 0 },
        RequestWithdraw { pool: 1 },
        Advance(8),
        Advance(8),
        Withdraw { pool: 1 },
        // F8: pool 1 registered again, still frozen from its payout (a hold): an arm is refused, so is one after the
        // owner's own hold; released, an arm goes through; the owner holds again under it; the arm expires and the
        // hold stays.
        Register { pool: 1 },
        Arm { pool: 1, who: 0, ex: 2 },
        Hold { pool: 1 },
        Advance(3),
        Arm { pool: 1, who: 1, ex: 2 },
        Unfreeze { pool: 1 },
        Arm { pool: 1, who: 1, ex: 2 },
        Hold { pool: 1 },
        Advance(8),
        Expire { pool: 1 },
        Unfreeze { pool: 1 },
        // The grace pool: a slashed arm leaves a grace hold; arms and anyone's early end_grace are refused; a real
        // sealed claim still pays during it; after a full grace anyone ends the next one; an expiry holds again and
        // the owner releases it early.
        Arm { pool: 2, who: 0, ex: 2 },
        Advance(1),
        ClaimArmed { pool: 2 },
        Advance(3),
        Arm { pool: 2, who: 1, ex: 2 },
        EndGrace { pool: 2 },
        Advance(GRACE as u8),
        EndGrace { pool: 2 },
        Arm { pool: 2, who: 0, ex: 2 },
        Advance(8),
        Expire { pool: 2 },
        Commit { pool: 2, who: 1, ex: 0 },
        Advance(1),
        ClaimSealed { pool: 2, who: 1 },
        EndGrace { pool: 2 },
        RequestWithdraw { pool: 2 },
        Withdraw { pool: 2 },
        Register { pool: 2 },
        Unfreeze { pool: 2 },
        Arm { pool: 2, who: 1, ex: 2 },
        Advance(8),
        Expire { pool: 2 },
        Unfreeze { pool: 2 },
        // F17: the whitehat's sealed reveal on the bonded pool is pending; the thief arms with its Wasm first. The
        // reveal still settles and pays the whitehat; the thief's bond comes back. Then on the grace pool, where
        // the copier's arm comes after an earlier one ended.
        Advance(3),
        Commit { pool: 1, who: 1, ex: 0 },
        Advance(1),
        CopierArm { pool: 1, who: 1 },
        Advance(3),
        Commit { pool: 2, who: 0, ex: 1 },
        Advance(1),
        CopierArm { pool: 2, who: 0 },
    ];
    let mut world = World::new();
    world.check();
    for o in &ops {
        world.step(o);
    }
    let s = world.g.stats;
    std::println!(
        "[sm-fixed] steps {} paid {} not-paid {} arms {} withdrawals {} round-trips {} arms refused on a frozen pool {} \
         holds kept past an arm's end {} grace holds {} ended by anyone {} copiers' arms first {}",
        s[0],
        s[1],
        s[2],
        s[4],
        s[5],
        s[6],
        s[7],
        s[8],
        s[9],
        s[10],
        s[11]
    );
    assert!(
        s[1] >= 2
            && s[2] >= 3
            && s[4] >= 4
            && s[5] >= 2
            && s[6] >= 1
            && s[7] >= 1
            && s[8] >= 1
            && s[9] >= 2
            && s[10] >= 1
            && s[11] >= 1,
        "the fixed walk reaches every branch: {s:?}"
    );
}
