const test = require("node:test");
const assert = require("node:assert/strict");
const requestId = require("../middleware/requestId");

test("request ID middleware creates a response-visible correlation ID", () => {
  const headers = {};
  const res = {
    setHeader(name, value) {
      headers[name] = value;
    },
  };
  let nextCalled = false;
  const req = {};

  requestId(req, res, () => {
    nextCalled = true;
  });

  assert.match(req.requestId, /^[0-9a-f-]{36}$/i);
  assert.equal(headers["X-Request-Id"], req.requestId);
  assert.equal(nextCalled, true);
});
