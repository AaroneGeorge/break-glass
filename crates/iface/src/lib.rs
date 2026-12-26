//! Shared types for Break Glass: the Sandbox code table (parsed in one place, [`decode_loss`]), the terms a
//! protocol offers, the claim outcome, and the client traits each contract uses to call the others. No contract
//! lives here.
//!
//! Call graph of one claim:
//!
//! ```text
//! finder ──► Registry ──try_──► Sandbox ──try_──► Verifier.reading   (before)
//!                │                 ├──try_──► Guard.thaw              (lift the freeze in the frame)
//!                │                 ├──try_──► Launcher.launch ──► exploit Wasm
//!                │                 ├──try_──► exploit.exploit(pool)
//!                │                 ├──try_──► Verifier.reading        (after)
//!                │                 └── always fails with one u32 code: everything above is rolled back
//!                ├──try_──► Sandbox.run_frozen (only after a proven loss: the same exploit with the pool frozen,
//!                │                              in a second frame that also always fails)
//!                ├──► Guard.pause / lock / unpause (freeze), token.transfer (payout)
//!                └──► events
//! ```
#![no_std]
// `#[contractclient]` generates one method per trait function plus the `Env`; Comet's `init` and
// `swap_exact_amount_in` exceed clippy's default argument count, and the generated code cannot carry an allow.
#![allow(clippy::too_many_arguments)]
use soroban_sdk::{contractclient, contracttype, Address, Bytes, BytesN, Env, String, Symbol, Val, Vec};

/// The Sandbox fails with exactly one of these codes, so every effect of the exploit is undone. Codes 1002 to
/// 1008 are fixed outcomes; a proven exploit fails with `LOSS_BASE + bps`, where bps (1..=10000) is the loss in
/// the verifier's own unit. Everything else is unknown and pays nothing. The Registry adds 1007 and 1009 itself.
/// 1010 is a code of the freeze check only (`run_frozen`, `run_frozen_at`), never a claim's outcome.
///
/// **Proven** means the verifier's `value` fell by more than `TOLERANCE_BPS` from `v0`, the reading the Sandbox
/// takes in the same frame just before the exploit runs. The verifier's own `ok` (its floor) is used only for that
/// first reading: `ok == false` there is "already broken" (1003). A floor that lags the pool's real value can
/// therefore never hide a loss.
///
/// | code              | meaning                                                         | pays |
/// |-------------------|-----------------------------------------------------------------|------|
/// | 1002              | not proven: the value did not fall more than 1 bp below `v0`    | no   |
/// | 1003              | already broken before the exploit ran (freezes, pays nothing)   | no   |
/// | 1004              | the verifier failed (error, bad return)                         | no   |
/// | 1005              | inline Wasm could not be uploaded or deployed                   | no   |
/// | 1006              | the verifier reads broken after, but the value did not fall     | no   |
/// | 1007              | Registry only: proven, but under the registration's floor       | no   |
/// | 1008              | armed claim: the Guard could not lift the freeze in the frame   | no   |
/// | 1009              | Registry only: a pinned code hash changed since `register`      | no   |
/// | 1010              | freeze check only: the Guard could not freeze the pool in frame | -    |
/// | 100_001..=110_000 | proven, loss = code - 100_000 basis points                      | yes  |
/// | anything else     | unknown (includes 0: Ok, a host error or a non-contract error)  | no   |
pub mod code {
    pub const NOT_PROVEN: u32 = 1002;
    pub const ALREADY_BROKEN: u32 = 1003;
    pub const VERIFIER_FAILED: u32 = 1004;
    pub const DEPLOY_FAILED: u32 = 1005;
    pub const PROVEN_NO_LOSS: u32 = 1006;
    pub const BELOW_FLOOR: u32 = 1007;
    pub const THAW_FAILED: u32 = 1008;
    pub const PIN_CHANGED: u32 = 1009;
    /// Freeze check only: the Guard could not freeze the pool inside the frame (it no longer holds the role).
    pub const FREEZE_FAILED: u32 = 1010;
    pub const LOSS_BASE: u32 = 100_000;
    pub const MAX_BPS: u32 = 10_000;
    /// Rounding allowance: a fall of at most this many basis points from `v0` is not a loss.
    pub const TOLERANCE_BPS: u32 = 1;
}

/// The one parser of Sandbox codes: `Some(bps)` only for a proven loss of 1..=10000 basis points.
pub fn decode_loss(c: u32) -> Option<u32> {
    if c > code::LOSS_BASE && c <= code::LOSS_BASE + code::MAX_BPS {
        Some(c - code::LOSS_BASE)
    } else {
        None
    }
}

