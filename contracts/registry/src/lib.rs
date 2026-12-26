//! Break Glass Registry. One per protocol, deployed by the KitFactory together with its own Sandbox. It holds the
//! protocol's bounty in escrow and settles claims. It has no admin and no upgrade function.
//!
//! **Claims are sealed.** A finder first fixes the payee with a commitment hash. A copier who resubmits the
//! reveal pays the committed payee; one who swaps in his own payee matches no commitment; his own new commitment
//! is too young in the reveal's ledger. Three ways to claim, each paying the committed payee:
//! - `commit` then `claim_sealed` (inline): the exploit Wasm rides in the claim and is deployed inside the frame.
//! - `commit` then `claim_sealed_at` (by address): for an exploit that needs setup state (already deployed).
//! - `arm` then `claim_armed` (freeze first): `arm` posts a bond and freezes the pool at once, with only the
//!   hash public; the reveal proves the exploit inside the freeze. Default where the role can also unfreeze.
//!
//! **First to disclose is paid** (F17). `arm` needs no earlier commitment, so a copier who reads the Wasm of a
//! pending sealed reveal can arm with it first, with his own payee. A sealed claim therefore settles under an open
//! arm when its commitment is no newer than the arm (`commit.at <= arm.at`): it pays its committed payee and the
//! arm ends `Superseded` (bond back, no strike, no grace; the pool stays frozen under the payout's `Proven` hold).
//! A sealed claim committed after the arm is refused (`Armed`, 21): the arm's hash was public first. What is left
//! is the window plain commit-reveal always has: a reveal that waits in the queue for more than a ledger lets a
//! copier who saw it commit or arm and reveal before it.
//!
//! **Whose freeze it is** (F8). An arm may only ever undo a freeze it created. `arm` is refused (`Frozen`, 29)
//! unless the pool is open: no freeze recorded by its Guard (`FrozenBy`) and the target does not report itself
//! paused. A failed or expired arm (bond slashed) keeps only the arm's own freeze, as a grace hold for
//! `terms.grace_ledgers` (`Guard.grace`, a no-op on anything else; 0 lifts it at once with `Guard.unpause`): the
//! revealed Wasm may be public, so the pool does not reopen at once. The owner may release a grace hold at any
//! time; anyone may end it after its last ledger (`end_grace`). A found-broken claim, a proven loss and a pin
//! change under an arm lock the pool under a hold that only the owner lifts (`Guard.lock`); so does the owner's
//! own freeze (`Guard.hold`, or a `forward` of a call in the freeze list).
//!
//! **Arm budget** (F19). Arming is permissionless, so the freeze it makes is bounded: each arm reserves the most
//! it can hold the pool, `arm_window + grace_ledgers + 1` ledgers (its own ledger through the grace's last ledger;
//! anyone may lift it on the ledger after), of the pool's `ARM_BUDGET_LEDGERS` (4,320, about six hours) per `ARM_BUDGET_PERIOD` (17,280, about
//! a day); an arm that does not fit is refused (`ArmBudget`, 33) until the period ends, with no owner action needed. A bond must be at least `MIN_BOND_BPS` (1%) of the bounty, so the
//! budget always costs a griefer in proportion to the pool's bounty. An expiry's grace counts from the window's
//! end, so from `arm_window + grace_ledgers + 1` ledgers after an arm, anyone can lift its freeze with one call
//! (`expire` on the open arm, `end_grace` on its grace hold). Sealed claims need no budget. `arm_budget(pool)`
//! shows what is left.
//!
//! **Rising bond** (F12). The bond an arm costs is `terms.bond * 2^strikes`: each slashed or expired arm on the
//! pool adds a strike (at most `MAX_STRIKES`), and one strike decays every `STRIKE_DECAY_LEDGERS` after the last
//! one's grace hold's last ledger (even if the owner released it earlier).
//! An arm that ends with the bond returned adds none. `arm_bond(pool)` is the price of the next arm.
//!
//! **Settlement.** The Sandbox always fails with one u32 code; `bg_iface::decode_loss` is the only parser.
//! - Proven, loss >= `min_loss_bps`: pay `bounty * min(loss, full_at) / full_at` and freeze. One payout per
//!   registration. If the freeze call fails the bounty is still paid and `frozen = false` is reported.
//! - Proven but under the floor: `NotPaid(1007)`; nothing paid or used up. Sealed: no freeze (the floor is the
//!   protocol's own line for scraps). Under an arm (F11): the pool stays frozen under a hold (`Proven`) and the
//!   bond goes back, because the exploit is public now; the same for 1006 (the verifier reads broken after).
//! - Found broken (1003, the verifier already reads broken before the exploit runs): freeze, pay nothing. Any
//!   finder can report a broken pool with a do-nothing sealed claim.
//! - Anything else: nothing happens (an armed claim is slashed: bond to the protocol, the arm's own freeze kept
//!   for the grace, a strike added), except a thaw that failed (1008) under an arm: only the protocol can cause
//!   it, so the bond goes back (`RoleLost`).
//! - Every claim lifts the freeze inside its own erased frame first (the Sandbox's `thaw`), so a pool the owner
//!   froze still proves a loss (F10); after a proof the pool stays frozen (`Proven`).
//! - The freeze check (F18): after a proven loss the same exploit runs again in a second erased frame against the
//!   pool frozen (`Sandbox.run_frozen`). `freeze_blocks` in the outcome and the `Claimed` event is true when it
//!   proved no loss there. False (the freeze does not stop this attack, the pool could not be frozen, or the second
//!   run failed in another way) changes nothing about the payout; but both runs share the transaction's limits, so
//!   an exploit is paid only if it fits twice.
//! - "Proven" is decided in the Sandbox against the reading taken in the same frame just before the exploit,
//!   never against the verifier's floor, so value accrued since registration cannot turn a real exploit into a
//!   slash.
//!
//! **Pins.** `register` stores `Address::executable()` of the verifier, the pool and the Guard; every claim and
//! arm compares them again. `executable()` resolves Protocol 28 executable references, so a swap behind a shared
//! reference shows as a changed hash. On a change: the claim is refused (`NotPaid(1009)`), the registration is
//! marked `changed_at`, new arms are refused and the escrow is held for a full notice period from the change.
//! Under an open arm, a pin change returns the bond to the finder and leaves the pool frozen.
//!
//! **TTL.** Every state-changing call extends this contract's instance, the entries it touches and (on register,
//! arm, claim and `bump`) the Sandbox, Launcher, Guard, verifier and pool instances, so nothing archives while
//! the registration is in use.
#![no_std]
use bg_iface::{code, decode_loss, payout, Call, FrozenBy, GuardClient, Outcome, SandboxClient, Terms, MAX_BOUNTY};
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token,
    xdr::{ScErrorType, ToXdr},
    Address, Bytes, BytesN, ContractExecutable, ConversionError, Env, Error, Executable, InvokeError, Symbol, Vec,
};

