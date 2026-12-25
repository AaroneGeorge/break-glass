// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, sent together with the finder's claim. Sealed:
// a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger before either was
// sent, so the thief always meets a frozen pool (by design, not luck).
//   sealed  plain sealed claim (commit, wait a ledger, reveal): docs/spike/RESULTS.md, E5, spike round 2
//   freeze  freeze first (arm, wait a ledger, claim_armed): docs/attack-report.md, row 4, attack run 2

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
    when: "Attack run 2 on testnet, 25 Dec 2026, commit f85206b",
    source: "docs/attack-report.md, row 4",
    doc: "docs/attack-report.md",
    anchor: "row-4-freeze-first-against-a-pre-signed-thief",
    runs: [
      {
        label: "attack run 2",
        races: [
          { first: "claim", winner: "finder", claim: "b59b746ed9ec58418dc95316cdb1c3d2dfef68292ec58bc5685c2152476bffee", thief: "544f89bd9859aa28308453509670fe4358d7badaa3c14d8ef7bfc269515aaaa7" },
          { first: "thief", winner: "finder", claim: "dfbe5dd623e6b27705c9e0251213f3f46b7084e0062284122315001f3d0cfe56", thief: "e37a47df0e93947944de3552d51e84310187aa09708fa3aae60a6d9587ef376e" },
          { first: "claim", winner: "finder", claim: "c2ebe756cb09bab5dcbba113eb1037a2c2f51f84669b2ebcf838aaa5ae4b85dc", thief: "d714b6a2c84c48469ac6eb0bce7a5e1be16c5f9afb3914522c8a97712ece0c5d" },
          { first: "thief", winner: "finder", claim: "5868e39ea6b8944eb7a1dc9ecaf4ce63ed394d45aaa6adf8e6b103a408913915", thief: "fb7d71871336fa0cc85b8b1e0d0cf2947c03589eac2ce591e8f0a10a0b533f07" },
          { first: "claim", winner: "finder", claim: "deabdb1334a3f894dbed213e5ae384bc6fac5916f5e34e22673f7efe3090ade2", thief: "267f46b0a90341b74262e4bb937ac8b9dc58110add50df2aa88d752f827edea5" },
          { first: "thief", winner: "finder", claim: "709c33662852becb7a55e82136d4cecceaceb8ca62502859fb6a799d3403f131", thief: "b5067112d383fc0a9f606988919ffa9b2cedbc48a493beaa4c6e9b6e97b2d7d1" },
          { first: "claim", winner: "finder", claim: "b5581ce5343dab0de0936b1d857036049bd2869954e2b25957361c826d1497e1", thief: "c876827dc534cd8aa83b4cf24ddf81140843b0d4d961ad04093133fcadff9736" },
          { first: "thief", winner: "finder", claim: "2e914e082d55731f8b378a3257a2e1eeac32a6e79f44191dcdda0b03ad710d7d", thief: "72cd29dba41fc8e8d07f1d93bd1a1b18453846a43c7a0b43a6b2e58b995579e9" },
          { first: "claim", winner: "finder", claim: "bd2f02a3e7b708dcbc90b7aecd6a6b23b86529a60db1b5f1401081afc8b09929", thief: "05192c07ab4158b1997fc6b1201073b2fc3f77c7aa495b5e8bb0cc7f5d812fdb" },
          { first: "thief", winner: "finder", claim: "b4fc6c928b9506c0875c3a9b69e18ad661c06e4b24775daa296a7dc86cc0e433", thief: "bc2acc212ec2a362f994cb7b4a20f0b47af698cd79801801b7d9ef28d5b1eab9" },
          { first: "claim", winner: "finder", claim: "efc0b41a30ae3992dc741201a8f918e42aee042a68e60c442da44c5678462965", thief: "eea00c710418402a18e72f883e144b32630a165c3800dd78475a0b618da8c669" },
          { first: "thief", winner: "finder", claim: "f0138b46d42cf66dcbfd51ea638c8f622c0eb5c12208d182e9167c3000571176", thief: "38863faacdcf1d538efff69d649541140678848f5caa10c61548a8e58da2c957" },
          { first: "claim", winner: "finder", claim: "4673af10e930784c1a83f1681b8b1c4f773c7821f5993d0056b13fb4b0f495c6", thief: "73bfc0833c86bd08524a7b25db48a48f5ae487eddd8aacd7d9e9697c64332a32" },
          { first: "thief", winner: "finder", claim: "1408573f7abfb9be0546fde43845af22072a31aaea7bdee2ce5c9e741bdfd6d3", thief: "dceefd3173ab2742dd0ca0201977da15d70f15a85436a907420f696b732ff120" },
          { first: "claim", winner: "finder", claim: "43ab81564e8c1f80bf6c0cd12d498ffb6bb73d8d2855b20580f2fb1988b75798", thief: "3cdaeec8aaf8064e09479c6367d531240b4ffb3abe09980c17f8c4e039a1f714" },
          { first: "thief", winner: "finder", claim: "c2757615a3ad2a80becf6671d1ff4098d0c23f4810f43c72e3b951c3e3fef8d9", thief: "4ee67cab8874085bd76c69ff0820ae608c2210d6dd665c3603592f2bc8f1ed83" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];
