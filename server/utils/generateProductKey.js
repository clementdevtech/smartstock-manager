const crypto = require("crypto");

module.exports = function generateProductKey() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const part = () => Array.from(
    { length: 6 },
    () => alphabet[crypto.randomInt(alphabet.length)]
  ).join("");
  return `${part()}-${part()}-${part()}`;
};