pub const MIN_NOTICE_LEDGERS: u32 = 2;
/// About 31 days of 5-second ledgers.
pub const MAX_NOTICE_LEDGERS: u32 = 535_680;
/// 1 unit of a 7-decimal token.
pub const MIN_BOUNTY: i128 = 10_000_000;
/// Smallest minimum-loss floor a registration may choose (0.1% of the protected value).
pub const MIN_LOSS_FLOOR_BPS: u32 = 10;
/// A commitment must be revealed within this many ledgers (about one day).
pub const MAX_COMMIT_AGE: u32 = 17_280;
pub const MAX_ARM_WINDOW: u32 = 17_280;
/// Ledgers between the end of one arm and the next on the same pool.
pub const ARM_COOLDOWN: u32 = 2;
/// Most strikes a pool's arm bond counts: the bond is at most `2^MAX_STRIKES` (64) times `terms.bond`.
pub const MAX_STRIKES: u32 = 6;
/// One strike decays this many ledgers after the last slashed or expired arm's grace hold's last ledger (about one
/// hour).
pub const STRIKE_DECAY_LEDGERS: u32 = 720;
/// Longest grace hold a registration may choose (about one day).
pub const MAX_GRACE_LEDGERS: u32 = 17_280;
/// The arm budget (F19): arms may keep one pool frozen for at most this many ledgers (about six hours) in any
/// budget period. Each arm reserves `arm_hold` of it when it starts; an arm that does not fit is
/// refused (`ArmBudget`) until the period ends. A registration with a bond must fit one arm in it.
pub const ARM_BUDGET_LEDGERS: u32 = 4_320;
/// The budget period (about one day), starting at the first arm after the last period ended.
pub const ARM_BUDGET_PERIOD: u32 = 17_280;
/// A registration with a bond must ask at least this share of the bounty (1%), so a freeze always costs a griefer
/// in proportion to what the pool offers (F19).
pub const MIN_BOND_BPS: i128 = 100;
pub const MAX_DOC_URL: u32 = 256;
pub const MAX_PAGE: u32 = 50;
const TTL_THRESHOLD: u32 = 120_960;
const TTL_EXTEND: u32 = 518_400;

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum RegistryError {
    NotRegistered = 1,
    AlreadyRegistered = 2,
    AlreadyPaid = 3,
    BadBounty = 4,
    NotPauser = 5,
    NotGuard = 6,
    GuardTargetMismatch = 7,
    BadFullAt = 8,
    BadNotice = 9,
    NoWithdrawRequest = 10,
    NoticeNotOver = 11,
    NoCommitment = 12,
    CommitTooYoung = 13,
    CommitTooOld = 14,
    NotSac = 15,
    NotWasm = 16,
    NotProtocol = 17,
    BadMinLoss = 18,
    BadBond = 19,
    ArmingDisabled = 20,
    Armed = 21,
    NotArmed = 22,
    ArmCooldown = 23,
    ArmExpired = 24,
    ArmNotExpired = 25,
    PinChanged = 26,
    ChangeNoticeNotOver = 27,
    BadDocUrl = 28,
    /// `arm` on a pool that is already frozen (by the owner, a found-broken claim, a proven loss, anyone); or
    /// `register` with a new Guard on a pool its last registration's Guard still holds (hold through the new one).
    Frozen = 29,
    /// `terms.grace_ledgers` above `MAX_GRACE_LEDGERS`, or with a bond `arm_window + grace_ledgers + 1` above
    /// `ARM_BUDGET_LEDGERS` (one arm must fit in the arm budget).
    BadGrace = 30,
    /// `end_grace` on a pool whose Guard records no grace hold.
    NotInGrace = 31,
    /// `end_grace` before the grace hold's last ledger has passed.
    GraceNotOver = 32,
    /// `arm` when the pool's arm budget for the period cannot fit this arm's `arm_window + grace_ledgers + 1` (F19).
    ArmBudget = 33,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pins {
    pub verifier: BytesN<32>,
    pub pool: BytesN<32>,
    pub guard: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ArmState {
    pub finder: Address,
    pub hash: BytesN<32>,
    pub at: u32,
    pub until: u32,
    pub bond: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CommitState {
    pub by: Address,
    pub at: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Registration {
    pub owner: Address,
    pub guard: Address,
    pub verifier: Address,
    pub token: Address,
    pub terms: Terms,
    pub escrow: i128,
    pub withdraw_at: Option<u32>,
    pub paid: bool,
    pub pins: Pins,
    pub changed_at: Option<u32>,
    pub next_arm_at: u32,
    /// Slashed or expired arms counted in the next arm's bond (see `arm_bond`), as of `strike_at`.
    pub strikes: u32,
    pub strike_at: u32,
    /// The arm budget (F19): the first ledger of the current budget period, and the ledgers its arms reserved.
    pub budget_from: u32,
    pub budget_used: u32,
}

/// What is left of a pool's arm budget (`arm_budget`): ledgers of arm-held freeze still free in the current period,
/// and the ledger from which a new period starts with the whole budget.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Budget {
    pub left: u32,
    pub resets_at: u32,
}

#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ClaimKind {
    Inline,
    ByAddress,
    Armed,
}

/// Why an arm ended and where its bond went.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DisarmReason {
    /// Proven and paid: bond back to the finder, pool stays frozen.
    Proven,
    /// Already broken before the exploit: bond back to the finder, pool stays frozen.
    FoundBroken,
    /// A pinned code hash changed under the arm: bond back to the finder, pool stays frozen.
    PinChanged,
    /// Revealed, proven nothing: bond to the protocol, a strike added, the arm's own freeze kept as a grace hold
    /// for `terms.grace_ledgers` (lifted at once if 0).
    Slashed,
    /// Not revealed within the window: bond to the protocol, a strike added, the arm's own freeze kept as a grace
    /// hold until `terms.grace_ledgers` after the window's end (lifted at once if that has passed, or if 0).
    Expired,
    /// The Guard lost the pool's role while armed (the thaw failed, or it is no longer armed at expiry): the
    /// protocol took its role back, so the bond goes back to the finder. The freeze is the owner's now.
    RoleLost,
    /// A loss was proven but not paid (under the floor, 1007; or the verifier reads broken after, 1006): bond back
    /// to the finder, the pool stays frozen under a hold (the exploit is public now).
    Unpaid,
    /// A sealed claim committed no later than the arm was paid while the arm was open (F17): bond back to the
    /// finder, no strike, the pool stays frozen under the payout's hold (`Proven`).
    Superseded,
}

#[contracttype]
enum Key {
    Protocol,
    Sandbox,
    Launcher,
    GuardWasm,
    PoolCount,
    Guard(Address),
    Reg(Address),
    Listed(Address),
    PoolAt(u32),
    Commit(Address, BytesN<32>),
    Arm(Address),
    /// The Guard of a pool's last registration, kept by `withdraw`: a new Guard records no freeze, so `register`
    /// asks the old one whether the pool is still held.
    LastGuard(Address),
}

#[contractevent]
pub struct GuardDeployed {
    #[topic]
    pub target: Address,
    pub guard: Address,
    pub owner: Address,
}

#[contractevent]
pub struct Registered {
    #[topic]
    pub pool: Address,
    pub guard: Address,
    pub verifier: Address,
    pub token: Address,
    pub terms: Terms,
    pub pins: Pins,
}

#[contractevent]
pub struct Armed {
    #[topic]
    pub pool: Address,
    #[topic]
    pub finder: Address,
    pub hash: BytesN<32>,
    pub until: u32,
    pub bond: i128,
}

/// Published for every settled claim, paid or not. `code` is the code table value (`bg_iface::code`).
/// `freeze_blocks` is the freeze check (F18), run only after a proven loss (`loss_bps > 0`): true if the same
/// exploit, run again against the pool frozen, proved no loss. With `loss_bps > 0` and `freeze_blocks` false the
/// freeze does not stop this attack, the pool could not be frozen in the frame, or that run failed in another way
/// (1003 to 1005). Always false when nothing was proven.
#[contractevent]
pub struct Claimed {
    #[topic]
    pub pool: Address,
    #[topic]
    pub payee: Address,
    pub kind: ClaimKind,
    pub code: u32,
    pub loss_bps: u32,
    pub paid: i128,
    pub frozen: bool,
    pub freeze_blocks: bool,
}

/// An arm ended. `bond_to` is where its bond went: the finder, the protocol, or the Registry itself when that
/// account could not receive it (the bond then joins the pool's escrow).
#[contractevent]
pub struct Disarmed {
    #[topic]
    pub pool: Address,
    pub reason: DisarmReason,
    pub bond_to: Address,
    pub bond: i128,
    pub unfrozen: bool,
}

/// An arm ended with its bond slashed and the arm's freeze is kept as a grace hold until ledger `until`.
#[contractevent]
pub struct GraceHeld {
    #[topic]
    pub pool: Address,
    pub until: u32,
}

#[contractevent]
pub struct PinsChanged {
    #[topic]
    pub pool: Address,
    pub at_ledger: u32,
}

#[contractevent]
pub struct WithdrawRequested {
    #[topic]
    pub pool: Address,
    pub at_ledger: u32,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub pool: Address,
    pub amount: i128,
}

#[contract]
pub struct Registry;

// ---------------------------------------------------------------- storage and TTL

fn bump_instance(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}

fn keep(env: &Env, k: &Key) {
    env.storage().persistent().extend_ttl(k, TTL_THRESHOLD, TTL_EXTEND);
}

fn inst<T: soroban_sdk::TryFromVal<Env, soroban_sdk::Val>>(env: &Env, k: Key) -> T {
    env.storage().instance().get(&k).unwrap()
}

fn find(env: &Env, pool: &Address) -> Option<Registration> {
    env.storage().persistent().get(&Key::Reg(pool.clone()))
}

fn load(env: &Env, pool: &Address) -> Registration {
    let r = find(env, pool).unwrap_or_else(|| panic_with_error!(env, RegistryError::NotRegistered));
    keep(env, &Key::Reg(pool.clone()));
    r
}

fn save(env: &Env, pool: &Address, r: &Registration) {
    let k = Key::Reg(pool.clone());
    env.storage().persistent().set(&k, r);
    keep(env, &k);
}

fn live(env: &Env, pool: &Address) -> Registration {
    let r = load(env, pool);
    if r.paid {
        panic_with_error!(env, RegistryError::AlreadyPaid);
    }
    r
}

/// Extend the instance and code TTL of every contract a claim on `pool` runs.
fn keep_contracts(env: &Env, pool: &Address, r: &Registration) {
    let d = env.deployer();
    for a in
        [inst::<Address>(env, Key::Sandbox), inst::<Address>(env, Key::Launcher), r.guard.clone(), r.verifier.clone()]
    {
        d.extend_ttl(a, TTL_THRESHOLD, TTL_EXTEND);
    }
    d.extend_ttl(pool.clone(), TTL_THRESHOLD, TTL_EXTEND);
}

fn get_arm(env: &Env, pool: &Address) -> Option<ArmState> {
    env.storage().persistent().get(&Key::Arm(pool.clone()))
}

fn not_armed(env: &Env, pool: &Address) {
    if get_arm(env, pool).is_some() {
        panic_with_error!(env, RegistryError::Armed);
    }
}

fn sandbox(env: &Env) -> SandboxClient<'_> {
    SandboxClient::new(env, &inst::<Address>(env, Key::Sandbox))
}

