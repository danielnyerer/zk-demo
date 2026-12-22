// Minimal verifier server. One endpoint: POST /verify
import { createServer } from "node:http";
import { CIRCUIT_VERSION } from "../shared/record.mjs";
import { vkHash, verifyPackage } from "./verify.mjs";

const PORT = Number(process.env.PORT ?? 3100);
const HOST = process.env.HOST ?? "0.0.0.0";
const MAX_BODY = 4 * 1024 * 1024;

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > MAX_BODY) reject(new Error("body too large"));
      else chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = createServer(async (req, res) => {
  const send = (code, obj) => {
    res.writeHead(code, { "content-type": "application/json" });
    res.end(JSON.stringify(obj));
  };

  if (req.method === "GET" && req.url === "/health") {
    return send(200, {
      ok: true,
      circuitVersion: CIRCUIT_VERSION,
      vkHash: await vkHash(),
    });
  }

  if (req.method !== "POST" || req.url !== "/verify") {
    return send(404, { status: "REJECTED", reasons: ["unknown route"] });
  }

  let payload;
  try {
    payload = JSON.parse(await readBody(req));
  } catch (err) {
    return send(400, { status: "REJECTED", reasons: [`bad request: ${err.message}`] });
  }

  const started = performance.now();
  const result = await verifyPackage(payload);
  const ms = Math.round(performance.now() - started);
  console.log(`${result.status} in ${ms} ms`, result.reasons);
  return send(result.status === "ACCEPTED" ? 200 : 400, { ...result, ms });
});

server.listen(PORT, HOST, async () => {
  console.log(`verifier listening on http://${HOST}:${PORT}`);
  console.log(`circuit ${CIRCUIT_VERSION}, vk sha256 ${await vkHash()}`);
});
