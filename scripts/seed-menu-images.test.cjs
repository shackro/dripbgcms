const assert = require("node:assert/strict");
const { test } = require("node:test");
const { getMediaSeedMode, isCloudinaryMedia } = require("./seed-menu-images.cjs");

test("production media sync defaults to a read-only dry run", () => {
  assert.equal(getMediaSeedMode({ NODE_ENV: "production" }), "dry-run");
});

test("production media writes require Cloudinary credentials", () => {
  assert.throws(
    () => getMediaSeedMode({
      NODE_ENV: "production",
      CONFIRM_PRODUCTION_MEDIA_IMPORT: "YES",
    }),
    /requires CLOUDINARY_NAME, CLOUDINARY_KEY, CLOUDINARY_SECRET/,
  );
});

test("production media writes require explicit confirmation and Cloudinary config", () => {
  assert.equal(getMediaSeedMode({
    NODE_ENV: "production",
    CONFIRM_PRODUCTION_MEDIA_IMPORT: "YES",
    CLOUDINARY_NAME: "test-cloud",
    CLOUDINARY_KEY: "test-key",
    CLOUDINARY_SECRET: "test-secret",
  }), "write");
});

test("local media sync keeps its existing SQLite write mode", () => {
  assert.equal(getMediaSeedMode({ NODE_ENV: "development" }), "write");
});

test("only Cloudinary-backed HTTPS media is considered durable", () => {
  assert.equal(isCloudinaryMedia({
    provider: "cloudinary",
    url: "https://res.cloudinary.com/example/image/upload/menu.jpg",
  }), true);
  assert.equal(isCloudinaryMedia({
    provider: "local",
    url: "/uploads/menu.jpg",
  }), false);
});
