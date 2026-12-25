# Break Glass demo bounty terms (testnet)

These terms apply to the demo pools that `./deploy.sh` (`scripts/bg-deploy.ts`) registers on Stellar testnet. They
are the document whose sha256 every registration pins as `terms.doc_hash`.

1. **Scope.** The registered pool only, as pinned by its Wasm hash at registration. A change to the pinned pool,
   verifier or Guard code ends payouts until the protocol re-registers.
2. **What pays.** A claim the Registry settles as `Paid`: the verifier reads the pool broken after the exploit
   and its value fell by at least `min_loss_bps`. The amount is `bounty * min(loss, full_at_bps) / full_at_bps`,
   paid in the same transaction to the payee bound in the commitment. One payout per registration.
3. **What does not pay.** Anything the Registry settles as `NotPaid`, including a pool that was already broken
   before the exploit ran (that report freezes the pool and pays nothing).
4. **Freeze first.** Arming freezes the pool against a bond. The reveal (`claim_armed`) is accepted for
   `arm_window` ledgers. The freeze does not end on its own: it lasts until the reveal settles, or until anyone
   calls `expire` after the window (the protocol can also lift it through its Guard at any time). The bond goes
   back to the finder for a proven claim, a found-broken pool, a pin change, or when the protocol has taken the
   Guard's role back (`RoleLost`, at the reveal or at `expire`). A reveal that proves nothing, or an `expire` with
   the role still held, gives the bond to the protocol for the downtime and lifts the freeze.
5. **Safe harbour.** The exploit runs inside a frame that is always rolled back, so testing through Break Glass
   never moves the pool's funds. A claim moves only: the bond (from the finder at `arm`, then as in term 4), and
   the payout (from the escrow to the payee) when it is `Paid`. Capital sent beforehand to an inline exploit's
   address (`exploit_address`) is locked there for good: no claim spends it and nothing can withdraw it; later
   claims with the same Wasm on that kit can reuse it. Running an exploit for real against a pool is outside
   these terms.
6. **Testnet.** Tokens here have no value. TUSDC and TBLND are test assets issued for the demo.
