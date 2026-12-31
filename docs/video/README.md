# Demo video: script and shot list

A technical walkthrough of under 60 seconds: a 7-second product line, then the mechanism on the live site, the chain
and the attack suite. Everything on screen comes from the recorded testnet run of 26 Dec 2026 (commit `b731b492`), so
the caption **recorded run · our copy · test tokens** stays on screen from 0:07 to 0:34.

Files here:

- `voiceover.txt`: the narration, one paragraph per scene (about 150 words, about 60 s at 150 words a minute).
- `subtitles.srt`: the same lines, timed to the scenes below.
- `overlays.txt`: every on-screen text overlay, by scene, ready to paste.

## Before recording

- Browser at 1920x1080, zoom 100%, a clean profile, no extensions or bookmarks bar.
- Open these tabs in order:
  1. https://aaronegeorge.github.io/break-glass/demo/ (the playground; the docs are at /break-glass/)
  2. The thief's failed transaction: https://stellar.expert/explorer/testnet/tx/a221f5e49379546fa03b8a78be2074fd68207dd1903296205a6cd87a0017524f
  3. The attack report: https://github.com/AaroneGeorge/break-glass/blob/main/docs/attack-report.md (scroll to "## Rows")
- The site's top status bar shows the current testnet ledger, which differs from the recorded ledgers. Crop it out or
  keep it off the frame.
- Terminal: a fresh clone in an empty folder, with a plain shell line (`export PS1='$ '`) and a large font:
  `git clone https://github.com/AaroneGeorge/break-glass && cd break-glass && ./run.sh`
  It takes about 2.5 minutes and needs Node.js 22.18 or newer; record it whole, then speed it up in the edit.

## Scenes

| # | Time | Screen | Voice |
|---|---|---|---|
| 1 | 0:00 to 0:07 | Site first screen, title "In case of exploit, break glass." Slow push in. | "Break Glass is a bug bounty for Soroban pools: freeze the pool first, prove the bug second, get paid." |
| 2 | 0:07 to 0:17 | Click **Watch the 15 s recorded replay**. Pool A drains; on Pool B step 1 "Freeze" lights up. Overlay A. | "The finder calls arm on the Registry: a 5 XLM deposit and only a hash of the exploit. The Guard freezes the pool in the same transaction." |
| 3 | 0:17 to 0:34 | The replay continues; step 2 "Prove, get paid" lights up and Pool B shows 12.05 XLM paid. Overlay B builds left to right. | "Two ledgers later, claim reveals it. A Sandbox lifts the freeze inside its own call, runs the exploit, measures the loss and always fails, with code one hundred thousand plus the loss. All of it rolls back; the Registry pays 12.05 XLM for 241 basis points." |
| 4 | 0:34 to 0:44 | Step 3 "Thief refused" lights up. Cut to tab 2: the failed transaction, ledger 6446016, Comet error #14. Overlay C. | "A thief who copies the exploit hits a frozen pool: Comet error 14. Sent with the reveal 16 times on testnet: finder 16, thief 0, by design." |
| 5a | 0:44 to 0:51 | Tab 3: scroll the attack report from "## Rows" down to row 34. Every row reads PASS. Do not show the header or the later sections. | "We attacked it ourselves: 34 attack rows, from spoofed proofs and re-entry to copier races, five also on testnet, all pass." |
| 5b | 0:51 to 0:55 | The terminal, sped up, label "sped up", ending on "19/19 checks passed". | (voice continues) |
| 6 | 0:55 to 0:59 | End card (overlay D). | "Testnet only, not audited; no team uses it yet." |

## Where each figure comes from

All values come from `deployments/canonical.json` (commit `b731b492`) and `docs/attack-report.md`:

| Figure | Source |
|---|---|
| Arm at ledger 6446013 | `hashes.arm` `abb00c55…7368` |
| Claim at ledger 6446015 | `hashes.claim` `5f70bc6b…c240`; loss 241 bps; 12.05 XLM paid |
| Thief refused at ledger 6446016 | `hashes.steal` `a221f5e4…524f`, `Error(Contract, #14)` |
| Terms | bounty 50 XLM, deposit 5 XLM, full payout at 1,000 bps: 241 / 1,000 × 50 = 12.05 XLM |
| Code 100241 | the Sandbox fails with 100000 + loss in bps (docs/API.md) |
| Finder 16 / thief 0, by design | the races in docs/attack-report.md |
| 34 of 34 rows, five also on testnet | docs/attack-report.md |
