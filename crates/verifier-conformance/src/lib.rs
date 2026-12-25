//! The verifier conformance check, as a library. A verifier is the protocol's safety rule (`reading(pool)` returns
//! `ok` and a `value`; the Sandbox pays any fall of `value` inside a claim's frame). Before you register one, run
//! this check on it from a test of your own, against your real pool code in a `soroban_sdk` test `Env`:
//!
//! ```ignore
//! use bg_verifier_conformance::{check, Options, Subject};
//! struct Mine { env: Env, pool: Address, verifier: Address /* and whatever runs your pool */ }
//! impl Subject for Mine {
//!     fn env(&self) -> &Env { &self.env }
//!     fn pool(&self) -> &Address { &self.pool }
//!     fn verifier(&self) -> &Address { &self.verifier }
//!     fn steps(&self) -> usize { 8 }
//!     fn step(&mut self, i: usize) -> bool { /* swap, deposit, withdraw, join, exit... */ true }
//!     fn attack(&mut self) -> bool { /* run the real exploit for real on the pool */ true }
//! }
//! let report = check(&mut mine, &Options::default());
//! assert!(report.all(), "{report:?}");
//! ```
//!
//! A verifier conforms when, on its pool:
//! 1. **fresh**: it reads `ok` with a positive value on a fresh pool;
//! 2. **total**: normal use (every step) runs, and never makes the reading fail or read broken;
//! 3. **monotone**: normal use never lowers `value` by more than 1 bp below the highest earlier reading. The
//!    Sandbox pays any fall of `value` within one frame, so this is what stops normal use from being paid;
//! 4. **bounded**: one reading costs at most `Options::max_instructions` (default 10M, 2.5% of a transaction's
//!    400M; a claim takes two readings and runs the exploit);
//! 5. **read-only**: a reading writes no ledger entry;
//! 6. **catches**: after the subject's attack runs for real, it reads broken and its value has fallen.
//!
//! The crate also runs against the two shipped verifiers in `crates/tests` (`bg-verifier-comet` on a Comet pool,
//! `bg-verifier-vault` on the OZ vault example), and shows a weak verifier failing checks 3 and 6.
use bg_iface::{code::TOLERANCE_BPS, loss_bps, ReadingVerifierClient};
use soroban_sdk::{Address, Env};

/// The pool, the verifier under test, normal use and the attack. `step` and `attack` sign what they need
/// themselves (enforcing auth mode: `mock_auths` with the exact tree, or `mock_all_auths` if you must).
pub trait Subject {
    fn env(&self) -> &Env;
    fn pool(&self) -> &Address;
    fn verifier(&self) -> &Address;
    /// How many normal-use steps there are.
    fn steps(&self) -> usize;
    /// Normal-use step `i` (0..steps). Returns whether it ran: a step that fails counts against "total".
    fn step(&mut self, i: usize) -> bool;
    /// Run the real exploit for real against the pool (outside any claim). Returns whether it ran.
    fn attack(&mut self) -> bool;
}

#[derive(Clone, Debug)]
pub struct Options {
    /// The most instructions one reading may cost.
    pub max_instructions: u64,
}

impl Default for Options {
    fn default() -> Self {
        Options { max_instructions: 10_000_000 }
    }
}

/// Which checks passed, and what was measured.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Report {
    pub fresh: bool,
    pub total: bool,
    pub monotone: bool,
    pub bounded: bool,
    pub read_only: bool,
    pub catches: bool,
    /// Instructions one reading cost (after normal use, before the attack).
    pub instructions: u64,
    /// The value before and after the attack.
    pub before_attack: i128,
    pub after_attack: i128,
}

impl Report {
    /// The six checks in order: fresh, total, monotone, bounded, read-only, catches.
    pub fn checks(&self) -> [bool; 6] {
        [self.fresh, self.total, self.monotone, self.bounded, self.read_only, self.catches]
    }

    pub fn all(&self) -> bool {
        self.checks().iter().all(|c| *c)
    }
}

/// `None` if the reading failed.
fn read<S: Subject>(s: &S) -> Option<(bool, i128)> {
    match ReadingVerifierClient::new(s.env(), s.verifier()).try_reading(s.pool()) {
        Ok(Ok(r)) => Some((r.ok, r.value)),
        _ => None,
    }
}

/// Run checks 1 to 6 on `s`, in order: a fresh reading, every normal-use step with a reading after each, the cost
/// of one reading, then the attack.
pub fn check<S: Subject>(s: &mut S, o: &Options) -> Report {
    let mut r = Report::default();
    let Some((ok0, v0)) = read(s) else { return r };
    r.fresh = ok0 && v0 > 0;
    let (mut total, mut monotone, mut peak) = (true, true, v0);
    for i in 0..s.steps() {
        let ran = s.step(i);
        let (ok, value) = read(s).unwrap_or((false, 0));
        total &= ran && ok;
        monotone &= loss_bps(peak, value) <= TOLERANCE_BPS;
        peak = peak.max(value);
    }
    r.total = total;
    r.monotone = monotone;
    s.env().cost_estimate().budget().reset_unlimited();
    let measured = read(s);
    let res = s.env().cost_estimate().resources();
    r.instructions = res.instructions as u64;
    r.bounded = measured.is_some() && r.instructions <= o.max_instructions;
    r.read_only = measured.is_some() && res.write_entries == 0;
    let before = read(s).map_or(0, |x| x.1);
    let ran = s.attack();
    let after = read(s);
    r.before_attack = before;
    r.after_attack = after.map_or(0, |x| x.1);
    r.catches = ran && matches!(after, Some((false, v)) if v < before);
    r
}
