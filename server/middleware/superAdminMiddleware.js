function requireSuperAdmin(req, res, next) {
  if (req.user?.role !== "superadmin") {
    return res.status(403).json({ message: "Superadmin access required" });
  }

  if (req.user.authSource !== "postgres") {
    return res.status(503).json({
      message: "Superadmin permissions require a live PostgreSQL connection",
    });
  }

  return next();
}

module.exports = { requireSuperAdmin };