// ---------------------------------------------------------------- pins

fn wasm_hash(env: &Env, a: &Address) -> BytesN<32> {
    match a.executable() {
        Some(Executable::Wasm(h)) => h,
        _ => panic_with_error!(env, RegistryError::NotWasm),
    }
}

/// Current code hashes; `None` if any of them is no longer Wasm (deleted, archived or replaced by something else).
fn current_pins(pool: &Address, r: &Registration) -> Option<Pins> {
    let h = |a: &Address| match a.executable() {
        Some(Executable::Wasm(h)) => Some(h),
        _ => None,
    };
    Some(Pins { verifier: h(&r.verifier)?, pool: h(pool)?, guard: h(&r.guard)? })
}

fn pins_hold(pool: &Address, r: &Registration) -> bool {
    current_pins(pool, r).as_ref() == Some(&r.pins)
}

/// Record a pin change (the first detection starts the change notice) and publish it.
fn mark_changed(env: &Env, pool: &Address, r: &mut Registration) {
    if r.changed_at.is_none() {
        let now = env.ledger().sequence();
        r.changed_at = Some(now);
        PinsChanged { pool: pool.clone(), at_ledger: now }.publish(env);
    }
}

// ---------------------------------------------------------------- settlement

type SandboxResult = Result<Result<(), ConversionError>, Result<Error, InvokeError>>;

/// The contract code of the Sandbox's failure; 0 for Ok or any non-contract error.
fn code_of(r: SandboxResult) -> u32 {
    match r {
        Err(Ok(e)) if e.is_type(ScErrorType::Contract) => e.get_code(),
        Err(Err(InvokeError::Contract(c))) => c,
        _ => 0,
    }
}

fn pay(env: &Env, tok: &Address, to: &Address, amount: i128) {
    if amount > 0 {
        token::TokenClient::new(env, tok).transfer(&env.current_contract_address(), to, &amount);
    }
}

/// Return or slash an arm's bond. If `to` cannot receive it (a trustline removed or a balance deauthorized; for XLM,
/// an account merged since, when the bond is too small to create it again), the bond joins the pool's escrow instead, so the account an arm pays can never
/// make the step that ends the arm fail: not a sealed claim that settles under it (F20), not `expire`. Where the
/// bond went: `to`, or the Registry itself.
fn pay_bond(env: &Env, r: &mut Registration, to: &Address, amount: i128) -> Address {
    let me = env.current_contract_address();
    if amount <= 0 || matches!(token::TokenClient::new(env, &r.token).try_transfer(&me, to, &amount), Ok(Ok(()))) {
        return to.clone();
    }
    r.escrow = r.escrow.saturating_add(amount);
    me
}

/// Freeze and hold (`why`: FoundBroken, Proven or PinChanged). True if the Guard did; false if it no longer holds
/// the role (the owner took it back), and then the freeze is the owner's to keep or lift.
fn try_lock(env: &Env, guard: &Address, why: FrozenBy) -> bool {
    matches!(GuardClient::new(env, guard).try_lock(&why), Ok(Ok(())))
}

/// True if the Guard records a freeze of any kind (a failed read counts as not frozen).
fn held(env: &Env, guard: &Address) -> bool {
    matches!(GuardClient::new(env, guard).try_frozen_by(), Ok(Ok(by)) if by != FrozenBy::Nobody)
}

/// Slashed or expired arms still counted at `now`: one decays every `STRIKE_DECAY_LEDGERS` after the last.
fn strikes_now(env: &Env, r: &Registration) -> u32 {
    let since = env.ledger().sequence().saturating_sub(r.strike_at);
    r.strikes.saturating_sub(since / STRIKE_DECAY_LEDGERS)
}

/// What the next arm on this registration costs: `terms.bond * 2^strikes`.
fn bond_now(env: &Env, r: &Registration) -> i128 {
    r.terms.bond.saturating_mul(1i128 << strikes_now(env, r).min(MAX_STRIKES))
}

