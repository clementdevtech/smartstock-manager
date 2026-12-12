const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const appData = fs.mkdtempSync(path.join(os.tmpdir(), "smartstock-auth-experience-"));
process.env.SMARTSTOCK_APP_DATA = appData;
delete process.env.DATABASE_URL;
delete process.env.SMARTSTOCK_DATABASE_URL;

const postgres = require("../config/db");
const db = require("../sqlite");
const {
  getExperience,
  saveExperience,
  saveMedia,
} = require("../services/authExperienceService");

test("auth experience falls back to local SQLite and keeps its media available offline", async () => {
  postgres.dbStatus = () => ({ connected: false });

  await saveExperience({
    eyebrow: "Inventory, made simple",
    headline: "A clearer way to run your store",
    description: "See your business at a glance.",
    showSplash: false,
  });
  await saveMedia({
    mediaType: "image",
    mediaMimeType: "image/png",
    mediaData: Buffer.from("local image"),
  });

  const saved = await getExperience();
  assert.equal(saved.source, "sqlite");
  assert.equal(saved.headline, "A clearer way to run your store");
  assert.equal(saved.showSplash, false);
  assert.equal(saved.mediaType, "image");
  assert.deepEqual(saved.mediaData, Buffer.from("local image"));
});

test("online auth experience is cached to SQLite for later offline startup", async () => {
  const cloudMedia = Buffer.from("cloud video");
  postgres.dbStatus = () => ({ connected: true });
  postgres.query = async (sql, values) => {
    if (
      sql.includes("CREATE TABLE IF NOT EXISTS smartstock_auth_experience")
      || sql.includes("ALTER TABLE smartstock_auth_experience")
    ) {
      return { rows: [] };
    }
    if (sql.includes("INSERT INTO smartstock_auth_experience")) {
      assert.match(sql, /show_splash/);
      assert.equal(values[6], false);
      return { rows: [] };
    }
    if (sql.includes("FROM smartstock_auth_experience")) {
      return {
        rows: [{
          eyebrow: "SmartStock",
          headline: "Manage every sale",
          description: "A connected retail toolkit.",
          show_splash: true,
          media_type: "video",
          media_mime_type: "video/mp4",
          media_data: cloudMedia,
          updated_at: new Date("2026-01-01T00:00:00.000Z"),
        }],
      };
    }
    throw new Error(`Unexpected PostgreSQL query: ${sql}`);
  };

  const online = await getExperience();
  assert.equal(online.source, "postgres");
  assert.equal(online.mediaType, "video");
  assert.equal(online.showSplash, true);

  const updated = await saveExperience({
    eyebrow: online.eyebrow,
    headline: online.headline,
    description: online.description,
    showSplash: false,
  });
  assert.equal(updated.showSplash, false);

  postgres.dbStatus = () => ({ connected: false });
  const offline = await getExperience();
  assert.equal(offline.source, "sqlite");
  assert.equal(offline.headline, "Manage every sale");
  assert.equal(offline.showSplash, false);
  assert.deepEqual(offline.mediaData, cloudMedia);
});

test.after(() => {
  db.raw.close();
  fs.rmSync(appData, { recursive: true, force: true });
});
