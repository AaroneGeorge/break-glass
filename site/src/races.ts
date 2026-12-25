// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, sent together with the finder's claim. Sealed:
// a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger before either was
// sent, so the thief always meets a frozen pool (by design, not luck).
//   sealed  plain sealed claim (commit, wait a ledger, reveal): docs/spike/RESULTS.md, E5, spike round 2
//   freeze  freeze first (arm, wait a ledger, claim_armed): docs/attack-report.md, row 4, attack run 1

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
    when: "Attack run 1 on testnet, 25 Dec 2026, commit 2e9a68f",
    source: "docs/attack-report.md, row 4",
    doc: "docs/attack-report.md",
    anchor: "row-4-freeze-first-against-a-pre-signed-thief",
    runs: [
      {
        label: "attack run 1",
        races: [
          { first: "claim", winner: "finder", claim: "c781618e2028cab6b508eabb9f4ceed59b59cccf28755d40dde58196ed931138", thief: "df14efae08b57517051487e6d215eced58ae21b98a8e761df5bd2c0d5b577e66" },
          { first: "thief", winner: "finder", claim: "2caaa7cb811021dde3e9ac25f1657060869a8d021bef3df4771c0370e70964ec", thief: "5d7ca095bcd7d28300b379d5d7217532d4b355b097a6a157da234b2d541869b7" },
          { first: "claim", winner: "finder", claim: "ddc2b9d2feb8115f156aa37c96f0af7ddea2321b54e74644b6d832447e1043ef", thief: "67a011d76900172c002a58d0afcc6c6f14924b4d2cc487e4e19858dfdf4ac309" },
          { first: "thief", winner: "finder", claim: "4b076835ccb84c7608eb1957eb0766255ea7ad6b39ba4f97f282d65ad7fcf73b", thief: "0024228bdd3aa16ddf9b32e9601c4adf0e742e09c32de01bfa11c3d478c0ad6d" },
          { first: "claim", winner: "finder", claim: "89e7d5961963dbd90fc42724d0275cd3f14321562d279e0827cd40832fc17425", thief: "f21d31ea5a3da7173a22fdc89fd98dfbcfac830bd6fe8c75d2a1ebedb0148b92" },
          { first: "thief", winner: "finder", claim: "e25beb90a2ee54557a9e7fb434390b1edcf7b7909fc68729d86d1a9e820af238", thief: "32251ed43ae9bb5b2379456d43e6f77541690bb9daa1ffdd6ff973f0f7f75c9c" },
          { first: "claim", winner: "finder", claim: "c41c0ee93b5351f25af78ff24d37dac6919e2e8184e4f864c03a5be8cbdb123a", thief: "588aa3a47b5bd63c1a25f162fa72f259c15fbbe536af24632aa1abf91fe8331a" },
          { first: "thief", winner: "finder", claim: "bcefb9c912e0d9aaa468bdf8a62f73feb6e45a580790d40abfef0e1eb2dc4680", thief: "65a8446c73d9dbef9c6a7d21380c033e06a9c40550ada4e710a2c7d705687920" },
          { first: "claim", winner: "finder", claim: "3668094cac54ba58dba325bb480057b30b6e6b30a157d13c9d6b5576f7daeb3c", thief: "9f5827468ad738dce5317f795d926bcd6ad78fbcf8005a600b164abda14759e2" },
          { first: "thief", winner: "finder", claim: "b9f5b9acc927a5b8858083a66926046156dfa4813a17b7e75e7506e8f1ee7caa", thief: "c1e62cb47bc939678db036890dce683ac3b405b208d2a661ffa4e0ac6eb60060" },
          { first: "claim", winner: "finder", claim: "06e9aa849dfa13de10b14c8b16096d9cbb303d8f02ad4f5d1df40345199e3981", thief: "ec54d17d4c906f28f48e437af2faca9ad20f027c904fcb1fcac1098ca88478cc" },
          { first: "thief", winner: "finder", claim: "950fc36b2959a1b40eae1138deb5aec6f70699028fd32df21bf720667583a69d", thief: "482e69429e88a383b76519e982cc6da6aef41d314039ea964df84400ebb18639" },
          { first: "claim", winner: "finder", claim: "0a4440a286647dc949b07dd4ac1298a4e82ef9aba29e530b4fa61f1257e3a631", thief: "6ba800372b40655a8038a1eef031d387cbc52585bc5e02881c615e3819965f26" },
          { first: "thief", winner: "finder", claim: "3c633dce61eb7c6981c434be187fa5c31abb597806f28ea498e34b6babc6336f", thief: "7b639b6c42913eb90120904c99da72aae7106c16f72f9b756292b450f8ca0e54" },
          { first: "claim", winner: "finder", claim: "a79a291c63f3b1ca73e3359bd20f2f3e5959309de08bf07d99f44708c90747d2", thief: "89aa0745de7322df894819dfbb12c17ce5301d6d30ccc02da1d248a499602ab7" },
          { first: "thief", winner: "finder", claim: "15aab4be2439390764501767be1c99bc3d290dee727758c9ff7ccd2b8ecfce33", thief: "3f8d933d53097d5c4168380234eac82c3852387da3e58c44fdd0d38a784f6ffd" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];