/// End an open arm. The bond goes to the finder (`Proven`, `FoundBroken`, `PinChanged`, `RoleLost`, `Unpaid`,
/// `Superseded`) or to the protocol (`Slashed`, `Expired`, which also add a strike); to the pool's escrow if that
/// account cannot receive it (`pay_bond`). For `Slashed` and `Expired` the
/// Guard keeps the arm's own freeze (`FrozenBy::Arm`) as a grace hold for `terms.grace_ledgers` (from the reveal,
/// or from the window's end for an expiry; with 0, a grace already over, and for `RoleLost`, it lifts it); never an
/// owner's hold or a lock (for `RoleLost` it records the freeze as the owner's). `try_` calls.
fn disarm(env: &Env, pool: &Address, r: &mut Registration, reason: DisarmReason) {
    let Some(arm) = get_arm(env, pool) else { return };
    env.storage().persistent().remove(&Key::Arm(pool.clone()));
    let slashed = matches!(reason, DisarmReason::Slashed | DisarmReason::Expired);
    let to = pay_bond(env, r, &if slashed { r.owner.clone() } else { arm.finder.clone() }, arm.bond);
    let now = env.ledger().sequence();
    let g = GuardClient::new(env, &r.guard);
    // The grace hold's last ledger: from the reveal for a slash (its Wasm is public from then), from the end of the
    // window for an expiry (F19: a late `expire` adds no hold of its own, so an arm never holds the pool longer than
    // `arm_hold` ledgers before anyone may lift it; past that, `expire` lifts it at once).
    let until = match reason {
        DisarmReason::Slashed => now.saturating_add(r.terms.grace_ledgers),
        DisarmReason::Expired => arm.until.saturating_add(r.terms.grace_ledgers),
        _ => now,
    };
    // The hold lasts through `until` (`end_grace` is accepted after it), so an expiry on that very ledger still
    // holds it; with a grace of 0 nothing is held.
    let unfrozen = if slashed && r.terms.grace_ledgers > 0 && until >= now {
        if matches!(g.try_grace(&until), Ok(Ok(true))) {
            GraceHeld { pool: pool.clone(), until }.publish(env);
        }
        false
    } else {
        (slashed || reason == DisarmReason::RoleLost) && matches!(g.try_unpause(), Ok(Ok(true)))
    };
    if slashed {
        // Strikes start to decay when the arm's freeze ends (the grace hold's last ledger, or now when it is lifted
        // at once), so a pool held for its grace after each slash still costs a griefer a doubling bond per arm.
        r.strikes = strikes_now(env, r).saturating_add(1).min(MAX_STRIKES);
        r.strike_at = until.max(now);
    }
    r.next_arm_at = now.saturating_add(ARM_COOLDOWN);
    Disarmed { pool: pool.clone(), reason, bond_to: to, bond: arm.bond, unfrozen }.publish(env);
}

#[allow(clippy::too_many_arguments)]
fn claimed(
    env: &Env,
    pool: &Address,
    payee: &Address,
    kind: ClaimKind,
    code: u32,
    loss_bps: u32,
    paid: i128,
    frozen: bool,
    freeze_blocks: bool,
) {
    Claimed { pool: pool.clone(), payee: payee.clone(), kind, code, loss_bps, paid, frozen, freeze_blocks }
        .publish(env);
}

