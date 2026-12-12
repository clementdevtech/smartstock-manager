"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough, Readable } = require("node:stream");
const createCloudinaryMulterStorage = require("../utils/cloudinaryMulterStorage");

test("Cloudinary Multer storage streams image uploads and returns Cloudinary file metadata", async () => {
  const chunks = [];
  let uploadOptions;
  const storage = createCloudinaryMulterStorage({
    uploader: {
      upload_stream(options, callback) {
        uploadOptions = options;
        const stream = new PassThrough();
        stream.on("finish", () => {
          callback(null, {
            secure_url: "https://res.cloudinary.com/example/logo.png",
            public_id: "smartstock/logos/logo",
            bytes: chunks.reduce((size, chunk) => size + chunk.length, 0),
          });
        });
        stream.on("data", (chunk) => chunks.push(chunk));
        return stream;
      },
      destroy: assert.fail,
    },
  });

  const fileInfo = await new Promise((resolve, reject) => {
    storage._handleFile({}, { stream: Readable.from(["logo"]) }, (error, info) => {
      if (error) return reject(error);
      resolve(info);
    });
  });

  assert.equal(uploadOptions.folder, "smartstock/logos");
  assert.deepEqual(uploadOptions.allowed_formats, ["png", "jpg", "jpeg", "webp"]);
  assert.equal(fileInfo.path, "https://res.cloudinary.com/example/logo.png");
  assert.equal(fileInfo.filename, "smartstock/logos/logo");
  assert.equal(fileInfo.size, 4);
});

test("Cloudinary Multer storage reports provider errors", async () => {
  const providerError = new Error("upload failed");
  const storage = createCloudinaryMulterStorage({
    uploader: {
      upload_stream(_options, callback) {
        process.nextTick(() => callback(providerError));
        return new PassThrough();
      },
    },
  });

  await new Promise((resolve) => {
    storage._handleFile({}, { stream: Readable.from(["logo"]) }, (error) => {
      assert.equal(error, providerError);
      resolve();
    });
  });
});
