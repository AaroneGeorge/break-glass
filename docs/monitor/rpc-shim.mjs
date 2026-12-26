// A JSON-RPC pass-through to Stellar RPC that puts back the getEvents field OZ Monitor v1.7.0 still requires
// (`inSuccessfulContractCall`, no longer in testnet RPC's getEvents responses) as true on every event. Every other
// call is forwarded unchanged.
//   node docs/monitor/rpc-shim.mjs [port 18932] [upstream https://soroban-testnet.stellar.org]
import { createServer } from "node:http";
const port = Number(process.argv[2] ?? 18932);
const upstream = process.argv[3] ?? "https://soroban-testnet.stellar.org";
createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", async () => {
    try {
      const r = await fetch(upstream, { method: "POST", headers: { "content-type": "application/json" }, body: b });
      let text = await r.text();
      const ask = JSON.parse(b);
      if (ask.method === "getEvents") {
        const j = JSON.parse(text);
        for (const e of j.result?.events ?? []) if (e.inSuccessfulContractCall === undefined) e.inSuccessfulContractCall = true;
        text = JSON.stringify(j);
      }
      res.writeHead(r.status, { "content-type": "application/json" }).end(text);
    } catch (e) {
      res.writeHead(502).end(String(e));
    }
  });
}).listen(port, "127.0.0.1", () => console.log(`rpc shim on 127.0.0.1:${port} -> ${upstream}`));