/// The exploit a claim runs: inline Wasm (sealed or armed) or a deployed contract (by address).
enum Exploit<'a> {
    Wasm(&'a Bytes),
    At(&'a Address),
}

/// Run the claim's proof in the Sandbox (one frame that always fails) and return its code; after a proven loss, also
/// the freeze check (F18): the same exploit in a second failing frame with the pool frozen, from the same state.
/// True only if that run proved no loss (1002, 1006): the freeze blocks this exploit.
fn prove(env: &Env, pool: &Address, reg: &Registration, ex: Exploit, armed: bool) -> (u32, bool) {
    let sb = sandbox(env);
    let (v, g) = (&reg.verifier, &reg.guard);
    let raw = code_of(match (&ex, armed) {
        (Exploit::Wasm(w), true) => sb.try_run_armed(pool, v, g, w),
        (Exploit::Wasm(w), false) => sb.try_run_inline(pool, v, g, w),
        (Exploit::At(a), _) => sb.try_run(pool, v, g, a),
    });
    if decode_loss(raw).is_none() {
        return (raw, false);
    }
    let frozen_run = match ex {
        Exploit::Wasm(w) => sb.try_run_frozen(pool, v, g, w),
        Exploit::At(a) => sb.try_run_frozen_at(pool, v, g, a),
    };
    (raw, matches!(code_of(frozen_run), code::NOT_PROVEN | code::PROVEN_NO_LOSS))
}

/// Parse the Sandbox code (with `bg_iface::decode_loss`, the only parser) and act on it. `blocks` is the freeze
/// check's answer (`prove`), reported as it is.
fn settle(
    env: &Env,
    pool: Address,
    mut reg: Registration,
    payee: Address,
    (raw, blocks): (u32, bool),
    kind: ClaimKind,
) -> Outcome {
    let armed = kind == ClaimKind::Armed;
    let proven = decode_loss(raw);
    if let Some(bps) = proven {
        if bps >= reg.terms.min_loss_bps {
            let amount = payout(reg.terms.bounty, bps, reg.terms.full_at_bps);
            // Armed or not, freeze and hold now: under an arm the owner may have lifted the freeze in the meantime,
            // and the result reports what is true (false when the Guard no longer holds the role).
            let frozen = try_lock(env, &reg.guard, FrozenBy::Proven);
            pay(env, &reg.token, &payee, amount);
            reg.escrow -= amount;
            reg.paid = true;
            // An armed claim's own arm ends Proven; a sealed claim that settled under an open arm (it committed no
            // later than the arm) ends that arm Superseded. Both return the bond.
            disarm(env, &pool, &mut reg, if armed { DisarmReason::Proven } else { DisarmReason::Superseded });
            save(env, &pool, &reg);
            claimed(env, &pool, &payee, kind, raw, bps, amount, frozen, blocks);
            return Outcome::Paid(amount, bps, frozen, blocks);
        }
    }
    let out = if proven.is_some() { code::BELOW_FLOOR } else { raw };
    let broken = raw == code::ALREADY_BROKEN;
    // A loss the verifier shows but that does not pay: under the floor (1007), or broken after without a fall
    // (1006). Under an arm the exploit is public now, so the pool stays frozen and the finder is not slashed.
    let unpaid = proven.is_some() || raw == code::PROVEN_NO_LOSS;
    let frozen = if armed {
        let reason = if broken {
            DisarmReason::FoundBroken
        } else if raw == code::THAW_FAILED {
            // Only the protocol can make the thaw fail (it took the Guard's role back): never slash for it.
            DisarmReason::RoleLost
        } else if unpaid {
            DisarmReason::Unpaid
        } else {
            DisarmReason::Slashed
        };
        // FoundBroken and Unpaid keep the freeze: lock it (freezing again if the owner lifted it during the arm)
        // and report what is true, as the proven path does.
        let locked = match reason {
            DisarmReason::FoundBroken => try_lock(env, &reg.guard, FrozenBy::FoundBroken),
            DisarmReason::Unpaid => try_lock(env, &reg.guard, FrozenBy::Proven),
            _ => false,
        };
        disarm(env, &pool, &mut reg, reason);
        save(env, &pool, &reg);
        locked || held(env, &reg.guard)
    } else if broken {
        try_lock(env, &reg.guard, FrozenBy::FoundBroken)
    } else {
        held(env, &reg.guard)
    };
    claimed(env, &pool, &payee, kind, out, proven.unwrap_or(0), 0, frozen, blocks);
    Outcome::NotPaid(out)
}

/// Before a sealed claim: on a pin change, record it and return the refusal.
fn refuse_if_changed(
    env: &Env,
    pool: &Address,
    reg: &mut Registration,
    payee: &Address,
    kind: ClaimKind,
) -> Option<Outcome> {
    if pins_hold(pool, reg) {
        return None;
    }
    mark_changed(env, pool, reg);
    save(env, pool, reg);
    claimed(env, pool, payee, kind, code::PIN_CHANGED, 0, 0, false, false);
    Some(Outcome::NotPaid(code::PIN_CHANGED))
}

// ---------------------------------------------------------------- commitments

fn tagged(env: &Env, tag: &[u8], payee: &Address, pool: &Address, what: Bytes, salt: &BytesN<32>) -> BytesN<32> {
    let mut pre = Bytes::from_slice(env, tag);
    pre.append(&payee.clone().to_xdr(env));
    pre.append(&pool.clone().to_xdr(env));
    pre.append(&what);
    pre.append(&Bytes::from(salt.clone()));
    env.crypto().sha256(&pre).to_bytes()
}

/// Commitment for an inline or armed claim: sha256("bg1/wasm" || payee || pool || sha256(wasm) || salt).
fn commitment(env: &Env, payee: &Address, pool: &Address, wasm: &Bytes, salt: &BytesN<32>) -> BytesN<32> {
    tagged(env, b"bg1/wasm", payee, pool, Bytes::from(env.crypto().sha256(wasm).to_bytes()), salt)
}

/// Commitment for a claim by address: sha256("bg1/addr" || payee || pool || exploit || salt).
fn commitment_at(env: &Env, payee: &Address, pool: &Address, exploit: &Address, salt: &BytesN<32>) -> BytesN<32> {
    tagged(env, b"bg1/addr", payee, pool, exploit.clone().to_xdr(env), salt)
}

/// Consume a commitment: it must exist, be at least one ledger old and at most `MAX_COMMIT_AGE`. Returns the ledger
/// it was recorded at.
fn take_commit(env: &Env, pool: &Address, hash: BytesN<32>) -> u32 {
    let t = env.storage().temporary();
    let k = Key::Commit(pool.clone(), hash.clone());
    let c: CommitState = t.get(&k).unwrap_or_else(|| panic_with_error!(env, RegistryError::NoCommitment));
    let now = env.ledger().sequence();
    if c.at >= now {
        panic_with_error!(env, RegistryError::CommitTooYoung);
    }
    if now - c.at > MAX_COMMIT_AGE {
        panic_with_error!(env, RegistryError::CommitTooOld);
    }
    t.remove(&k);
    c.at
}

/// F17: a sealed claim may settle under an open arm only if its commitment is no newer than the arm (`at <= arm.at`):
/// it was fixed before anything of the arm's exploit was public, and a copier who arms with the Wasm of a pending
/// sealed reveal arms after that reveal's commitment. A commitment made after the arm is refused (`Armed`), so an
/// arm keeps its priority over everything committed later.
fn sealed_may_settle(env: &Env, pool: &Address, committed_at: u32) {
    if get_arm(env, pool).is_some_and(|a| committed_at > a.at) {
        panic_with_error!(env, RegistryError::Armed);
    }
}

fn check_terms(env: &Env, t: &Terms) {
    if t.bounty < MIN_BOUNTY || t.bounty > MAX_BOUNTY {
        panic_with_error!(env, RegistryError::BadBounty);
    }
    if t.full_at_bps == 0 || t.full_at_bps > code::MAX_BPS {
        panic_with_error!(env, RegistryError::BadFullAt);
    }
    if t.min_loss_bps < MIN_LOSS_FLOOR_BPS || t.min_loss_bps > t.full_at_bps {
        panic_with_error!(env, RegistryError::BadMinLoss);
    }
    if t.notice_ledgers < MIN_NOTICE_LEDGERS || t.notice_ledgers > MAX_NOTICE_LEDGERS {
        panic_with_error!(env, RegistryError::BadNotice);
    }
    if t.bond < 0
        || t.bond > MAX_BOUNTY
        || (t.bond > 0
            && (t.arm_window == 0 || t.arm_window > MAX_ARM_WINDOW || t.bond * 10_000 < t.bounty * MIN_BOND_BPS))
    {
        panic_with_error!(env, RegistryError::BadBond);
    }
    if t.doc_url.len() > MAX_DOC_URL {
        panic_with_error!(env, RegistryError::BadDocUrl);
    }
    if t.grace_ledgers > MAX_GRACE_LEDGERS || (t.bond > 0 && arm_hold(t) > ARM_BUDGET_LEDGERS) {
        panic_with_error!(env, RegistryError::BadGrace);
    }
}

/// The most ledgers one arm can keep the pool frozen before anyone may lift it: from its own ledger through the last
/// ledger of its grace (`expire` or `end_grace` is accepted on the ledger after). What an arm reserves of the budget.
fn arm_hold(t: &Terms) -> u32 {
    t.arm_window + t.grace_ledgers + 1
}

/// The arm budget as of `now`: (first ledger of the period, ledgers used). A period starts at the first arm after
/// the last period ended (or after `register`).
fn budget_now(env: &Env, r: &Registration) -> (u32, u32) {
    let now = env.ledger().sequence();
    if r.budget_used == 0 || now >= r.budget_from.saturating_add(ARM_BUDGET_PERIOD) {
        (now, 0)
    } else {
        (r.budget_from, r.budget_used)
    }
}

/// Deploy a Guard of this Registry. The salt is derived from `owner`, `salt` and the role check, so the two kinds
/// never collide.
#[allow(clippy::too_many_arguments)]
fn deploy_guard(
    env: &Env,
    owner: Address,
    target: Address,
    freeze: Vec<Call>,
    unfreeze: Vec<Call>,
    role: Symbol,
    salt: BytesN<32>,
    has_role: bool,
) -> Address {
    owner.require_auth();
    bump_instance(env);
    let wasm: BytesN<32> = inst(env, Key::GuardWasm);
    let sb: Address = inst(env, Key::Sandbox);
    let mut pre = owner.clone().to_xdr(env);
    pre.append(&Bytes::from(salt));
    if has_role {
        pre.push_back(1);
    }
    let s = env.crypto().sha256(&pre).to_bytes();
    let guard = env.deployer().with_current_contract(s).deploy_contract(
        ContractExecutable::Wasm(wasm),
        (owner.clone(), target.clone(), env.current_contract_address(), sb, freeze, unfreeze, role, has_role),
    );
    let k = Key::Guard(guard.clone());
    env.storage().persistent().set(&k, &true);
    keep(env, &k);
    GuardDeployed { target, guard: guard.clone(), owner }.publish(env);
    guard
}

#[contractimpl]
impl Registry {
    pub fn __constructor(env: Env, protocol: Address, sandbox: Address, guard_wasm: BytesN<32>) {
        let launcher = SandboxClient::new(&env, &sandbox).launcher();
        let s = env.storage().instance();
        s.set(&Key::Protocol, &protocol);
        s.set(&Key::Sandbox, &sandbox);
        s.set(&Key::Launcher, &launcher);
        s.set(&Key::GuardWasm, &guard_wasm);
        s.set(&Key::PoolCount, &0u32);
        bump_instance(&env);
    }

    // ------------------------------------------------------------ protocol side

    /// Deploy a Guard on `target` whose pauser is this Registry and whose thaw belongs to this Registry's Sandbox.
    /// Needs `owner`'s authorization; the deploy salt is derived from `owner` and `salt`.
    pub fn new_guard(
        env: Env,
        owner: Address,
        target: Address,
        freeze: Vec<Call>,
        unfreeze: Vec<Call>,
        role: Symbol,
        salt: BytesN<32>,
    ) -> Address {
        deploy_guard(&env, owner, target, freeze, unfreeze, role, salt, false)
    }

    /// `new_guard` for a target whose emergency role is an OpenZeppelin `AccessControl` role: the Guard reads it
    /// with the target's `has_role(account, role) -> Option<u32>` (OZ's exact signature), and is armed while the
    /// target answers `Some` for the Guard and `None` for this Registry's Sandbox (which holds no role anywhere: a
    /// query that ignores its account never reads armed). `role` is the role's name, e.g. `pauser`. The protocol's
    /// admin grants the role to the Guard with OZ's `grant_role`, and can revoke it at any time.
    pub fn new_role_guard(
        env: Env,
        owner: Address,
        target: Address,
        freeze: Vec<Call>,
        unfreeze: Vec<Call>,
        role: Symbol,
        salt: BytesN<32>,
    ) -> Address {
        deploy_guard(&env, owner, target, freeze, unfreeze, role, salt, true)
    }

    /// Register `pool` and escrow `terms.bounty` of `token` (a Stellar Asset Contract) from the protocol.
    /// `guard` must be a Guard of this Registry on `pool`, owned by the protocol, and must hold the role now.
    pub fn register(env: Env, pool: Address, guard: Address, verifier: Address, token: Address, terms: Terms) {
        bump_instance(&env);
        check_terms(&env, &terms);
        if token.executable() != Some(Executable::StellarAsset) {
            panic_with_error!(&env, RegistryError::NotSac);
        }
        let k = Key::Reg(pool.clone());
        if env.storage().persistent().has(&k) {
            panic_with_error!(&env, RegistryError::AlreadyRegistered);
        }
        let guard_wasm: BytesN<32> = inst(&env, Key::GuardWasm);
        if !env.storage().persistent().has(&Key::Guard(guard.clone())) || wasm_hash(&env, &guard) != guard_wasm {
            panic_with_error!(&env, RegistryError::NotGuard);
        }
        let g = GuardClient::new(&env, &guard);
        if g.target() != pool {
            panic_with_error!(&env, RegistryError::GuardTargetMismatch);
        }
        let owner = g.owner();
        if owner != inst::<Address>(&env, Key::Protocol) {
            panic_with_error!(&env, RegistryError::NotProtocol);
        }
        owner.require_auth();
        if g.pauser() != Some(env.current_contract_address()) {
            panic_with_error!(&env, RegistryError::NotPauser);
        }
        if terms.bond > 0 && !g.can_unfreeze() {
            panic_with_error!(&env, RegistryError::ArmingDisabled);
        }
        // A pool held under its last registration's Guard (a payout, found broken, the owner) stays held under a
        // new one: a new Guard records `Nobody`, and a target like Comet has no getter for its freeze, so an arm
        // could otherwise lift that freeze. The owner holds through the new Guard first (or releases through the
        // old one while it still has the role), registers, and releases when the pool is safe again.
        if let Some(old) = env.storage().persistent().get::<_, Address>(&Key::LastGuard(pool.clone())) {
            if old != guard
                && GuardClient::new(&env, &old).frozen_by() != FrozenBy::Nobody
                && g.frozen_by() == FrozenBy::Nobody
            {
                panic_with_error!(&env, RegistryError::Frozen);
            }
        }
        let pins =
            Pins { verifier: wasm_hash(&env, &verifier), pool: wasm_hash(&env, &pool), guard: wasm_hash(&env, &guard) };
        token::TokenClient::new(&env, &token).transfer(&owner, env.current_contract_address(), &terms.bounty);
        let reg = Registration {
            owner,
            guard: guard.clone(),
            verifier: verifier.clone(),
            token: token.clone(),
            terms: terms.clone(),
            escrow: terms.bounty,
            withdraw_at: None,
            paid: false,
            pins: pins.clone(),
            changed_at: None,
            next_arm_at: 0,
            strikes: 0,
            strike_at: 0,
            budget_from: 0,
            budget_used: 0,
        };
        save(&env, &pool, &reg);
        keep(&env, &Key::Guard(guard.clone()));
        keep_contracts(&env, &pool, &reg);
        let listed = Key::Listed(pool.clone());
        if !env.storage().persistent().has(&listed) {
            let n: u32 = inst(&env, Key::PoolCount);
            env.storage().persistent().set(&Key::PoolAt(n), &pool);
            keep(&env, &Key::PoolAt(n));
            env.storage().persistent().set(&listed, &true);
            env.storage().instance().set(&Key::PoolCount, &(n + 1));
        }
        keep(&env, &listed);
        Registered { pool, guard, verifier, token, terms, pins }.publish(&env);
    }

    /// Start the notice period; returns the first ledger at which `withdraw` succeeds. Claims keep paying until
    /// `withdraw` runs.
    pub fn request_withdraw(env: Env, pool: Address) -> u32 {
        bump_instance(&env);
        let mut reg = load(&env, &pool);
        reg.owner.require_auth();
        // notice_ledgers <= MAX_NOTICE_LEDGERS, but keep the sum checked anyway.
        let at = env.ledger().sequence().saturating_add(reg.terms.notice_ledgers);
        reg.withdraw_at = Some(at);
        save(&env, &pool, &reg);
        WithdrawRequested { pool, at_ledger: at }.publish(&env);
        at
    }

    /// Return the escrow to the protocol and end the registration. Not while armed. Without a paid claim, only
    /// after the notice period. After a pin change, not before a full notice period from the ledger the change was
    /// recorded (by a claim or `bump`), even after a paid claim; a change not recorded yet refuses with 27.
    pub fn withdraw(env: Env, pool: Address) -> i128 {
        bump_instance(&env);
        let reg = load(&env, &pool);
        reg.owner.require_auth();
        not_armed(&env, &pool);
        let now = env.ledger().sequence();
        if reg.changed_at.is_none() && !pins_hold(&pool, &reg) {
            // A change nobody has recorded yet: refuse until `bump` (open to anyone) records it, then a full
            // notice from that ledger.
            panic_with_error!(&env, RegistryError::ChangeNoticeNotOver);
        }
        if let Some(c) = reg.changed_at {
            if now < c.saturating_add(reg.terms.notice_ledgers) {
                panic_with_error!(&env, RegistryError::ChangeNoticeNotOver);
            }
        }
        if !reg.paid {
            match reg.withdraw_at {
                None => panic_with_error!(&env, RegistryError::NoWithdrawRequest),
                Some(at) if now < at => panic_with_error!(&env, RegistryError::NoticeNotOver),
                _ => {}
            }
        }
        pay(&env, &reg.token, &reg.owner, reg.escrow);
        env.storage().persistent().remove(&Key::Reg(pool.clone()));
        let last = Key::LastGuard(pool.clone());
        env.storage().persistent().set(&last, &reg.guard);
        keep(&env, &last);
        Withdrawn { pool, amount: reg.escrow }.publish(&env);
        reg.escrow
    }

    // ------------------------------------------------------------ finder side

    /// Record a commitment `hash` for a sealed claim on `pool`; returns the ledger it was first recorded at.
    /// Needs `by`'s authorization; `by` pays the fee and the rent of the temporary entry, which expires on its own
    /// after `MAX_COMMIT_AGE` ledgers. No call removes a commitment except the claim that uses it, so a copier who
    /// front-runs the same hash cannot delete it later. Reveal at least one ledger later and within
    /// `MAX_COMMIT_AGE` ledgers.
    pub fn commit(env: Env, by: Address, pool: Address, hash: BytesN<32>) -> u32 {
        by.require_auth();
        bump_instance(&env);
        live(&env, &pool);
        let t = env.storage().temporary();
        let ck = Key::Commit(pool.clone(), hash.clone());
        let at = match t.get::<_, CommitState>(&ck) {
            Some(c) => c.at,
            None => {
                let now = env.ledger().sequence();
                t.set(&ck, &CommitState { by: by.clone(), at: now });
                now
            }
        };
        t.extend_ttl(&ck, MAX_COMMIT_AGE, MAX_COMMIT_AGE);
        at
    }

    /// Sealed inline claim. Anyone may submit it; the bounty goes to the committed `payee`. Freezes after the proof
    /// (or on "found broken"). Under an open arm only with a commitment no newer than the arm (else `Armed`): a
    /// paid claim then ends the arm as `Superseded`, its bond back to its finder (F17).
    pub fn claim_sealed(env: Env, payee: Address, pool: Address, wasm: Bytes, salt: BytesN<32>) -> Outcome {
        bump_instance(&env);
        let mut reg = live(&env, &pool);
        let at = take_commit(&env, &pool, commitment(&env, &payee, &pool, &wasm, &salt));
        sealed_may_settle(&env, &pool, at);
        if let Some(o) = refuse_if_changed(&env, &pool, &mut reg, &payee, ClaimKind::Inline) {
            return o;
        }
        keep_contracts(&env, &pool, &reg);
        let r = prove(&env, &pool, &reg, Exploit::Wasm(&wasm), false);
        settle(&env, pool, reg, payee, r, ClaimKind::Inline)
    }

    /// Sealed claim with an exploit contract that is already deployed (for exploits that need setup state). Under an
    /// open arm as `claim_sealed`.
    pub fn claim_sealed_at(env: Env, payee: Address, pool: Address, exploit: Address, salt: BytesN<32>) -> Outcome {
        bump_instance(&env);
        let mut reg = live(&env, &pool);
        let at = take_commit(&env, &pool, commitment_at(&env, &payee, &pool, &exploit, &salt));
        sealed_may_settle(&env, &pool, at);
        if let Some(o) = refuse_if_changed(&env, &pool, &mut reg, &payee, ClaimKind::ByAddress) {
            return o;
        }
        keep_contracts(&env, &pool, &reg);
        let r = prove(&env, &pool, &reg, Exploit::At(&exploit), false);
        settle(&env, pool, reg, payee, r, ClaimKind::ByAddress)
    }

    /// Freeze first: post the bond (`arm_bond(pool)`) and freeze `pool` now. `hash` is the inline commitment
    /// (`commitment(payee, pool, wasm, salt)`); the exploit itself is not public yet. Reveal with `claim_armed`
    /// within `arm_window` ledgers. Returns the last ledger of the window. Refused (`Frozen`) on a pool that is
    /// already frozen: an arm only ever freezes, and so can only ever lift, an open pool.
    pub fn arm(env: Env, finder: Address, pool: Address, hash: BytesN<32>) -> u32 {
        finder.require_auth();
        bump_instance(&env);
        let mut reg = live(&env, &pool);
        not_armed(&env, &pool);
        if reg.terms.bond == 0 {
            panic_with_error!(&env, RegistryError::ArmingDisabled);
        }
        let now = env.ledger().sequence();
        if now < reg.next_arm_at {
            panic_with_error!(&env, RegistryError::ArmCooldown);
        }
        if !pins_hold(&pool, &reg) {
            panic_with_error!(&env, RegistryError::PinChanged);
        }
        let guard = GuardClient::new(&env, &reg.guard);
        if !guard.unfrozen() {
            panic_with_error!(&env, RegistryError::Frozen);
        }
        // F19: reserve the most this arm can keep the pool frozen before anyone may lift it (its window, then the
        // grace), within the pool's arm budget for the period.
        let need = arm_hold(&reg.terms);
        let (from, used) = budget_now(&env, &reg);
        if used + need > ARM_BUDGET_LEDGERS {
            panic_with_error!(&env, RegistryError::ArmBudget);
        }
        reg.budget_from = from;
        reg.budget_used = used + need;
        save(&env, &pool, &reg);
        keep_contracts(&env, &pool, &reg);
        let bond = bond_now(&env, &reg);
        token::TokenClient::new(&env, &reg.token).transfer(&finder, env.current_contract_address(), &bond);
        guard.pause(); // plain call: if the freeze fails, nothing happens at all
        let until = now.saturating_add(reg.terms.arm_window);
        let ak = Key::Arm(pool.clone());
        env.storage()
            .persistent()
            .set(&ak, &ArmState { finder: finder.clone(), hash: hash.clone(), at: now, until, bond });
        keep(&env, &ak);
        Armed { pool, finder, hash, until, bond }.publish(&env);
        until
    }

    /// Reveal an armed claim. Anyone may submit it; the bounty goes to the committed `payee`, the bond back to the
    /// finder. A reveal that proves nothing (1002, 1004, 1005) slashes the bond and keeps the arm's own freeze as a
    /// grace hold for `terms.grace_ledgers`, lifted at once if 0 (never a hold the owner made meanwhile). These
    /// return the bond and keep the pool frozen under a hold (freezing again if the owner lifted it): "already
    /// broken" (1003), a pin change (1009), and a loss proven but not paid (1007, 1006). A thaw that failed (1008, the protocol took the Guard's role back) returns the bond as `RoleLost` and
    /// leaves the freeze to the protocol, which holds the role again. The published `frozen` is the result of that
    /// freeze call or the Guard's record, never assumed.
    pub fn claim_armed(env: Env, payee: Address, pool: Address, wasm: Bytes, salt: BytesN<32>) -> Outcome {
        bump_instance(&env);
        let mut reg = live(&env, &pool);
        let arm = get_arm(&env, &pool).unwrap_or_else(|| panic_with_error!(&env, RegistryError::NotArmed));
        if commitment(&env, &payee, &pool, &wasm, &salt) != arm.hash {
            panic_with_error!(&env, RegistryError::NoCommitment);
        }
        let now = env.ledger().sequence();
        if now <= arm.at {
            panic_with_error!(&env, RegistryError::CommitTooYoung);
        }
        if now > arm.until {
            panic_with_error!(&env, RegistryError::ArmExpired);
        }
        if !pins_hold(&pool, &reg) {
            mark_changed(&env, &pool, &mut reg);
            // The freeze stays for the team to decide: lock it (freezing again in case the owner lifted it during
            // the arm), and publish what is true (false when the Guard no longer holds the role).
            let frozen = try_lock(&env, &reg.guard, FrozenBy::PinChanged);
            disarm(&env, &pool, &mut reg, DisarmReason::PinChanged);
            save(&env, &pool, &reg);
            claimed(&env, &pool, &payee, ClaimKind::Armed, code::PIN_CHANGED, 0, 0, frozen, false);
            return Outcome::NotPaid(code::PIN_CHANGED);
        }
        keep_contracts(&env, &pool, &reg);
        let r = prove(&env, &pool, &reg, Exploit::Wasm(&wasm), true);
        settle(&env, pool, reg, payee, r, ClaimKind::Armed)
    }

    /// No reveal in time: anyone may end the arm after its window. The bond goes to the protocol, a strike is
    /// added and the arm's own freeze is kept as a grace hold until `terms.grace_ledgers` after the window's last
    /// ledger, lifted at once if 0 or if that ledger is reached already (`Expired`, F19; a hold the owner made
    /// meanwhile stays). If the Guard no
    /// longer holds the pool's role (the protocol took it back during the arm), the bond goes back to the finder
    /// instead and the freeze is the protocol's (`RoleLost`). If a pinned code hash changed, the bond goes back and
    /// the pool stays frozen under a hold (`PinChanged`), as on a reveal. Returns the bond.
    pub fn expire(env: Env, pool: Address) -> i128 {
        bump_instance(&env);
        let mut reg = load(&env, &pool);
        let arm = get_arm(&env, &pool).unwrap_or_else(|| panic_with_error!(&env, RegistryError::NotArmed));
        if env.ledger().sequence() <= arm.until {
            panic_with_error!(&env, RegistryError::ArmNotExpired);
        }
        let reason = if !pins_hold(&pool, &reg) {
            mark_changed(&env, &pool, &mut reg);
            let _ = try_lock(&env, &reg.guard, FrozenBy::PinChanged);
            DisarmReason::PinChanged
        } else if GuardClient::new(&env, &reg.guard).armed() {
            DisarmReason::Expired
        } else {
            DisarmReason::RoleLost
        };
        disarm(&env, &pool, &mut reg, reason);
        save(&env, &pool, &reg);
        arm.bond
    }

    /// Open to anyone: lift the grace hold an arm left on `pool` once its last ledger has passed (`NotInGrace`,
    /// `GraceNotOver` otherwise). The owner may release it earlier with its Guard's `release`. True if the Guard
    /// lifted it (false: the owner took the role back meanwhile, so the freeze is the owner's now).
    pub fn end_grace(env: Env, pool: Address) -> bool {
        bump_instance(&env);
        let reg = load(&env, &pool);
        let g = GuardClient::new(&env, &reg.guard);
        if g.frozen_by() != FrozenBy::Grace {
            panic_with_error!(&env, RegistryError::NotInGrace);
        }
        if env.ledger().sequence() <= g.grace_until() {
            panic_with_error!(&env, RegistryError::GraceNotOver);
        }
        g.end_grace()
    }

    /// Keep-alive, open to anyone: extend the TTL of this Registry, the registration of `pool` and every contract
    /// a claim on it runs. It also records a pin change no claim has seen yet (event `pins_changed`), which starts
    /// the full notice `withdraw` then waits for.
    pub fn bump(env: Env, pool: Address) {
        bump_instance(&env);
        let mut reg = load(&env, &pool);
        keep(&env, &Key::Guard(reg.guard.clone()));
        if get_arm(&env, &pool).is_some() {
            keep(&env, &Key::Arm(pool.clone()));
        }
        // Extend first: the pin check below must see live code, never an archived entry.
        keep_contracts(&env, &pool, &reg);
        if reg.changed_at.is_none() && !pins_hold(&pool, &reg) {
            mark_changed(&env, &pool, &mut reg);
            save(&env, &pool, &reg);
        }
    }

    // ------------------------------------------------------------ views

    pub fn commitment(env: Env, payee: Address, pool: Address, wasm: Bytes, salt: BytesN<32>) -> BytesN<32> {
        commitment(&env, &payee, &pool, &wasm, &salt)
    }

    pub fn commitment_at(env: Env, payee: Address, pool: Address, exploit: Address, salt: BytesN<32>) -> BytesN<32> {
        commitment_at(&env, &payee, &pool, &exploit, &salt)
    }

    /// The registration of `pool`, if any (also after a payout, until `withdraw`).
    pub fn registration(env: Env, pool: Address) -> Option<Registration> {
        find(&env, &pool)
    }

    /// The open arm on `pool`, if any.
    pub fn arm_of(env: Env, pool: Address) -> Option<ArmState> {
        get_arm(&env, &pool)
    }

    /// The bond the next arm on `pool` costs now: `terms.bond * 2^strikes` (see `MAX_STRIKES`,
    /// `STRIKE_DECAY_LEDGERS`).
    pub fn arm_bond(env: Env, pool: Address) -> i128 {
        bond_now(&env, &load(&env, &pool))
    }

    /// What is left of `pool`'s arm budget now (F19): ledgers of arm-held freeze free in the current period, and
    /// the ledger a new period (the whole `ARM_BUDGET_LEDGERS`) starts. An arm needs `arm_window + grace_ledgers + 1`.
    pub fn arm_budget(env: Env, pool: Address) -> Budget {
        let (from, used) = budget_now(&env, &load(&env, &pool));
        Budget { left: ARM_BUDGET_LEDGERS - used, resets_at: from.saturating_add(ARM_BUDGET_PERIOD) }
    }

    pub fn commit_of(env: Env, pool: Address, hash: BytesN<32>) -> Option<CommitState> {
        env.storage().temporary().get(&Key::Commit(pool, hash))
    }

    /// True while every pinned code hash still matches.
    pub fn pins_ok(env: Env, pool: Address) -> bool {
        pins_hold(&pool, &load(&env, &pool))
    }

    /// Every pool ever registered here, in order (`registration` is `None` once withdrawn). At most 50 per page.
    pub fn pools(env: Env, start: u32, limit: u32) -> Vec<Address> {
        let n: u32 = inst(&env, Key::PoolCount);
        let end = n.min(start.saturating_add(limit.min(MAX_PAGE)));
        let mut out = Vec::new(&env);
        for i in start..end {
            if let Some(p) = env.storage().persistent().get(&Key::PoolAt(i)) {
                out.push_back(p);
            }
        }
        out
    }

    pub fn pool_count(env: Env) -> u32 {
        inst(&env, Key::PoolCount)
    }

    /// Where an inline exploit with this Wasm hash runs during a claim here; fund it with the exploit's capital.
    /// The capital is locked there for good (no claim spends it and nothing can withdraw it); later claims with the
    /// same Wasm on this kit reuse it.
    pub fn exploit_address(env: Env, wasm_hash: BytesN<32>) -> Address {
        sandbox(&env).exploit_address(&wasm_hash)
    }

    pub fn protocol(env: Env) -> Address {
        inst(&env, Key::Protocol)
    }

    pub fn sandbox(env: Env) -> Address {
        inst(&env, Key::Sandbox)
    }

    pub fn launcher(env: Env) -> Address {
        inst(&env, Key::Launcher)
    }

    pub fn guard_wasm(env: Env) -> BytesN<32> {
        inst(&env, Key::GuardWasm)
    }

    pub fn is_guard(env: Env, addr: Address) -> bool {
        env.storage().persistent().has(&Key::Guard(addr))
    }
}
