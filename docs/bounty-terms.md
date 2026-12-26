# Break Glass demo bounty terms (testnet)

These terms apply to the demo pools that `./deploy.sh` (`scripts/bg-deploy.ts`) registers on Stellar testnet. They
are the document whose sha256 every registration pins as `terms.doc_hash`. The demo terms are: bounty 50 XLM,
`full_at_bps` 1,000 (10%), `min_loss_bps` 10 (0.1%), `notice_ledgers` 720, bond 5 XLM, `arm_window` 12 ledgers,
`grace_ledgers` 720. A ledger is about 5 seconds.

1. **Scope.** The registered pool only, as pinned by the code hashes of the pool, its verifier and its Guard at
   registration. After a change to any of them, claims settle as `NotPaid(1009)`, new arms are refused, and the
   escrow can be withdrawn only a full `notice_ledgers` after the change is recorded (by any claim, `expire` or
   `bump`). That registration pays nothing more.
2. **What pays.** A claim the Registry settles as `Paid`: the exploit cut the verifier's reading by at least
   `min_loss_bps`, measured against the reading taken in the same frame just before the exploit ran. The amount
   is `bounty * min(loss, full_at_bps) / full_at_bps`, paid in the same transaction from the escrow to the payee
   bound in the commitment. One payout per registration. The pool then stays frozen under a hold that only the
   protocol lifts.
3. **What does not pay.** Anything the Registry settles as `NotPaid`. A pool that was already broken before the
   exploit ran (1003) is frozen under a hold only the protocol lifts, and nothing is paid. A loss under
   `min_loss_bps` (1007) pays nothing; a sealed claim then freezes nothing, an armed one leaves the pool frozen
   under a hold.
4. **Sealed claims, and who is paid first.** A sealed claim reveals the exploit with the salt of a commitment
   recorded by `commit` at least 1 and at most 17,280 ledgers before; it pays the payee bound in the commitment,
   whoever submits it. While an arm is open, a sealed claim whose commitment is no newer than the arm (recorded in
   the arm's ledger or before) still settles; if it is paid, the arm ends (`Superseded`): its bond goes back to its
   finder, no strike is added, and the pool stays frozen under the payout's hold. A sealed claim committed after
   the arm is refused (`Armed`, 21) while the arm is open.
5. **Freeze first.** `arm` freezes the pool at once against a bond of `bond * 2^strikes` (at most 64 times the
   bond). It is refused while the pool is frozen by anyone, for 2 ledgers after the previous arm ended, and when
   the pool's arm budget (term 7) cannot fit it. The reveal (`claim_armed`) is accepted from the ledger after the
   arm through the arm's last ledger (`arm_window` ledgers after it). The bond goes back to the finder for a proven
   claim, paid or not (`Proven`, `Unpaid`), a found-broken pool, a pin change, a superseded arm (term 4), or when
   the protocol has taken the Guard's role back (`RoleLost`, at the reveal or at `expire`). A reveal that proves
   nothing (`Slashed`), or an `expire` by anyone after the arm's last ledger with the role still held
   (`Expired`), gives the bond to the protocol and adds a strike. A bond whose recipient cannot receive it (an
   account merged or a trustline removed since) joins the pool's escrow instead, and the arm ends all the same.
   Strikes decay one per 720 ledgers, counted from the last ledger of the latest such arm's grace hold (term 6), or
   from its `expire` when that came later.
6. **Grace and holds.** After `Slashed` the arm's own freeze stays for `grace_ledgers` from the reveal; after
   `Expired`, through the ledger `grace_ledgers` after the arm's last ledger, so an `expire` on that ledger still
   holds it through that ledger, and one that comes later lifts the freeze at once. This grace hold ends when the protocol releases it (at any time) or when anyone calls
   `end_grace` after its last ledger. Every other freeze is a hold that only the protocol lifts: after a payout, a
   found-broken pool, a pin change, a proven loss under an arm that is not paid, and the protocol's own freeze. A
   grace hold never replaces such a hold.
7. **Arm budget.** Arms can keep a pool frozen for at most 4,320 ledgers (about six hours) in each budget period
   of 17,280 ledgers (about a day), which starts at the first arm after the previous period ended. Each arm
   reserves `arm_window + grace_ledgers + 1` of it when it starts (733 ledgers on the demo terms: five arms a
   period); an arm that does not fit is refused (`ArmBudget`, 33) until the period ends, with no action by the
   protocol. A registration with a bond must have `arm_window + grace_ledgers + 1` of at most 4,320 and a bond of
   at least 1% of the bounty. Sealed claims need no budget.
8. **Freeze check.** After a proven loss, the claim runs the same exploit a second time against the pool frozen,
   in its own rolled-back frame, and reports `freeze_blocks` in the outcome and the `Claimed` event: true if it
   proved no loss there; false if it still took value, the pool could not be frozen, or the second run failed in
   any other way. Its answer never changes whether or how much is paid. But both runs share the transaction's
   limits (400M instructions, 40 MB of memory), so an exploit is paid only if it fits twice; the claim's
   simulation shows the cost of both. True says only that this exploit took nothing while the pool was frozen.
9. **Escrow.** The protocol withdraws the escrow only after `request_withdraw` and a full `notice_ledgers`, never
   while an arm is open; claims keep paying during the notice. After a payout the rest can be withdrawn at once.
10. **Safe harbour.** The exploit runs only inside frames that are always rolled back, so testing through Break
    Glass never moves the pool's funds. A claim moves only the bond (from the finder at `arm`, then as in term 5)
    and the payout (from the escrow to the payee) when it is `Paid`. Capital sent beforehand to an inline
    exploit's address (`exploit_address`) is locked there for good: no claim spends it and nothing can withdraw
    it; later claims with the same Wasm on that kit can reuse it. Running an exploit for real against a pool is
    outside these terms.
11. **Testnet.** Tokens here have no value. TUSDC and TBLND are test assets issued for the demo.