/// The code the Sandbox fails with for a measured loss. `bps` must already be in 1..=10000.
pub fn encode_loss(bps: u32) -> u32 {
    code::LOSS_BASE + bps
}

/// Loss in basis points between two readings of the protected value, rounded up (any real loss is at least
/// 1 bp) and clamped to 0..=10000. Safe for any i128 inputs; a non-positive `before` gives 0 (nothing to lose),
/// and `after <= 0` is a total loss.
pub fn loss_bps(before: i128, after: i128) -> u32 {
    if before <= 0 || after >= before {
        return 0;
    }
    if after <= 0 {
        return code::MAX_BPS;
    }
    // 0 < after < before, so `lost` is in 1..before and cannot overflow.
    let (mut lost, mut base) = (before - after, before);
    if before > i128::MAX / code::MAX_BPS as i128 {
        // Scale both down by the same factor (chosen by `before` only, so the result stays monotonic in `after`).
        lost >>= 14;
        base >>= 14;
    }
    let scaled = lost * code::MAX_BPS as i128;
    let mut bps = scaled / base;
    if bps * base < scaled {
        bps += 1; // round up
    }
    if bps == 0 {
        bps = 1; // a real loss lost to scaling still counts
    }
    if bps >= code::MAX_BPS as i128 {
        code::MAX_BPS
    } else {
        bps as u32
    }
}

/// Largest bounty the Registry accepts, so `bounty * 10000` can never overflow.
pub const MAX_BOUNTY: i128 = i128::MAX / code::MAX_BPS as i128;

/// Payout for a proven loss: `bounty * min(bps, full_at_bps) / full_at_bps`. Never more than `bounty`, monotonic
/// in `bps`, and 0 for any input the Registry would refuse (bounty out of range, full_at outside 1..=10000).
pub fn payout(bounty: i128, bps: u32, full_at_bps: u32) -> i128 {
    if bounty <= 0 || bounty > MAX_BOUNTY || full_at_bps == 0 || full_at_bps > code::MAX_BPS {
        return 0;
    }
    let b = if bps > full_at_bps { full_at_bps } else { bps };
    bounty * b as i128 / full_at_bps as i128
}

/// Most calls in one Guard call list (freeze or unfreeze).
pub const MAX_CALLS: u32 = 4;
/// Most arguments in one Guard call.
pub const MAX_ARGS: u32 = 4;

/// What a verifier returns: is the protocol's invariant intact, and the value it protects (for a pool: value per
/// LP share). The Sandbox compares `value` before and after the exploit, in one frame: a fall of more than
/// `code::TOLERANCE_BPS` is a proven loss, whatever `ok` says afterwards. So `value` must be a quantity normal use
/// never lowers (per share, not a raw balance); `ok == false` before the exploit means "already broken".
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Reading {
    pub ok: bool,
    pub value: i128,
}

/// What a claim returns. `Paid(amount, loss_bps, frozen, freeze_blocks)`: `frozen` is false only if the freeze
/// call failed (the role was taken back after `register`); the bounty is still paid. `freeze_blocks` is the freeze
/// check: the same exploit, run again in a second rolled-back frame against the pool frozen, proved no loss there.
/// False means it still took value while frozen, the pool could not be frozen in the frame, or that run failed in
/// another way (1003 to 1005): the freeze is not shown to stop this attack, and the bounty is paid all the same. `NotPaid(code)` carries the code table value.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Outcome {
    Paid(i128, u32, bool, bool),
    NotPaid(u32),
}

/// What a protocol offers for one pool. Loss is measured in the verifier's unit (for Comet: basis points of LP
/// value per share), so `full_at_bps` and `min_loss_bps` are set in that unit.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Terms {
    /// Escrowed at `register`, in a Stellar Asset Contract token. MIN_BOUNTY..=MAX_BOUNTY.
    pub bounty: i128,
    /// Loss at which the whole bounty is paid. 1..=10000.
    pub full_at_bps: u32,
    /// Smallest loss that pays. At least 10 and at most `full_at_bps`.
    pub min_loss_bps: u32,
    /// Ledgers between `request_withdraw` and `withdraw`. 2..=535,680.
    pub notice_ledgers: u32,
    /// Bond a finder posts to `arm` (freeze first). 0 disables arming.
    pub bond: i128,
    /// Ledgers an arm stays open. 1..=17,280 when `bond` > 0.
    pub arm_window: u32,
    /// Ledgers the pool stays frozen after an arm ends with the bond slashed (a claim that proved nothing, or no
    /// claim before the window closed): the revealed Wasm may be public. 0..=17,280; 0 lifts the arm's freeze at
    /// once. The owner may release the hold at any time; anyone may end it after these ledgers.
    pub grace_ledgers: u32,
    /// sha256 of the protocol's bounty terms document.
    pub doc_hash: BytesN<32>,
    /// Where that document is published. At most 256 bytes.
    pub doc_url: String,
}

