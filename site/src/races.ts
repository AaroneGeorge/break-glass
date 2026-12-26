// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, signed before anything else and sent together
// with the finder's reveal, alternating which was sent first; each trial on a fresh protected pool, on the final
// contracts. Sealed: a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger
// before either was sent, so the thief always meets a frozen pool (by design, not luck).
// Both sets: deployments/evidence/race-2026-12-26.json (./run.sh --race on d23c6ad, the contracts of the 882d526
// deployment), quoted in docs/attack-report.md (race baseline).
//   sealed  plain sealed claim with no arm (commit, wait a ledger, reveal): baseline, thief 8 of 16
//   freeze  freeze first (arm, wait a ledger, claim_armed): freezeFirst, finder 16 of 16
// History, not shown as trials: race-2026-12-25.json (bf01d67) had the baseline thief at 11 of 16; the prototype's
// plain sealed claim lost 8 of 16 (docs/spike/RESULTS.md, E5, 18 Dec).

export type Race = { first?: "claim" | "thief"; winner: "finder" | "thief"; claim?: string; thief?: string };
export type RaceSet = { key: string; title: string; how: string; when: string; source: string; doc: string; anchor: string; runs: { label: string; races: Race[] }[]; note: string };

export const RACES: RaceSet[] = [
  {
    key: "sealed",
    title: "Plain sealed claim, no freeze",
    how: "commit a hash, wait one ledger, reveal the attack",
    when: "Testnet, 26 Dec 2026, final contracts (deployed from commit 882d526)",
    source: "docs/attack-report.md, race baseline",
    doc: "docs/attack-report.md",
    anchor: "race-baseline-two-ready-transactions-in-the-same-ledger",
    runs: [
      {
        label: "baseline",
        races: [
          { first: "claim", winner: "thief", claim: "8a4ae2e7d26367c13e4bb9e5942007f1c80b1f25edf9ce92e50334b35339607f", thief: "99ee49dc99d0661d0469db2846e2eeafc3276e8752fbb564d4e47c18232fd048" },
          { first: "thief", winner: "finder", claim: "012db4e0c1cd5bd36b959d6c647acd6f244635b920c15a8c94c1879932409ee7", thief: "ac477203a1a8ecc82137204dbe36eb563f13694c02ed8679572f4311dafad4b7" },
          { first: "claim", winner: "thief", claim: "1319bbc99a9d7f64d32b427244edd27cb2ca5fdfacab53aeeb5657426a73dfb1", thief: "fdb43bbffee9e84e057e940860edd047527083d78caab1ebc2e9301edbbebc98" },
          { first: "thief", winner: "thief", claim: "0a7ffc0e0826ffd43a882effc37df62987cab0d7e92eb53a47264b1b6906b929", thief: "01e257d0faa20f1fd5b410d4a4a465df84dfd7f27c2e6ff21fe0c604d6f91df3" },
          { first: "claim", winner: "thief", claim: "6b7d54467a19ae43a77b48112b6d6482193b17c71adec433ac0a484bce6e6f34", thief: "20fda70ac05ca2ca5be28c5a16c642001a63bdd0c24e2559e68b3092151f7682" },
          { first: "thief", winner: "finder", claim: "6dff171b25c9ddfd5729fc24b0282e533d05a3499ce06bfd5a22bf45d32fa21a", thief: "ef9daccd311c7137400bab815ec0bcc470c0601abbd7a29b884104c6389d5268" },
          { first: "claim", winner: "thief", claim: "ea44e8f00118105569af407de88923bbb5bc7474408bfbfd897c145374d0fe02", thief: "d25aea6156eb96e80182723d1047db869b7e505f533f7f4f35a7c24b658508a2" },
          { first: "thief", winner: "finder", claim: "cb7f98d5e32c8104ca2ef94a85e7031a6b70ee1013d40db26c484862501ee135", thief: "c1569d148c344ce7913b2cdd550bc3f5436c5e1e0570d0edfbaa0905fd5255e2" },
          { first: "claim", winner: "finder", claim: "a4c3785811e86d759f5dcc52de7e81243033d479ab30990c359371ba73597f48", thief: "15841946b1f4e3109a8303c20f0c97b3278a3cc49b87706f33d4b6480349de2b" },
          { first: "thief", winner: "thief", claim: "03e6ab9d5fff92ad040b3d243e4095f5156c9edc3c34c0f9785a355bea5c2123", thief: "5f76b5badbac06d428b77e46b9dcf2f837390d6d63ce9f139be690dedb036e6b" },
          { first: "claim", winner: "finder", claim: "b8613d522738a30f2b6bace8a4f5690f1559844e698057718e035605318227d1", thief: "9218755c3892cd5c4ef7508ace3b9a43e147e9293963ea6b5fb370c68d06d1cd" },
          { first: "thief", winner: "finder", claim: "9c0f031f6de2eaff71e4fdef735b3b7b384a174ae78a87767d67965e16613ef3", thief: "a326903f5effce56ed66ed75f7ae781a90110d55649ec831070aab3d898a3c9e" },
          { first: "claim", winner: "thief", claim: "7b75548acf353ae0dd615c41e4d64629447ded6c1fbb09b6e664dff70dde5920", thief: "b3fa11ed9ca2a6a90baceb4295c2f58d78fd14f7ea1d0256d1aabb7bf2f6aba1" },
          { first: "thief", winner: "thief", claim: "b0bdeac0de8541b094df01871b516c07167de526b9f0d17157b7eee4ff8dd8b1", thief: "b4f5897fa87d654b69c33379f670018e39f1854a020674ee65e82c01d6cac0be" },
          { first: "claim", winner: "finder", claim: "60ce4c3c9c83081df9fe5a1e216d887d2bfa6c18bf9daf80f1d939e1be879c62", thief: "837587fab16951a89981a9bad904036f772d509a5af7c6e212c2d8a88245d0d0" },
          { first: "thief", winner: "finder", claim: "1b45e2de2898e12dc6df3dde2c21dcd3f3df7a5ec9b5dda020c0062b44fe3b0d", thief: "ca2ca43aa6419a78df9a894884f3e01d1161ae696c43103e1351dca05bfd2a61" },
        ],
      },
    ],
    note: "An upper bound for a copier who reacts with one transaction: this thief was signed in advance, and testnet has no public mempool, so a real copier would first have to see the reveal. Transactions in one ledger are ordered by hash, not by fee or arrival; 15 of 16 pairs landed in the same ledger. When the thief's run applied first, the pool was drained and the claim read 1003 (already broken: frozen, nothing paid). The run of 25 Dec 2026 (race-2026-12-25.json) had the thief at 11 of 16.",
  },
  {
    key: "freeze",
    title: "Freeze first (Break Glass)",
    how: "arm: deposit and freeze at once, wait one ledger, claim",
    when: "Testnet, 26 Dec 2026, final contracts (deployed from commit 882d526)",
    source: "docs/attack-report.md, race baseline (both modes)",
    doc: "docs/attack-report.md",
    anchor: "race-baseline-two-ready-transactions-in-the-same-ledger",
    runs: [
      {
        label: "freeze first",
        races: [
          { first: "claim", winner: "finder", claim: "8d08e1a2b3a2264626702e0fe796b00d9af89170de376f8f776f5e1365999d9d", thief: "8e8477694ee89be40f1900d2c5ed6d7794f3e64b216ee2a05d40f426c4a527cb" },
          { first: "thief", winner: "finder", claim: "a42f8651ef69c9d7582f3c67138757d6749232b83b3d32f4eedda9682e775f88", thief: "11ec83b389945734cdd100b5832e6365dc101fb0114d8e06fe27043a37f6b8a5" },
          { first: "claim", winner: "finder", claim: "bee6357fb9973c690794bf687ac0fe7fe5becc549be37c66f915e713efb49e18", thief: "59adeebfa21ebef4908f6bd2ba1c2ceebfc96df1d506eca4dd70df60be2015a9" },
          { first: "thief", winner: "finder", claim: "3be3a8f0a76177f82650043c7cc4dac77df38318d9df61699669e6055b929d3c", thief: "27ad1c738852ef8671aeb538009f605320745a2c7d8563d6f90a6403abdc8c47" },
          { first: "claim", winner: "finder", claim: "a4335b21f0a1b49602793e75a74d96ea368ce2a9596b38c33ef7afa3c5117d23", thief: "87001c7e4515c6867cee789cdbba786711ad996dd77744234a4de0f90eb9996f" },
          { first: "thief", winner: "finder", claim: "14a794b330e3c49238b1c6ea5d75e2379dfabb58d617371422c9d9c1a2ceb891", thief: "f23faf996f504a81d0a8358c52703723af3db668972a2dc9aca40f7088378f51" },
          { first: "claim", winner: "finder", claim: "fd3e02fb574e4cc2d1e2dc0fd83ecd1f1fcb33578766ae696f31714f2fe1c0a8", thief: "734839802851932cf810143a29f951219dec2f25b7faf2995cc97d2e7c87775a" },
          { first: "thief", winner: "finder", claim: "5da95baddb4eca8ee305a12e1ac7fe806754069fde1c3c15ec80234c1c99a56e", thief: "df6fda425f5977cfe72b1b6821ea481dfd227706432d5a490f7898f78c32fe55" },
          { first: "claim", winner: "finder", claim: "1a31501bc96aed9813582be9481a73e105a72136f9eb3731882770b58fb078bf", thief: "9a09206e281acb9343f769c4c219d9a6b34da3b70c22920ad17acd506708e97e" },
          { first: "thief", winner: "finder", claim: "b50880180a992dd4c153a7f3308744a141c87ef2f9ca71045525bf3a13cb3f9b", thief: "cbcfe1f44d7a60b99940d8f095986cac7c411ee6f56c33b3d9329b75ee55081a" },
          { first: "claim", winner: "finder", claim: "39befa397b6f57e5caee03b112955e06a418458b1a47fe3fce64233612a2f582", thief: "dbad8229a5fec3607c3bb12b2d36ab740ece9a60203eaa3cfd200a770af53300" },
          { first: "thief", winner: "finder", claim: "58eca25a3f36fbe45c42d8d7f838af6708965298a271a91e67c52ed75b5355c4", thief: "f00dc635d57cc2e1d252366d2bb207442dde71834e9979ece6400e43880d7a85" },
          { first: "claim", winner: "finder", claim: "4df090e781049f1d50eeb2bfeaf5808a81dc1dec40dcafa4e6afc9ca5cc55fac", thief: "afb41e9ca86e08742afc6ae5291b19d57b273914e692ba86f8e042e0e9a383b0" },
          { first: "thief", winner: "finder", claim: "c2863a1c8663ec12ec35a042425bdfc6db053de5d597c5baa5b9511f476b0865", thief: "2108928afc223496955206518dc152487d9c3a7c3669968eb5ee1204c40820ae" },
          { first: "claim", winner: "finder", claim: "fa3226fc4da272fd8e007c0cc486d8cd78c09673e3f548ba851cca86be21968d", thief: "8b62b09a4ab88a36da466c3c7077f918a6ad83f492c11366cb5edff18043260c" },
          { first: "thief", winner: "finder", claim: "7e9dea1ec06dc8b860c7818755340ec28e14152ceb120b5035634efdd4b266ba", thief: "6a6f450d4d95b753a67dcea6ec3016893953fe9e41423597af8d96e6c02c3593" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];

/** The race comparison in one line: how often the thief won without freeze first, and with it. */
export function raceSummary(): { baselineThief: number; baselineTotal: number; freezeThief: number; freezeTotal: number } {
  const tally = (key: string) => {
    const all = RACES.find((r) => r.key === key)!.runs.flatMap((r) => r.races);
    return { thief: all.filter((r) => r.winner === "thief").length, total: all.length };
  };
  const b = tally("sealed");
  const f = tally("freeze");
  return { baselineThief: b.thief, baselineTotal: b.total, freezeThief: f.thief, freezeTotal: f.total };
}

/** The first baseline trial the thief won: its run, which really drained the pool (race-2026-12-26.json trial 1). */
export function baselineDrain(): string | undefined {
  return RACES.find((r) => r.key === "sealed")!.runs.flatMap((r) => r.races).find((r) => r.winner === "thief" && r.thief)?.thief;
}
