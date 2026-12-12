const { X509Certificate } = require("crypto");

function validateDatabaseUrl(value) {
  if (typeof value !== "string" || !value.trim()) {
    throw new Error("Enter a PostgreSQL connection URL.");
  }

  let url;
  try {
    url = new URL(value.trim());
  } catch {
    throw new Error("The PostgreSQL connection URL is invalid.");
  }

  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    url.pathname.replace(/^\/+/, "").length === 0
  ) {
    throw new Error("The PostgreSQL connection URL is invalid.");
  }

  return url.toString();
}

function validatePostgresCaCertificate(value) {
  if (typeof value !== "string" || !value.trim() || value.length > 256 * 1024) {
    throw new Error("Select a valid PostgreSQL CA certificate.");
  }
  const certificateBundle = value.replace(/^\uFEFF/, "").trim();
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(certificateBundle)) {
    throw new Error("Private keys cannot be used as PostgreSQL CA certificates.");
  }

  const certificates = certificateBundle.match(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
  );
  const remainder = certificateBundle.replace(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    "",
  ).trim();
  if (!certificates?.length || remainder) {
    throw new Error("Select a valid PostgreSQL CA certificate.");
  }

  for (const certificate of certificates) {
    let parsed;
    try {
      parsed = new X509Certificate(certificate);
    } catch {
      throw new Error("The PostgreSQL CA certificate is invalid.");
    }

    const now = Date.now();
    if (
      !parsed.ca ||
      Date.parse(parsed.validFrom) > now ||
      Date.parse(parsed.validTo) < now
    ) {
      throw new Error("The PostgreSQL CA certificate is not a valid, current CA.");
    }
  }

  return certificates.map((certificate) => `${certificate.trim()}\n`).join("");
}

module.exports = { validateDatabaseUrl, validatePostgresCaCertificate };
