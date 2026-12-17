const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("node:http");
const { waitForBackendHealth } = require("./backendHealth");

test("reports an embedded backend exit instead of waiting for the health timeout", async () => {
  await assert.rejects(
    waitForBackendHealth({
      url: "http://127.0.0.1:3333/api/health",
      timeoutMs: 60_000,
      backendProcess: { exitCode: 1, signalCode: null },
    }),
    /Embedded backend exited before readiness \(code 1\)/,
  );
});

test("includes sanitized backend output when startup exits", async () => {
  await assert.rejects(
    waitForBackendHealth({
      url: "http://127.0.0.1:3333/api/health",
      timeoutMs: 60_000,
      backendProcess: { exitCode: 1, signalCode: null },
      getBackendOutput: () => "Error: listen EADDRINUSE: address already in use",
    }),
    /Embedded backend exited before readiness \(code 1\).*EADDRINUSE/,
  );
});

test("retries health responses until the embedded backend is ready", async () => {
  let requests = 0;
  const server = http.createServer((_request, response) => {
    requests += 1;
    response.statusCode = requests === 1 ? 503 : 200;
    response.end();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));

  try {
    const address = server.address();
    await waitForBackendHealth({
      url: `http://127.0.0.1:${address.port}/api/health`,
      timeoutMs: 1_000,
      retryIntervalMs: 1,
      requestTimeoutMs: 100,
      backendProcess: { exitCode: null, signalCode: null },
    });
    assert.equal(requests, 2);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});
