const http = require("node:http");

function waitForBackendHealth({
  url,
  timeoutMs,
  backendProcess,
  getSpawnError = () => null,
  getBackendOutput = () => "",
  retryIntervalMs = 500,
  requestTimeoutMs = 3000,
}) {
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    let finished = false;
    let retryTimer = null;
    let lastFailure = "the backend did not respond";

    const finish = (error) => {
      if (finished) return;
      finished = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (error) reject(error);
      else resolve();
    };

    const check = () => {
      const spawnError = getSpawnError();
      if (spawnError) {
        finish(new Error("Embedded backend could not start. Check the application logs."));
        return;
      }

      const exitCode = backendProcess?.exitCode;
      const signalCode = backendProcess?.signalCode;
      if (
        (exitCode !== null && exitCode !== undefined) ||
        (signalCode !== null && signalCode !== undefined)
      ) {
        const code = exitCode ?? "unknown";
        const signal = signalCode;
        const detail = signal ? `, signal ${signal}` : "";
        const output = String(getBackendOutput() || "").trim();
        const outputDetail = output
          ? ` Backend output: ${output.slice(-1200)}`
          : "";
        finish(new Error(
          `Embedded backend exited before readiness (code ${code}${detail}).${outputDetail}`
        ));
        return;
      }

      const request = http.get(url, (response) => {
        response.resume();
        if (response.statusCode === 200) {
          finish();
          return;
        }
        retry(`HTTP ${response.statusCode || "unknown"}`);
      });

      request.setTimeout(
        requestTimeoutMs,
        () => request.destroy(new Error("Health request timed out"))
      );
      request.on("error", (error) => retry(error.message));

      function retry(reason) {
        if (finished) return;
        lastFailure = reason;
        if (Date.now() - startedAt >= timeoutMs) {
          finish(new Error(`Health timeout: ${lastFailure}`));
          return;
        }
        retryTimer = setTimeout(check, retryIntervalMs);
      }
    };

    check();
  });
}

module.exports = { waitForBackendHealth };
