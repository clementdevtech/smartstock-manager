const db = require("../sqlite");
const postgres = require("../config/db");

const DEFAULT_EXPERIENCE = Object.freeze({
  eyebrow: "SmartStock business suite",
  headline: "Run your business with clarity.",
  description: "Sales, stock, and customer operations in one connected workspace.",
  showSplash: true,
  mediaType: null,
  mediaMimeType: null,
  mediaData: null,
  hasMedia: false,
  updatedAt: null,
  source: "default",
});

let postgresTableReady = false;

async function ensurePostgresTable() {
  if (postgresTableReady) return;
  await postgres.query(`
    CREATE TABLE IF NOT EXISTS smartstock_auth_experience (
      id SMALLINT PRIMARY KEY CHECK (id = 1),
      eyebrow TEXT NOT NULL DEFAULT '',
      headline TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      media_type TEXT,
      media_mime_type TEXT,
      media_data BYTEA,
      show_splash BOOLEAN NOT NULL DEFAULT TRUE,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await postgres.query(
    "ALTER TABLE smartstock_auth_experience ADD COLUMN IF NOT EXISTS show_splash BOOLEAN NOT NULL DEFAULT TRUE"
  );
  postgresTableReady = true;
}

function mapPostgresRow(row) {
  return {
    eyebrow: row.eyebrow,
    headline: row.headline,
    description: row.description,
    showSplash: row.show_splash === undefined ? true : Boolean(row.show_splash),
    mediaType: row.media_type || null,
    mediaMimeType: row.media_mime_type || null,
    mediaData: row.media_data || null,
    hasMedia: row.has_media === undefined
      ? Boolean(row.media_data)
      : Boolean(row.has_media),
    updatedAt: row.updated_at instanceof Date
      ? row.updated_at.toISOString()
      : row.updated_at || null,
    source: "postgres",
  };
}

function readLocal() {
  const row = db.get(
    `SELECT eyebrow, headline, description, showSplash, mediaType, mediaMimeType, mediaData, updatedAt
     FROM local_auth_experience WHERE id = 1`
  );
  if (!row) return null;
  return {
    eyebrow: row.eyebrow,
    headline: row.headline,
    description: row.description,
    showSplash: row.showSplash !== 0,
    mediaType: row.mediaType || null,
    mediaMimeType: row.mediaMimeType || null,
    mediaData: row.mediaData || null,
    hasMedia: Boolean(row.mediaData),
    updatedAt: row.updatedAt || null,
    source: "sqlite",
  };
}

function writeLocal(experience) {
  db.run(
    `INSERT INTO local_auth_experience
       (id, eyebrow, headline, description, showSplash, mediaType, mediaMimeType, mediaData, updatedAt)
     VALUES (1, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       eyebrow = excluded.eyebrow,
       headline = excluded.headline,
       description = excluded.description,
       showSplash = excluded.showSplash,
       mediaType = excluded.mediaType,
       mediaMimeType = excluded.mediaMimeType,
       mediaData = excluded.mediaData,
       updatedAt = excluded.updatedAt`,
    [
      experience.eyebrow,
      experience.headline,
      experience.description,
      experience.showSplash === false ? 0 : 1,
      experience.mediaType,
      experience.mediaMimeType,
      experience.mediaData,
      experience.updatedAt || new Date().toISOString(),
    ]
  );
}

async function getExperience({ includeMedia = true } = {}) {
  if (postgres.dbStatus().connected) {
    try {
      await ensurePostgresTable();
      const { rows } = await postgres.query(
        `SELECT eyebrow, headline, description, media_type, media_mime_type,
                ${includeMedia ? "media_data" : "media_data IS NOT NULL AS has_media"},
                updated_at
         FROM smartstock_auth_experience WHERE id = 1`
      );
      if (rows[0]) {
        const experience = mapPostgresRow(rows[0]);
        if (!includeMedia) {
          const cached = readLocal();
          experience.mediaData = cached?.updatedAt === experience.updatedAt
            ? cached.mediaData
            : null;
        }
        writeLocal(experience);
        return experience;
      }
    } catch (error) {
      console.warn("Auth experience cloud lookup failed; using the local cache:", error.message);
    }
  }

  return readLocal() || { ...DEFAULT_EXPERIENCE };
}

async function saveExperience({ eyebrow, headline, description, showSplash }) {
  const current = await getExperience({ includeMedia: true });
  const splashEnabled = showSplash === undefined ? current.showSplash : showSplash;
  if (typeof splashEnabled !== "boolean") {
    throw new TypeError("showSplash must be a boolean");
  }
  const experience = {
    ...current,
    eyebrow,
    headline,
    description,
    showSplash: splashEnabled,
    updatedAt: new Date().toISOString(),
    source: postgres.dbStatus().connected ? "postgres" : "sqlite",
  };

  if (postgres.dbStatus().connected) {
    await ensurePostgresTable();
    await postgres.query(
      `INSERT INTO smartstock_auth_experience
         (id, eyebrow, headline, description, media_type, media_mime_type, media_data, show_splash, updated_at)
       VALUES (1, $1, $2, $3, $4, $5, $6, $7, NOW())
       ON CONFLICT (id) DO UPDATE SET
         eyebrow = EXCLUDED.eyebrow,
         headline = EXCLUDED.headline,
         description = EXCLUDED.description,
         show_splash = EXCLUDED.show_splash,
         updated_at = NOW()`,
      [
        eyebrow,
        headline,
        description,
        current.mediaType,
        current.mediaMimeType,
        current.mediaData,
        splashEnabled,
      ]
    );
    experience.source = "postgres";
  }

  writeLocal(experience);
  return experience;
}

async function saveMedia({ mediaType, mediaMimeType, mediaData }) {
  const current = await getExperience({ includeMedia: true });
  const experience = {
    ...current,
    mediaType,
    mediaMimeType,
    mediaData,
    hasMedia: true,
    updatedAt: new Date().toISOString(),
    source: postgres.dbStatus().connected ? "postgres" : "sqlite",
  };

  if (postgres.dbStatus().connected) {
    await ensurePostgresTable();
    await postgres.query(
      `INSERT INTO smartstock_auth_experience
         (id, eyebrow, headline, description, media_type, media_mime_type, media_data, updated_at)
       VALUES (1, $1, $2, $3, $4, $5, $6, NOW())
       ON CONFLICT (id) DO UPDATE SET
         media_type = EXCLUDED.media_type,
         media_mime_type = EXCLUDED.media_mime_type,
         media_data = EXCLUDED.media_data,
         updated_at = NOW()`,
      [
        current.eyebrow,
        current.headline,
        current.description,
        mediaType,
        mediaMimeType,
        mediaData,
      ]
    );
    experience.source = "postgres";
  }

  writeLocal(experience);
  return experience;
}

async function removeMedia() {
  const current = await getExperience({ includeMedia: true });
  const experience = {
    ...current,
    mediaType: null,
    mediaMimeType: null,
    mediaData: null,
    hasMedia: false,
    updatedAt: new Date().toISOString(),
    source: postgres.dbStatus().connected ? "postgres" : "sqlite",
  };

  if (postgres.dbStatus().connected) {
    await ensurePostgresTable();
    await postgres.query(
      `INSERT INTO smartstock_auth_experience
         (id, eyebrow, headline, description, media_type, media_mime_type, media_data, updated_at)
       VALUES (1, $1, $2, $3, NULL, NULL, NULL, NOW())
       ON CONFLICT (id) DO UPDATE SET
         media_type = NULL,
         media_mime_type = NULL,
         media_data = NULL,
         updated_at = NOW()`,
      [current.eyebrow, current.headline, current.description]
    );
    experience.source = "postgres";
  }

  writeLocal(experience);
  return experience;
}

module.exports = {
  DEFAULT_EXPERIENCE,
  getExperience,
  saveExperience,
  saveMedia,
  removeMedia,
};
