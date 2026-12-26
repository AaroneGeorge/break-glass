// A tiny webhook receiver for testing the monitor: appends each POST (time, headers, body) as one JSON line to the
// file given as the first argument. Listens on 127.0.0.1:18931, the URL gen-config.mjs writes by default.
//   node docs/monitor/webhook-receiver.mjs hooks.jsonl
import { createServer } from "node:http";
import { appendFileSync } from "node:fs";
const out = process.argv[2];
createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    appendFileSync(out, JSON.stringify({ at: new Date().toISOString(), method: req.method, url: req.url, headers: req.headers, body: b }) + "\n");
    res.writeHead(200, { "content-type": "application/json" }).end("{}");
  });
}).listen(18931, "127.0.0.1", () => console.log("listening on 127.0.0.1:18931"));
