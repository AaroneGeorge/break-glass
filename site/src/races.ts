// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, sent together with the finder's claim. Sealed:
// a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger before either was
// sent, so the thief always meets a frozen pool (by design, not luck).
//   sealed  plain sealed claim (commit, wait a ledger, reveal): docs/spike/RESULTS.md, E5, spike round 2
//   freeze  freeze first (arm, wait a ledger, claim_armed): docs/attack-report.md, row 4, attack run 4 (report 8dc9c44)

export type Race = { first?: "claim" | "thief"; winner: "finder" | "thief"; claim?: string; thief?: string };
export type RaceSet = { key: string; title: string; how: string; when: string; source: string; doc: string; anchor: string; runs: { label: string; races: Race[] }[]; note: string };

export const RACES: RaceSet[] = [
  {
    key: "sealed",
    title: "Plain sealed claim",
    how: "commit a hash, wait one ledger, reveal the attack",
    when: "Spike round 2 on testnet, 18 Dec 2026, spike code",
    source: "docs/spike/RESULTS.md, E5",
    doc: "docs/spike/RESULTS.md",
    anchor: "e5-same-ledger-races-canonical-run",
    runs: [
      {
        label: "canonical run",
        races: [
          { first: "claim", winner: "finder", claim: "737db48953b231160a74ca612428c1af28639bfe6aca5cd1340e412eab495a46", thief: "86432cf3f79b5ab9b657f84ddbd43b1b52e63c33c40355c6392ff4a8add86bea" },
          { first: "thief", winner: "thief", claim: "b4bec07c1894c54c08cda47d6531a480c6c8a7f70f11cd01a1fc613d539c07c8", thief: "5fe1a23c72de1ed61f455973575be4175a136d3c7ecdc99dc7977790d62696db" },
          { first: "claim", winner: "finder", claim: "413be4e4bb8fb5afef3bac390b09f8edbc4054814b9a3fce1e1cf1e1ee13098a", thief: "cd3abc1bc53ef9d5a7169e65ef52ef9614c3d01867d21f514ec41874d7141ee2" },
          { first: "thief", winner: "thief", claim: "8924f714bee03e819bfcd51d936d6c631627a0e59434bb51bdc59fc286602fb7", thief: "bfded76068b8e3e767c38c5a3ebe133881ef4fbe25965bee1a81429341e127ce" },
          { first: "claim", winner: "finder", claim: "92f1d28a6f4cfcde986d5e5b963561243aa49936f3a5144dfba757d027a06a2f", thief: "68ab263577bb3dc6d2766d648a02c2d820987e28058ac6b00a9fe7bc01aceead" },
          { first: "thief", winner: "thief", claim: "8831a45018befa73bddf14bd37ae44fe41276784703fba0c2e47a9ac21709c58", thief: "4805e52f194284e12892ab00611f38aeb45aaee291a9b3e146789992029effe1" },
        ],
      },
      {
        label: "earlier run",
        races: [
          { winner: "finder" },
          { winner: "thief" },
          { winner: "thief" },
          { winner: "finder" },
        ],
      },
      {
        label: "rerun after a review fix",
        races: [
          { winner: "thief" },
          { winner: "thief" },
          { winner: "finder" },
          { winner: "finder" },
          { winner: "finder" },
          { winner: "thief" },
        ],
      },
    ],
    note: "When the thief's transaction went first, the pool was drained and the claim paid nothing (1003).",
  },
  {
    key: "freeze",
    title: "Freeze first (Break Glass)",
    how: "arm: deposit and freeze at once, wait one ledger, claim",
    when: "Attack run 4 on testnet, 25 Dec 2026, commit 3c3778e",
    source: "docs/attack-report.md, row 4",
    doc: "docs/attack-report.md",
    anchor: "row-4-freeze-first-against-a-pre-signed-thief",
    runs: [
      {
        label: "attack run 4",
        races: [
          { first: "claim", winner: "finder", claim: "9e4c1ee1526de3917ed1a0f5a596fd2ffaab98ac11896987bb74cd1f152ed238", thief: "2e2d0e15730984d4cdc9d12a502165698ba47f2555e70c88f7d31c6e9401fc73" },
          { first: "thief", winner: "finder", claim: "68f63d9d79018cfd0860d2f99a5e1ebd90c5f1de90163aec3300d838185cea83", thief: "b42651b8e8bfe81458d9328b3a48601e4ce554aacc5d4baa9bda0b172e591c3e" },
          { first: "claim", winner: "finder", claim: "78ad01bddad6ea8aca5bf696c614f9c0f0a63af5ccffaad7706b4135676f0cb5", thief: "f5a6c0c09234b886b5e0f0b1613993d035c109b5e26fbaa3350e90b5d819c7f1" },
          { first: "thief", winner: "finder", claim: "42ce6d138cbacf0b867068f3877df34f53718501e706bbb7a8017fd64763da5a", thief: "b2c8f09a722f94e105ad372c344d150847c29f4a285182b6b3fa5565b99e4474" },
          { first: "claim", winner: "finder", claim: "0105fc3fa4af6ba08fd2e6248b78618730b6727148751f6037fb7b354c21c8e2", thief: "a24a74fda1df32e97ef155fd71797494fe7ffdd1ecdd9d831bc36feba4cbeb9d" },
          { first: "thief", winner: "finder", claim: "8aae298dfaaa62d458deac88d22e02843a3c27a7f78eab88c8a4c8ac88bd7dd3", thief: "bc52fefd65176df2c6c629ec66e26b1c633d55f0fa96e55468e3b02484ed2c33" },
          { first: "claim", winner: "finder", claim: "df838b54d88d35969ff563ea053d092f8abb866038a70862eaea1ad88613a541", thief: "fa20fa9d8009e82976b6d77db73f10330ae11713cd24415f1d331ca735c11647" },
          { first: "thief", winner: "finder", claim: "f305fbdc68713ea10f29181d9fbc4b8a6d854dbcfa082a06d4f3772f604427f1", thief: "a274e2ebc3d0ac9573fc6356aa3f369ba5d8bcf3312565179cb9727489d2183a" },
          { first: "claim", winner: "finder", claim: "b976eac2ea40b9ec8482c3e34d15a20a22478a99c0e98261b350fd1278519beb", thief: "2a1b3aec6044cc0f6da51f2655a79d6b0adee8aee927a34de2dcafe9aae17ea5" },
          { first: "thief", winner: "finder", claim: "75fff12ac54688b0abae7b4237b3d2fbf3e63eccd9e1181bc68c49bcbe30dbbd", thief: "c064748fa32846e4c13cb87efab82d160fa55fbe6d6228c05b6a231b0f9e6fba" },
          { first: "claim", winner: "finder", claim: "6a1a365a2497b435e6fa01e1d10bc382227a1a87a0f6109a1830fa8c7194930b", thief: "1ff620ca4c20abc08eea20b4affc5b9125436fd81970b891d10511b6f7eb31ec" },
          { first: "thief", winner: "finder", claim: "6f065b43761bae0f45777dc00d94d0f4bce4eeda3f4cf34559df1a8799a8ac99", thief: "c8189a3ae73a287eb7bdc0b581d8a0468b2fbcba3ab5df12e8ca5f8e88390a5a" },
          { first: "claim", winner: "finder", claim: "2bbdc8905be88432ace5e59a65dd7d68de9ab20c9665deebe31e58a3ff166f1d", thief: "9b645e915c2f76b481875ce68d00372626c8409d220f70bec6750a01627506b3" },
          { first: "thief", winner: "finder", claim: "513ecc3f43d15f7539f9ca8c0486b489ef649c24929a00cced3364969b32a8da", thief: "7f4257cfd67942b6b8712affe648ffd210541540de61252c0271caad12237a58" },
          { first: "claim", winner: "finder", claim: "5f5948a7626db1aa095c471a921c046ef71ab8486b587c3fbe4838312ba90be3", thief: "c11499567e44aa8332bb7672a0f66ee266640f739bee27d3f52ad9315827f733" },
          { first: "thief", winner: "finder", claim: "d5adfffd58ef17d998b9b94ae47fc41c43f0e83aa4f584eabcbbd09ddceeba7c", thief: "7ce434ce337eaa4f7b0dc756213a9425e6c362d0a53e4cd91f17ee4d05ddfe5c" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];
