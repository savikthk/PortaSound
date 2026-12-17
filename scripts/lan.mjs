import { createServer, request } from "node:http";
import { networkInterfaces } from "node:os";
import { execFileSync, spawnSync } from "node:child_process";

const local = process.argv.includes("--loopback");
const lan = Object.entries(networkInterfaces())
  .filter(([name]) => /^en\d+$/.test(name))
  .flatMap(([, addresses]) => addresses)
  .find(a => a.family === "IPv4" && !a.internal &&
    /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address));
const address = local ? "127.0.0.1" : lan?.address;
if (!address) {
  console.error("Подключите Mac к локальной сети и повторите make lan.");
  process.exit(1);
}
const port = Number(execFileSync("docker", ["compose","port","web","3000"], {encoding:"utf8"}).trim().split(":").at(-1));
const url = "http://" + address + ":3001";
const server = createServer((req, res) => {
  const path = req.url.split("?")[0];
  const read = ["GET","HEAD"].includes(req.method) && (
    ["/","/icon.svg","/favicon.ico","/api/v1/products"].includes(path) ||
    /^\/api\/v1\/products\/[a-z0-9-]+\/photo$/.test(path) ||
    /^\/(?:_next\/static|art)\/[a-zA-Z0-9._\/-]+$/.test(path) && !path.includes("..")
  );
  const order = req.method === "POST" && path === "/api/v1/orders" &&
    req.headers.origin === url && req.headers["content-type"] === "application/json";
  if (req.headers.host !== address+":3001" || (!read && !order)) {
    res.writeHead(404).end();
    return;
  }
  const headers = order ? {"content-type":"application/json","idempotency-key":req.headers["idempotency-key"] || ""} : {};
  const upstream = request({hostname:"127.0.0.1",port,path:req.url,method:req.method,headers}, response => {
    res.writeHead(response.statusCode,response.headers);
    response.pipe(res);
  });
  upstream.on("error", () => { if (!res.headersSent) res.writeHead(502); res.end(); });
  req.pipe(upstream);
});
server.listen(3001,address,()=>{
  console.log("PortaSound  " + url + "\nТолько для доверенной сети и тестовых данных. Остановить — Ctrl+C.");
  if (!local) spawnSync("qrencode", ["-t","ANSIUTF8",url], {stdio:"inherit"});
});
