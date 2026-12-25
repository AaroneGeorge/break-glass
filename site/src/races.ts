// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, sent together with the finder's claim. Sealed:
// a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger before either was
// sent, so the thief always meets a frozen pool (by design, not luck).
//   sealed  plain sealed claim (commit, wait a ledger, reveal): docs/spike/RESULTS.md, E5, spike round 2
//   freeze  freeze first (arm, wait a ledger, claim_armed): docs/attack-report.md, row 4, attack run 5 on a9cbe7e (report bc08cc1)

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
    when: "Attack run 5 on testnet, 25 Dec 2026, commit a9cbe7e",
    source: "docs/attack-report.md, row 4",
    doc: "docs/attack-report.md",
    anchor: "row-4-freeze-first-against-a-pre-signed-thief",
    runs: [
      {
        label: "attack run 5",
        races: [
          { first: "claim", winner: "finder", claim: "d34328038a913d00a973c463a2e327cb408561a17e8485d2e41e83ff09e9da65", thief: "2d8fff63df8c24c7aacd90dcb5f25c92cdade808cb5d747911b2e7e37b09221c" },
          { first: "thief", winner: "finder", claim: "87e5a6b1fd018f8dbec97954fc1ea7519540984ba53814056470afa372cd2db9", thief: "a3501f9f8b1c11d355cb755892a82c4e3085fa1ff23f482d80d93945acbef6df" },
          { first: "claim", winner: "finder", claim: "25b49922c74b8912181c5336ef9ff206a2ab0febab7313ad57f3b06ae796c45b", thief: "c9833a7de303238b0f0f7560ac4a4e472b63b4e21f6babd74ac9b8f1f50ff1f8" },
          { first: "thief", winner: "finder", claim: "b3708af2b79d26379c82de1d7230e434bca1b084c5de593cb0871e843c2d3a61", thief: "87afdfd0ef38b3cef52f5434da516364fc58cf18c7356da983c161c00971554b" },
          { first: "claim", winner: "finder", claim: "2577c86794d0ec508d946b8ff0ae060afda9c9ac7a42a6867b8b6f4a2e4e6a55", thief: "65730830819bd09e91e061e8f753b4805f715817006ef61204f2c177d6a12815" },
          { first: "thief", winner: "finder", claim: "0fb3956b1d3aef04f3569d13395e73b0a2f0c5ae46a7ccb9e39a22b57d9ec8d9", thief: "cb60b275d74fdfa3b79f435ad23217ddcba9245c6db2b7b385f50915ad7a3170" },
          { first: "claim", winner: "finder", claim: "720b3b42ac03adfcd9a628a47d95cab5ab5b8ce4f1b161a9b93b07ac06fa542c", thief: "24a15107d34635551998eba189fce8c437cbc68edd510582aa421f662cd3b887" },
          { first: "thief", winner: "finder", claim: "fe271d1eec1dd1a5dc74d82f11a699003070126500364136ab7d542485b815c3", thief: "193a398e9af63366aea2f5f8b7622900448465a644a925c5b2db65fd9ad6b6ba" },
          { first: "claim", winner: "finder", claim: "e9250538e8c3ab0752ec6a8780f4147e71212ef9b7d3836257bb0ce5276125d0", thief: "55f18b5d29200805da42d7255bdaca94662737c5b49dc250846502869e640ab7" },
          { first: "thief", winner: "finder", claim: "e9db1af0d79ebdbd8e98a58fd688d30e31179803474214c222bd322cff02a730", thief: "d0972fb7108e557eaaded354370063d1c4a553d198e43ebb33780e1a3aac87cc" },
          { first: "claim", winner: "finder", claim: "54f45f2eba8edd9392507ce9ba2f8a98231caefbbff26fc451d2b1ac3413d3d7", thief: "7ea2f8d816dcc07237c904c102884eb38c5b54d836e4f5ecfd68164bfdde35a3" },
          { first: "thief", winner: "finder", claim: "7f3a72a4dfb7957d2c2296d2d2dbf278b1d529626466e88cf28aeb7af1eb46f0", thief: "f445b5876ca47f328ca6b9d75f006fab6ad47d47b4dca6fb63ff1bb9f8ffe46c" },
          { first: "claim", winner: "finder", claim: "6f6b45131d9e9b7b694bcdfe1e21e01927072a21b4cb4c304a1847b50c552e99", thief: "6c01f49a17dac814e7a0d9dbb2cc2c7008c1cfac9367b5b9c4b69917b929aaf3" },
          { first: "thief", winner: "finder", claim: "5722aaacf9b1ed7a2e3a18584877a32913039aef32577698fe043d1a83e2373e", thief: "4d7bec7f9a4bf3d9c13fb3caf269e13e75e9e611b10957c25f5cb819b01e1de2" },
          { first: "claim", winner: "finder", claim: "6536b5906a5a4a41b2d2f9f4b5f1c0b0db86cf6aeca426fc50dae0245c3cf976", thief: "7d31bc56d94f22c92fc22319625dd24bac2c5d11304fb57129ad8ddc89845aa3" },
          { first: "thief", winner: "finder", claim: "21ad6ddb99dc5e182f07d5eb5c5e9a2ffa7eea2e468dea3c26e2d7aaa122d73f", thief: "70ee3c4e58354e0d97639644f1c1eaa0ec02c62f232844701e864fe652597bb9" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];
