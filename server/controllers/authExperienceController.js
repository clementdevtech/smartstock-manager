const asyncHandler = require("express-async-handler");
const {
  DEFAULT_EXPERIENCE,
  getExperience,
  saveExperience,
  saveMedia,
  removeMedia,
} = require("../services/authExperienceService");

const publicExperience = (experience) => ({
  eyebrow: experience.eyebrow,
  headline: experience.headline,
  description: experience.description,
  showSplash: experience.showSplash !== false,
  mediaType: experience.mediaType,
  mediaMimeType: experience.mediaMimeType,
  mediaUrl: experience.hasMedia || experience.mediaData
    ? `/api/public/auth-experience/media?v=${encodeURIComponent(experience.updatedAt || "")}`
    : null,
  updatedAt: experience.updatedAt,
  source: experience.source,
});

const getPublicExperience = asyncHandler(async (_req, res) => {
  const experience = await getExperience({ includeMedia: false });
  res.json(publicExperience(experience || DEFAULT_EXPERIENCE));
});

const getExperienceMedia = asyncHandler(async (_req, res) => {
  const experience = await getExperience();
  if (!experience.mediaData || !experience.mediaMimeType) {
    return res.status(404).json({ message: "No authentication media is configured" });
  }

  res.set({
    "Content-Type": experience.mediaMimeType,
    "Content-Length": String(experience.mediaData.length),
    "Cache-Control": "public, max-age=3600",
    "X-Content-Type-Options": "nosniff",
  });
  res.send(experience.mediaData);
});

const getAdminExperience = asyncHandler(async (_req, res) => {
  res.json(publicExperience(await getExperience({ includeMedia: false })));
});

const updateExperience = asyncHandler(async (req, res) => {
  const { eyebrow, headline, description, showSplash } = req.body || {};
  const values = { eyebrow, headline, description };
  const limits = { eyebrow: 80, headline: 120, description: 320 };
  for (const [field, limit] of Object.entries(limits)) {
    if (typeof values[field] !== "string" || values[field].trim().length > limit) {
      return res.status(400).json({
        message: `${field} must be text no longer than ${limit} characters`,
      });
    }
  }
  if (!headline.trim()) {
    return res.status(400).json({ message: "A headline is required" });
  }
  if (showSplash !== undefined && typeof showSplash !== "boolean") {
    return res.status(400).json({ message: "showSplash must be a boolean" });
  }

  res.json(publicExperience(await saveExperience({
    eyebrow: eyebrow.trim(),
    headline: headline.trim(),
    description: description.trim(),
    ...(showSplash === undefined ? {} : { showSplash }),
  })));
});

const uploadExperienceMedia = asyncHandler(async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ message: "Choose an image or video file" });
  }

  const mediaType = req.file.mimetype.startsWith("image/") ? "image" : "video";
  res.json(publicExperience(await saveMedia({
    mediaType,
    mediaMimeType: req.file.mimetype,
    mediaData: req.file.buffer,
  })));
});

const deleteExperienceMedia = asyncHandler(async (_req, res) => {
  res.json(publicExperience(await removeMedia()));
});

module.exports = {
  getPublicExperience,
  getExperienceMedia,
  getAdminExperience,
  updateExperience,
  uploadExperienceMedia,
  deleteExperienceMedia,
};
