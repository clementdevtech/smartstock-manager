const SAFE_ERROR_CODE = /^[A-Z0-9_-]{1,40}$/;

function getErrorCode(error) {
  return typeof error?.code === "string" && SAFE_ERROR_CODE.test(error.code)
    ? error.code
    : "UNCLASSIFIED_ERROR";
}

module.exports = function logDiagnostic(event, req, error, context = {}) {
  console.warn("Production diagnostic", {
    requestId: req?.requestId || "unavailable",
    event,
    errorCode: getErrorCode(error),
    ...context,
  });
};
