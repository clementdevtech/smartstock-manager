"use strict";

const { X509Certificate } = require("node:crypto");
const { rootCertificates } = require("node:tls");

function invalidCertificate(message) {
  return Object.assign(new Error(message), { statusCode: 400 });
}

function parsePostgresCaCertificate(value) {
  if (value == null || value === "") return null;
  if (typeof value !== "string" || value.length > 256 * 1024) {
    throw invalidCertificate("Select a valid PostgreSQL CA certificate.");
  }

  const certificateBundle = value.replace(/^\uFEFF/, "").trim();
  if (/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/.test(certificateBundle)) {
    throw invalidCertificate("Private keys cannot be used as PostgreSQL CA certificates.");
  }

  const certificates = certificateBundle.match(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
  );
  const remainder = certificateBundle.replace(
    /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
    "",
  ).trim();
  if (!certificates?.length || remainder) {
    throw invalidCertificate("Select a valid PostgreSQL CA certificate.");
  }

  const now = Date.now();
  for (const certificate of certificates) {
    let parsed;
    try {
      parsed = new X509Certificate(certificate);
    } catch {
      throw invalidCertificate("The PostgreSQL CA certificate is invalid.");
    }

    if (
      !parsed.ca ||
      Date.parse(parsed.validFrom) > now ||
      Date.parse(parsed.validTo) < now
    ) {
      throw invalidCertificate("The PostgreSQL CA certificate is not a valid, current CA.");
    }
  }

  return certificates.map((certificate) => `${certificate.trim()}\n`).join("");
}

function createPostgresTlsOptions(caCertificate, servername) {
  const certificates = parsePostgresCaCertificate(caCertificate);
  return {
    rejectUnauthorized: true,
    ...(servername ? { servername } : {}),
    ...(certificates
      ? {
          ca: [
            ...rootCertificates,
            ...certificates.match(
              /-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g,
            ),
          ],
        }
      : {}),
  };
}

module.exports = { parsePostgresCaCertificate, createPostgresTlsOptions };
