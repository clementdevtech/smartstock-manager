import { test } from "node:test";
import assert from "node:assert/strict";
import { getAuthErrorMessage } from "./authError.js";

test("login presents invalid credentials without disclosing whether an account exists", () => {
  assert.equal(
    getAuthErrorMessage({ status: 401 }),
    "Invalid email or password. Check your details and try again.",
  );
});

test("login validation errors are not mislabeled as invalid credentials", () => {
  assert.equal(
    getAuthErrorMessage({ status: 400, message: "Email and password required" }),
    "Email and password required",
  );
});

test("registration explains duplicate accounts", () => {
  assert.match(
    getAuthErrorMessage({ status: 409 }, "register"),
    /account with this email already exists/i,
  );
});

test("auth errors distinguish missing services, server failures, and unreachable servers", () => {
  assert.match(getAuthErrorMessage({ status: 404 }), /login service was not found/i);
  assert.match(getAuthErrorMessage({ status: 500 }), /server error occurred/i);
  assert.match(
    getAuthErrorMessage({
      status: 503,
      message: "Administrator sign-in is unavailable while PostgreSQL is disconnected.",
    }),
    /PostgreSQL is disconnected/i,
  );
  assert.match(
    getAuthErrorMessage({
      code: "NETWORK_ERROR",
      message: "Server not found. Check your internet connection and try again.",
    }),
    /server not found/i,
  );
});
