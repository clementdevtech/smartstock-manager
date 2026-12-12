const express = require("express");
const {
  getPublicExperience,
  getExperienceMedia,
} = require("../controllers/authExperienceController");

const router = express.Router();

router.get("/", getPublicExperience);
router.get("/media", getExperienceMedia);

module.exports = router;
