# Break Glass demo bounty terms (testnet)

These terms apply to the demo pools that `scripts/deploy-contracts.sh` registers on Stellar testnet. They are
the document whose sha256 every registration pins as `terms.doc_hash`.

1. **Scope.** The registered pool only, as pinned by its Wasm hash at registration. A change to the pinned pool,
   verifier or Guard code ends payouts until the protocol re-registers.
2. **What pays.** A claim the Registry settles as `Paid`: the verifier reads the pool broken after the exploit
   and its value fell by at least `min_loss_bps`. The amount is `bounty * min(loss, full_at_bps) / full_at_bps`,
   paid in the same transaction to the payee bound in the commitment. One payout per registration.
3. **What does not pay.** Anything the Registry settles as `NotPaid`, including a pool that was already broken
   before the exploit ran (that report freezes the pool and pays nothing).
4. **Freeze first.** Arming freezes the pool for at most `arm_window` ledgers against a bond. A proven claim, a
   found-broken pool or a pin change returns the bond. A claim that proves nothing, or no reveal in time, gives the
   bond to the protocol for the downtime and lifts the freeze.
5. **Safe harbour.** Testing through Break Glass changes no balance: the exploit runs inside a frame that is always
   rolled back. Running an exploit for real against a pool is outside these terms.
6. **Testnet.** Tokens here have no value. TUSDC and TBLND are test assets issued for the demo.
