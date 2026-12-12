"use strict";

const uploadParams = {
  folder: "smartstock/logos",
  allowed_formats: ["png", "jpg", "jpeg", "webp"],
  transformation: [{ width: 600, height: 600, crop: "limit" }],
};

function createCloudinaryMulterStorage(cloudinary) {
  return {
    _handleFile(_req, file, callback) {
      const uploadStream = cloudinary.uploader.upload_stream(
        uploadParams,
        (error, result) => {
          if (error) return callback(error);
          if (!result?.secure_url || !result.public_id) {
            return callback(new Error("Cloudinary returned incomplete upload details"));
          }

          callback(null, {
            path: result.secure_url,
            filename: result.public_id,
            size: result.bytes,
          });
        }
      );

      file.stream.pipe(uploadStream);
    },

    _removeFile(_req, file, callback) {
      cloudinary.uploader.destroy(file.filename, (error) => callback(error));
    },
  };
}

module.exports = createCloudinaryMulterStorage;
