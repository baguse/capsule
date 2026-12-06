/* global console, fetch, process */
import http from "node:http";

const isReplay = process.argv.includes("--replay");

let server;
let baseUrl = "http://127.0.0.1:49999";

if (!isReplay) {
  server = http.createServer((req, res) => {
    if (req.url === "/charge") {
      res.writeHead(402, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "card_declined", code: "insufficient_funds" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(49999, "127.0.0.1", resolve));
}

try {
  const response = await fetch(`${baseUrl}/charge`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer sk_test_demo_secret"
    },
    body: JSON.stringify({ orderId: "ord_1001", amountCents: 4999 })
  });

  const payload = await response.json();
  console.log("Payment response:", response.status, payload);
} finally {
  if (server) {
    server.close();
  }
}
