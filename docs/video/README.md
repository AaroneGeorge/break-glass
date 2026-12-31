# Demo video: script and shot list (terminal first)

About 60 seconds. Most of it is one real terminal run: `./run.sh` deploys the whole stack to Stellar testnet with
throwaway accounts, replays Comet's August exploit, and checks every step. `terminal-sample.txt` is a real run
(1 Jan 2027, commit `69b82a6`, 19/19 in 159 s) so you can see what each scene looks like before recording. Hashes and
timings change every run; the figures used in the voice and overlays (885.443047, 114.556953, 5 XLM, 100241, 241 bps,
12.05 XLM, #14, 19/19) are the same on every run.

Files: `voiceover.txt` (narration), `subtitles.srt` (timed captions), `overlays.txt` (on-screen text),
`terminal-sample.txt` (a full real run).

## Before recording

- Terminal: full screen, dark theme, font size 18 or more, about 170 columns wide (the step lines are wide).
  A plain shell line: `export PS1='$ '`. Start in an empty folder.
- Node.js 22.18 or newer. With Rust installed use `./run.sh`; without it, `./run.sh --prebuilt` (it fetches the same
  Wasm from testnet by sha256). Both print the same sections.
- Record the whole run (about 2.5 minutes) in one take, then speed up the parts marked "sped up" in the edit.
- Browser at 1920x1080 for scenes 1 and 7: https://aaronegeorge.github.io/break-glass/

## Scenes

| # | Time | Screen | Voice |
|---|---|---|---|
| 1 | 0:00 to 0:05 | Docs site home. | "Break Glass is an SDK and CLI for freeze-first bug bounties on Soroban pools." |
| 2 | 0:05 to 0:11 | Terminal. Type `git clone https://github.com/AaroneGeorge/break-glass && cd break-glass && ./run.sh` and press Enter. | "One command. It makes throwaway testnet accounts and deploys the whole stack." |
| 3 | 0:11 to 0:15 | Sections "SDK", "prebuilt Wasm" and "stack" scroll by, sped up (label "sped up"). | (no voice) |
| 4 | 0:15 to 0:24 | Section "comet". Highlight `runner.run(exploit_comet, twin) FOR REAL` and `TUSDC 1000 -> 885.443047`. | "First, Comet's real August exploit runs for real on an unprotected twin pool. The thief takes 114 TUSDC." |
| 5 | 0:24 to 0:40 | Section "protect". Highlight in turn: the `registry.arm(...)` line, `arm froze the pool at once ... Error(Contract, #14)`, the `registry.claim_armed(...)` line, `code 100241, paid 12.05`. | "On the protected pool the finder calls arm: a 5 XLM bond and a hash, and the pool freezes at once. Then claim. The exploit runs inside a call that always fails with one hundred thousand plus the loss, so nothing moves, and the Registry pays 12.05 XLM for 241 basis points." |
| 6 | 0:40 to 0:47 | Highlight the `steal ... REFUSED` line and `pool still unchanged after the thief: TUSDC 1000`. | "The thief's copy, signed in advance, fails on-chain with Comet error 14. The pool still holds all 1,000." |
| 7 | 0:47 to 0:52 | The last lines: `19/19 checks passed` and `run.sh: all checks passed`. | "Nineteen of nineteen checks, every step on testnet, in under three minutes." |
| 8 | 0:52 to 0:58 | Docs site, page "Protect a pool": the `break-glass protect` command; then page "Security": 34 rows, all pass. | "A team sets it up with one command or the TypeScript SDK. Our 34-row attack suite passes. Testnet only, not audited." |
| 9 | 0:58 to 1:01 | End card (overlay D). | (no voice) |

## Where each figure comes from

Every figure is printed by the run itself (see `terminal-sample.txt`): the twin falls from 1000 to 885.443047 TUSDC
(the thief +114.556953); the arm takes a 5 XLM bond and the swap simulation then fails with Comet's #14; the claim's
event has code 100241 and pays 12.05 XLM for 241 bps (bounty 50 XLM × 241 / 1000); the thief's pre-signed run fails
on-chain with #14; 19/19 checks. The 34-row suite: docs/attack-report.md.
