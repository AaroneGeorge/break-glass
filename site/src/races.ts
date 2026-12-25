// The recorded trials for the "Why freeze first" panel. Copied from the repository's evidence files; nothing races
// live on the page. Each trial: the thief ran the attack for real, signed before anything else and sent together
// with the finder's reveal, alternating which was sent first; each trial on a fresh protected pool, on the final
// contracts. Sealed: a true race (nothing is frozen until the claim lands). Freeze first: the arm landed a ledger
// before either was sent, so the thief always meets a frozen pool (by design, not luck).
//   sealed  plain sealed claim with no arm (commit, wait a ledger, reveal): deployments/evidence/race-2026-12-25.json
//           (baseline; ./run.sh --race on bf01d67, contracts of abbf2c6), quoted in docs/attack-report.md
//   freeze  freeze first (arm, wait a ledger, claim_armed): docs/attack-report.md, row 4, attack run 6 on abbf2c6
// History, not shown as trials: the prototype's plain sealed claim lost 8 of 16 (docs/spike/RESULTS.md, E5, 18 Dec).

export type Race = { first?: "claim" | "thief"; winner: "finder" | "thief"; claim?: string; thief?: string };
export type RaceSet = { key: string; title: string; how: string; when: string; source: string; doc: string; anchor: string; runs: { label: string; races: Race[] }[]; note: string };

