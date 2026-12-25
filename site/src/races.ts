// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, sent together with the finder's claim. Sealed:
// a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger before either was
// sent, so the thief always meets a frozen pool (by design, not luck).
//   sealed  plain sealed claim (commit, wait a ledger, reveal): docs/spike/RESULTS.md, E5, spike round 2
//   freeze  freeze first (arm, wait a ledger, claim_armed): docs/attack-report.md, row 4, attack run 3 (report 93370ac)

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
    when: "Attack run 3 on testnet, 25 Dec 2026, commit 385ed05",
    source: "docs/attack-report.md, row 4",
    doc: "docs/attack-report.md",
    anchor: "row-4-freeze-first-against-a-pre-signed-thief",
    runs: [
      {
        label: "attack run 3",
        races: [
          { first: "claim", winner: "finder", claim: "e00c4261b537a5c18c789f4b5d884bd0f92da5a8c003eff1bc0715b73c49be6c", thief: "25a5fc01b9d96e8a8e4e32bfc035908c4ce68494958f2c6b1f14147e2dc7a430" },
          { first: "thief", winner: "finder", claim: "9bf22acc607f2bcd122a0ace2c31d9c7f5e602d11a6ca82d38a62c12bd370e67", thief: "361142cc451846975637db204627bab129bccd227a3a0eb7cd43fbdd10f6e366" },
          { first: "claim", winner: "finder", claim: "62f48f51fd10a6ffddb6a0b68f778b7a59c808f000159c5894dcd2b128e4b628", thief: "f5e52dd181560143e06745c6f36d378d845cfe65f42febe08e609c9bfb45ff89" },
          { first: "thief", winner: "finder", claim: "11e46a9d81b4f51970b50f5463fc3839a3342b6b4401b680314fe6d44189ec5c", thief: "96bdb63db6293f5f53419e9343f1dceabed5847a5b1c84deb971e6f2d7878f5d" },
          { first: "claim", winner: "finder", claim: "1133ed540d169a1d17f4fb4ca6ffcaca0365ebae434ed0a6e9c6e1a500384b2f", thief: "78b5ca609e527fd027a0d29bb4f24eb5254cfc44502c34bd6ac3bb52e93e63bb" },
          { first: "thief", winner: "finder", claim: "5a3259c6c9d9cbd764c1cf8346498859082822bf1875f3d621609de76aa56c11", thief: "f059526f5d0eb87bbe9eefebed06f3d51c6a29f33ca56b35bfa962e53aacfce4" },
          { first: "claim", winner: "finder", claim: "e91cd5d18f9e594f9eb1b0a57235931bfadd8faa17ebbcd489db6fa3df09c10b", thief: "bc2c23016de4a0fb90d48d524f771d6fef8ba0b1ee69023ed3cb2f0cc663ef6f" },
          { first: "thief", winner: "finder", claim: "f65c264a84cae6ae691144b37c5f46871ee192fb0d6e3b4420c3e7584cb344d8", thief: "73920dccd8db24be212d3d93439d5deb239edce6db6fbcbe0258b28a5db46902" },
          { first: "claim", winner: "finder", claim: "a1e3150d76f19f2280fa86a611436dcd658e34e333c2c99c6181c1560a0b0283", thief: "af1a318c76961f7c7fd3b916f0e04171f39c894a40a913f05bad461b15db8636" },
          { first: "thief", winner: "finder", claim: "4830ed9b64e0bcedfd5bf5948b1a4d326f59d207c445d649bf827d9d56578b2b", thief: "c008cceab9e9318c0ee0b48b85af6817c6d84f246a0733c5ebdcd41e7463cd97" },
          { first: "claim", winner: "finder", claim: "7739b3a5140f2da58404c7400d57c2bbd68e6d69f81d8d44f8ffb4346c25bc0d", thief: "a46091c5ab7ef7e3c5c4f790cdc558bd9ad6a1ec96d90c95fcefde3c86569b50" },
          { first: "thief", winner: "finder", claim: "a0cc773ce68f850ccfb0ff9b4d4d5cd11f718abd77308aecabe3d2d98e2518a7", thief: "d20e562e799de49b727b1161f14c260a34107dd1d411c4548bac82cadbb896a8" },
          { first: "claim", winner: "finder", claim: "cb7e031d8b6d3b1280ec5ee3d706207eb35016d84e15bd40ba58e150e2e079c6", thief: "39b7ebc5c69befb1dc53b9b0ffa6536f48914fd97a10827fad112ea0d762a078" },
          { first: "thief", winner: "finder", claim: "375807a3d8160efd099338cf3431ca57f84f551a32fb21e49e1933db31432f3e", thief: "281da3aa5b22fa67ec168b243eca8bdaf97a88cf1e050d5366fda1d8dd654be9" },
          { first: "claim", winner: "finder", claim: "2b7646860958fc8d66e1bd4363bf463438a2bed34d9dfdd24c8dca3b690e04a0", thief: "202328947e9198eb363a89cd873f8d173454c5ccd3fb802e52115fe3afac6843" },
          { first: "thief", winner: "finder", claim: "d01ef470b191556e17c68ee50919b409003b03772722b19072c1b1e20c93f5b1", thief: "1ff4c324e406f8c5f239c91fb46f7d29bc90b8cbd3c843f6496396dd752ce0bb" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];