/// One call a Guard makes on its target. An argument equal to the symbol `__self` is replaced by the Guard's own
/// address at call time (for interfaces such as DeFindex `rescue(strategy, caller)`).
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Call {
    pub func: Symbol,
    pub args: Vec<Val>,
}

#[contractclient(name = "ReadingVerifierClient")]
pub trait ReadingVerifierIface {
    fn reading(env: Env, pool: Address) -> Reading;
    /// Optional. Book into the protocol's own records anything that anyone could book with an open call (for
    /// Comet: `gulp` of a donation), so it counts in the first reading and an exploit cannot book it inside the
    /// frame to hide a loss. The Sandbox calls it with `try_` just before that reading; a verifier without it,
    /// or one whose call fails, is read as it is.
    fn prepare(env: Env, pool: Address);
}

#[contractclient(name = "ExploitClient")]
pub trait ExploitIface {
    fn exploit(env: Env, pool: Address);
}

#[contractclient(name = "LauncherClient")]
pub trait LauncherIface {
    /// Upload `wasm` and deploy it at `address_for(caller, sha256(wasm))`. Needs `caller`'s authorization.
    fn launch(env: Env, caller: Address, wasm: Bytes) -> Address;
    fn address_for(env: Env, caller: Address, wasm_hash: BytesN<32>) -> Address;
}

#[contractclient(name = "SandboxClient")]
pub trait SandboxIface {
    fn run(
        env: Env,
        pool: Address,
        verifier: Address,
        guard: Address,
        exploit: Address,
    ) -> Result<(), soroban_sdk::Error>;
    fn run_inline(
        env: Env,
        pool: Address,
        verifier: Address,
        guard: Address,
        wasm: Bytes,
    ) -> Result<(), soroban_sdk::Error>;
    fn run_armed(
        env: Env,
        pool: Address,
        verifier: Address,
        guard: Address,
        wasm: Bytes,
    ) -> Result<(), soroban_sdk::Error>;
    /// The freeze check of an inline or armed claim: the same run with the pool frozen in the frame.
    fn run_frozen(
        env: Env,
        pool: Address,
        verifier: Address,
        guard: Address,
        wasm: Bytes,
    ) -> Result<(), soroban_sdk::Error>;
    /// The freeze check of a claim by address.
    fn run_frozen_at(
        env: Env,
        pool: Address,
        verifier: Address,
        guard: Address,
        exploit: Address,
    ) -> Result<(), soroban_sdk::Error>;
    fn launcher(env: Env) -> Address;
    fn exploit_address(env: Env, wasm_hash: BytesN<32>) -> Address;
}

/// Who holds a pool's freeze, as its Guard records it. Only an arm (the Registry's `pause`) sets `Arm`, and the
/// Registry may lift only that one (`unpause`, when the arm ends slashed with no grace) or keep it as `Grace` (when
/// it ends slashed with `terms.grace_ledgers > 0`), which anyone may end after its last ledger (`end_grace`). Every
/// other freeze is a hold: only the owner lifts it (`Guard.release`, which also lifts `Grace`, or a `forward` of
/// the call of a one-call unfreeze list), and `arm` is refused while any freeze is recorded.
#[contracttype]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum FrozenBy {
    /// No freeze through this Guard (or the last one was lifted).
    Nobody,
    /// An open arm froze the pool.
    Arm,
    /// The owner froze it (`hold`, or `forward` of a call in the freeze list), or took the role back under an arm.
    Owner,
    /// A found-broken claim froze it (1003).
    FoundBroken,
    /// A proven loss froze it: a paid claim, or under an arm a loss that did not pay (1006, 1007).
    Proven,
    /// A pinned code hash changed under an arm.
    PinChanged,
    /// An arm ended with its bond slashed and the arm's freeze became a grace hold: the owner lifts it at any time,
    /// anyone after `grace_until` (the Registry's `end_grace`).
    Grace,
}