export const RACES: RaceSet[] = [
  {
    key: "sealed",
    title: "Plain sealed claim, no freeze",
    how: "commit a hash, wait one ledger, reveal the attack",
    when: "Testnet, 25 Dec 2026, final contracts (commit abbf2c6)",
    source: "docs/attack-report.md, race baseline",
    doc: "docs/attack-report.md",
    anchor: "race-baseline-the-same-thief-without-an-arm",
    runs: [
      {
        label: "baseline",
        races: [
          { first: "claim", winner: "thief", claim: "abd97ee333348a612ae286f84f2541fad67baa018e8804dea852e053a55653a4", thief: "48377bdb02c29c867c94e33f86a161a4c69f49b3182b63dc4460c6536ed3f73e" },
          { first: "thief", winner: "thief", claim: "d5a485e1a674a63e5127180d984ab3454181cec32a35bae70facefcec70b51a1", thief: "2d9588ecb4182a74385c0d7e159b060e447a6a3efe5fde9438c5ce44e1307362" },
          { first: "claim", winner: "thief", claim: "bcd4744ea4b11716b10ce39d21a7ceeb593b0aa42c8778dc00d1e67b60caf6b6", thief: "fb38ca8366e87d9437e2477ca3a2333d3b88b12d68eb186a8292d0d478a8e85b" },
          { first: "thief", winner: "thief", claim: "73e71ab8ebaa0b1d191befe2018f07512eebc4a24f4911cc463fc3ca8c62ea0b", thief: "8050a48860a77b9964e8fb45d1970b00ab353e7710b2ffff930d228bf6912c38" },
          { first: "claim", winner: "finder", claim: "b145c84e803d68e0c6f2618dafe6c0c155083a9b48aa89be9ccaca36830402a0", thief: "c348044a8f881602cae0735e494d8158cf9a36dad73df06c06c454027abe1562" },
          { first: "thief", winner: "thief", claim: "715a8d3097be9126c27e622c6f76e9f737cbbda447c2ec8dd5c45f2afba19d4d", thief: "9454a7741c81c0e48cd799f00db637db4b6fb8b066af6cb238e83cfac4e81624" },
          { first: "claim", winner: "thief", claim: "7017eb38232780ef1863a6eadef7f873110d53afeceb05d565534cb1a64123ea", thief: "dcbad6d298fc38c53a1181e0f87e566c96f57f40b3e2cfa7755eb22774dc6aee" },
          { first: "thief", winner: "finder", claim: "1e231eb58be6338fd4fae1398759d7e233b844890766b9169a7cd1c7174dad92", thief: "63c9bfe575c36ce6eff41f8df30450a552868ded9d57b0b7ffc5869c0fa90ca7" },
          { first: "claim", winner: "finder", claim: "3644ba223662db31f1417ef1be97eebbe13d987b24675a3aef1087ff076f9681", thief: "e1cb05666c363ad773f9aa2e67617900229ea9babe280cacf9605dce4b0765ab" },
          { first: "thief", winner: "thief", claim: "4833be498d1adb4bd5573a752b27a32e9a877f762e0f787f99441f601e6ceeda", thief: "3615c63d3db9bc1b8f3a7718c258445afcc8c006ee469cea818f2eaad2c5f110" },
          { first: "claim", winner: "thief", claim: "2863e24bbebf961ab8c00d4d5a82f0b5d0de84c9ae077604d14162305c200c41", thief: "55bda73a73588b97a27023122a146c427ba3a9ffd7921521b74a80c52b6b6060" },
          { first: "thief", winner: "thief", claim: "d9d759cc436eb87300b9502c25e4352458358cdb02c091e05c4f9ce1b0afc313", thief: "5406a1aa8dfc9dffe7aa22804e824b4aecf42253fdead09811c89ba812a9e74a" },
          { first: "claim", winner: "thief", claim: "2c5011304725407160e3aa0e6f8b759cbee848d30d07bc3ef7c2de7c838c8a26", thief: "11a3d8e1452cf4dd67a5c3a10abcd2f76a1db19455c508b7e0b66802eb85eea5" },
          { first: "thief", winner: "thief", claim: "c7ca710c8d0cec922602609cba2c03c80d0291442db56c06b0d400a712957ed9", thief: "a0d8955e0bccf44b324afc0f769b0076eac2fba6e3d529a97146a0e898ca4f63" },
          { first: "claim", winner: "finder", claim: "f9937ed3c19373187baea3042032ef6b95c9b3cae048151d195979519566918f", thief: "086126a3ac12df4ef157ec5d03bda70addd7e6b6f09d78dc1f3b8ad9ea4efee7" },
          { first: "thief", winner: "finder", claim: "89528a53e050920c4f932da67ddbdf78cc3b728462bf5f7cad97fd5c29a029f6", thief: "c7812ab3e78804e4d33a89467f6f23320fa3ca25f76474ec8ba8206cf68cdee9" },
        ],
      },
    ],
    note: "Every pair landed in the same ledger, so the order the network applied them in decided. When the thief's run applied first, the pool was drained and the claim read 1003 (already broken: frozen, nothing paid). An earlier prototype (spike code, 18 Dec 2026) lost 8 of 16 the same way.",
  },
  {
    key: "freeze",
    title: "Freeze first (Break Glass)",
    how: "arm: deposit and freeze at once, wait one ledger, claim",
    when: "Attack run 6 on testnet, 25 Dec 2026, commit abbf2c6",
    source: "docs/attack-report.md, row 4",
    doc: "docs/attack-report.md",
    anchor: "row-4-freeze-first-against-a-pre-signed-thief",
    runs: [
      {
        label: "attack run 6",
        races: [
          { first: "claim", winner: "finder", claim: "cb39298e6fe3d2fee717e3a9217f1d167c214ddbbc1b82e2c287ee82a336515f", thief: "48bde5c72a9f5e1e92e5aef7900b98c4b56c0fd148a15f040e41bfd70bbf4555" },
          { first: "thief", winner: "finder", claim: "697ffc368e0ea0a90dd99231480fbeb9c6389f8f186f9197fe5c6eb6f4b27082", thief: "f4d30a025b78517ffb305836d8d963c83ac16033e78d61639bb92054f42558e4" },
          { first: "claim", winner: "finder", claim: "4caec23cbdb4afc10513f4869bc9a95a00238dc9b57868a0d0d5c792352f8608", thief: "7be57a54f444a6690f7b414f83f297d39d322097dc8790cb3abd23a4aabe5133" },
          { first: "thief", winner: "finder", claim: "9c2555fea39b435c27f97e33aa243fe890e01b4ceb307b84f5eee9453e52922f", thief: "2f3263267aae2c4be5d36a229748d2279e188827dd21b9072999b7544a95dae9" },
          { first: "claim", winner: "finder", claim: "80d2526e5014f16f1e69d12a892ed773920cce6e8c1d6f92375ea2a5fdb55600", thief: "30f851e0082fe057f569e26feba9d25e56484aa2a20029ba0939f710e600b80b" },
          { first: "thief", winner: "finder", claim: "673e9711b2731651eba6b6a289b30cf7e21bf8c8acd885cc4912706831404353", thief: "d32941471b2844fdf196f52dfe1d3fd2f16a2ce3ed803a86fe09fe00c9534b6b" },
          { first: "claim", winner: "finder", claim: "86d7a7fe6fa20252a4a7d1beba7674dee9f61f6cdf1caeaf542b7a3c8e08ecb5", thief: "d166a4e8cafc343b4ee733ff3034bb5de60aa024b04c469cc55cbc3ae950bf42" },
          { first: "thief", winner: "finder", claim: "f8d5ebee43a1447c4d0645191985c4c88826505d43f64708929438f2bc145e50", thief: "a10c157906d0c30e05865406e5e7139aef05aeb8a268084699348af56257bae2" },
          { first: "claim", winner: "finder", claim: "14b853cada47eb8e38699d3f17da1e202070c9f0ad2bef58e7fddc759bb2dcb8", thief: "f9039cabffc27966ca01246a37ccfc715bb7a3effcca0fdc9f256bb6aaaf2c6f" },
          { first: "thief", winner: "finder", claim: "63a7330069894767985ea946a1d27036d6f28fc08f116619a020017cbb278933", thief: "66f9006505db09434f8529bef6bd4e9404dd359bb816bf28ea01c98c600755bf" },
          { first: "claim", winner: "finder", claim: "4f50f29f7e8e90f5e9a22e0f732812c65f7cd8086d8be34ace605ef273e5c0ec", thief: "91d66b8d165de9f4596f496f6fa1ac766d85dd17b9c818948c7866071e907237" },
          { first: "thief", winner: "finder", claim: "4601550eda32711b088fcae5e919b4214c11f62277d9b74175e62b2c0e3114b0", thief: "906c69a10e442dbf8593fbf2354560a39711f2f98212b5e7d0e5296c300b47ba" },
          { first: "claim", winner: "finder", claim: "1ecbf5d9222ff346029ec617cfab4ddb4dfd7cd49ab9bc339110c31b82795db7", thief: "253cf3a64e2d85ca4e83d9653e75ed3d11e056a130b109630c81c64ca66d3423" },
          { first: "thief", winner: "finder", claim: "f892cdca2d8a927b11c535b51e13b0795ea72a6844c69dc7ffbefb7a52a9c287", thief: "fde0d096cb6819180e64745e3ca30fb5e877d59db69c9057040415054cc4b22b" },
          { first: "claim", winner: "finder", claim: "7ff182225295838083ff00a5b0654e5467e3054afec013331e7d5451f13bb745", thief: "46b8b96ab03a9dcc240e178f81868b6b8d56035d399ed772e455b7640278be8f" },
          { first: "thief", winner: "finder", claim: "517d8b97a46f51e8eb7a6a62672bbf31497589465b3ea17c122e018c568f9d28", thief: "5267bee7bc88fd5bc74b8529850c26e8517a9b45c5d851ce8f6b166525aeb780" },
        ],
      },
    ],
    note: "The thief's run was simulated and signed before the arm and sent together with the reveal, a ledger after the arm had landed. Every time Comet refused it with #14 (frozen); the pool kept every token. This is not luck: the pool was already frozen.",
  },
];
