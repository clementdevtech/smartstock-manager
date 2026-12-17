const fs = require("node:fs");
const path = require("node:path");

const STATUS_FILE = "background-update-status.json";

function getStatusFilePath(directory) {
  return path.join(directory, STATUS_FILE);
}

function readStatus(directory) {
  try {
    const status = JSON.parse(fs.readFileSync(getStatusFilePath(directory), "utf8"));
    if (
      !status ||
      typeof status.state !== "string" ||
      !Number.isFinite(status.updatedAt)
    ) {
      throw new Error("Background updater status is invalid.");
    }
    return status;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

function writeStatus(directory, status) {
  if (!directory || !status || typeof status.state !== "string") {
    throw new TypeError("A state directory and updater state are required.");
  }

  fs.mkdirSync(directory, { recursive: true });
  const filePath = getStatusFilePath(directory);
  const tempPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(
    tempPath,
    JSON.stringify({ ...status, updatedAt: Date.now() }),
    { mode: 0o600 },
  );
  fs.renameSync(tempPath, filePath);
}

module.exports = { getStatusFilePath, readStatus, writeStatus };