#[contractclient(name = "GuardClient")]
pub trait GuardIface {
    fn owner(env: Env) -> Address;
    fn registry(env: Env) -> Address;
    fn sandbox(env: Env) -> Address;
    fn target(env: Env) -> Address;
    fn armed(env: Env) -> bool;
    fn can_unfreeze(env: Env) -> bool;
    fn pauser(env: Env) -> Option<Address>;
    /// Who holds the freeze, by the Guard's record.
    fn frozen_by(env: Env) -> FrozenBy;
    /// No freeze recorded, and the target does not report itself paused (`paused()`, where it has one).
    fn unfrozen(env: Env) -> bool;
    /// Registry only, for an arm: freeze an unfrozen pool and record `Arm`. Refused on any other state.
    fn pause(env: Env);
    /// Registry only: lift the freeze if, and only if, it is the arm's own. True if it lifted it.
    fn unpause(env: Env) -> bool;
    /// Registry only, when an arm ends with its bond slashed: turn the arm's own freeze into a grace hold until
    /// ledger `until`. True if it did (false: the freeze was not the arm's, or the role was taken back).
    fn grace(env: Env, until: u32) -> bool;
    /// Registry only: lift a grace hold whose ledger has passed. True if it lifted it.
    fn end_grace(env: Env) -> bool;
    /// The last ledger of the grace hold (0 if there never was one).
    fn grace_until(env: Env) -> u32;
    /// Registry only: freeze (if not already) and record a hold: `FoundBroken`, `Proven` or `PinChanged`.
    fn lock(env: Env, why: FrozenBy);
    fn thaw(env: Env);
    fn refreeze(env: Env);
}

/// The two Registry calls a pool kit makes while spawning a protected pool.
#[contractclient(name = "RegistrySetupClient")]
pub trait RegistrySetupIface {
    fn new_guard(
        env: Env,
        owner: Address,
        target: Address,
        freeze: Vec<Call>,
        unfreeze: Vec<Call>,
        role: Symbol,
        salt: BytesN<32>,
    ) -> Address;
    fn register(env: Env, pool: Address, guard: Address, verifier: Address, token: Address, terms: Terms);
}

/// The part of Comet's public interface (CometDEX/comet-contracts-v1, AGPL-3.0) that our verifier, exploit and
/// kit call. Declared here from the published ABI only; no Comet source is copied into this repository.
#[contractclient(name = "CometClient")]
pub trait CometIface {
    fn init(
        env: Env,
        controller: Address,
        tokens: Vec<Address>,
        weights: Vec<i128>,
        balances: Vec<i128>,
        swap_fee: i128,
    );
    fn get_tokens(env: Env) -> Vec<Address>;
    fn get_balance(env: Env, token: Address) -> i128;
    fn get_total_supply(env: Env) -> i128;
    fn get_controller(env: Env) -> Address;
    fn gulp(env: Env, t: Address);
    fn set_controller(env: Env, manager: Address);
    fn set_freeze_status(env: Env, val: bool);
    fn swap_exact_amount_in(
        env: Env,
        token_in: Address,
        token_amount_in: i128,
        token_out: Address,
        min_amount_out: i128,
        max_price: i128,
        user: Address,
    ) -> (i128, i128);
    fn join_pool(env: Env, pool_amount_out: i128, max_amounts_in: Vec<i128>, user: Address);
    fn exit_pool(env: Env, pool_amount_in: i128, min_amounts_out: Vec<i128>, user: Address);
}

/// The part of OpenZeppelin's `FungibleVault` (ERC-4626, `stellar-tokens`) and `Pausable` interfaces that the vault
/// verifier and the exploit fixtures call. Any OZ standard vault has these; `contracts/examples/oz-vault` is one.
#[contractclient(name = "VaultClient")]
pub trait VaultIface {
    fn query_asset(env: Env) -> Address;
    fn total_assets(env: Env) -> i128;
    fn total_supply(env: Env) -> i128;
    fn decimals(env: Env) -> u32;
    fn balance(env: Env, account: Address) -> i128;
    fn max_withdraw(env: Env, owner: Address) -> i128;
    fn max_redeem(env: Env, owner: Address) -> i128;
    fn deposit(env: Env, assets: i128, receiver: Address, from: Address, operator: Address) -> i128;
    fn withdraw(env: Env, assets: i128, receiver: Address, owner: Address, operator: Address) -> i128;
    fn redeem(env: Env, shares: i128, receiver: Address, owner: Address, operator: Address) -> i128;
    fn paused(env: Env) -> bool;
}
