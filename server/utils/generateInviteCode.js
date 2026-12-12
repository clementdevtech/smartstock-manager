const crypto = require("crypto");

module.exports = function generateInviteCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from(
    { length: 12 },
    () => alphabet[crypto.randomInt(alphabet.length)]
  ).join("");
};
