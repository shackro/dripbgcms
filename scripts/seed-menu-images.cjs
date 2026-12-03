const { execFileSync } = require("node:child_process");
const { mkdtempSync, rmSync, statSync } = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createStrapi, compileStrapi } = require("@strapi/strapi");
const {
  DEFAULT_RESTAURANT_ID,
  loadOnlineCatalog,
  normalizeName,
  productImageUrl,
} = require("./online-menu-source.cjs");

const MAX_IMAGE_SIZE_BYTES = 12 * 1024 * 1024;
const MIME_EXTENSIONS = new Map([
  ["image/jpeg", new Set([".jpg", ".jpeg"])],
  ["image/png", new Set([".png"])],
  ["image/webp", new Set([".webp"])],
]);

function getMediaSeedMode(env = process.env) {
  if (env.NODE_ENV !== "production") return "write";
  if (env.CONFIRM_PRODUCTION_MEDIA_IMPORT !== "YES") return "dry-run";

  const missingCloudinaryVariables = [
    "CLOUDINARY_NAME",
    "CLOUDINARY_KEY",
    "CLOUDINARY_SECRET",
  ].filter((name) => !env[name]?.trim());
  if (missingCloudinaryVariables.length > 0) {
    throw new Error(
      `Production media import requires ${missingCloudinaryVariables.join(", ")} in the service environment.`,
    );
  }
  return "write";
}

function isCloudinaryMedia(media) {
  return media?.provider === "cloudinary"
    && typeof media.url === "string"
    && media.url.startsWith("https://res.cloudinary.com/");
}

function downloadImage(url, directory, index) {
  const parsedUrl = new URL(url);
  if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "res.cloudinary.com") {
    throw new Error("The catalog returned an image URL outside the approved HTTPS image host.");
  }

  const extension = path.extname(parsedUrl.pathname).toLowerCase();
  const allowedExtensions = [...MIME_EXTENSIONS.values()].some((extensions) => extensions.has(extension));
  if (!allowedExtensions) {
    throw new Error(`The catalog returned an unsupported image extension: ${extension || "(none)"}.`);
  }

  const filepath = path.join(directory, `${index}${extension}`);
  const contentType = execFileSync("curl", [
    "--fail",
    "--silent",
    "--show-error",
    "--location",
    "--max-time",
    "30",
    "--output",
    filepath,
    "--write-out",
    "%{content_type}",
    url,
  ], { encoding: "utf8" }).trim().split(";")[0].toLowerCase();
  const allowedMimes = MIME_EXTENSIONS.get(contentType);
  if (!allowedMimes?.has(extension)) {
    throw new Error(`The product image returned an unexpected content type: ${contentType || "(empty)"}.`);
  }

  const size = statSync(filepath).size;
  if (size === 0 || size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`The product image has an invalid size (${size} bytes).`);
  }

  return {
    filepath,
    originalFilename: path.basename(parsedUrl.pathname),
    mimetype: contentType,
    size,
  };
}

async function seedMenuImages() {
  const runMode = getMediaSeedMode();
  const isProduction = process.env.NODE_ENV === "production";
  const catalog = loadOnlineCatalog();
  const restaurantId = process.env.SEED_MENU_RESTAURANT_ID || DEFAULT_RESTAURANT_ID;
  if (isProduction && restaurantId !== DEFAULT_RESTAURANT_ID) {
    throw new Error("Production media import is restricted to the configured Drip Burgers restaurant.");
  }
  const appContext = await compileStrapi();
  const strapi = createStrapi(appContext);
  const tempDirectory = mkdtempSync(path.join(os.tmpdir(), "drip-menu-images-"));

  try {
    await strapi.load();

    const databaseClient = strapi.config.get("database.connection.client");
    if (
      (isProduction && databaseClient !== "postgres")
      || (!isProduction && databaseClient !== "sqlite")
    ) {
      throw new Error(
        isProduction
          ? "Production media repair requires the CMS PostgreSQL database."
          : "Local menu image seeding is restricted to SQLite development.",
      );
    }

    const itemService = strapi.documents("api::menu-item.menu-item");
    const existingItems = await itemService.findMany({
      filters: { restaurant_id: { $eq: restaurantId } },
      status: "published",
      fields: ["documentId", "name"],
      populate: { image: true, gallery: true },
      limit: 1000,
    });
    const itemsByName = new Map();
    for (const item of existingItems) {
      const key = normalizeName(item.name || "");
      const matches = itemsByName.get(key) || [];
      matches.push(item);
      itemsByName.set(key, matches);
    }

    const uploadService = strapi.plugin("upload").service("upload");
    const uploadedByUrl = new Map();
    let attached = 0;
    let alreadyLinked = 0;
    let plannedUploads = 0;
    let plannedLinkRepairs = 0;
    let missingCatalogImages = 0;
    let missingCmsItems = 0;

    for (const [index, product] of catalog.products.entries()) {
      const url = productImageUrl(product);
      if (!url) {
        missingCatalogImages += 1;
        continue;
      }

      const matches = itemsByName.get(normalizeName(product.name)) || [];
      const item = matches.shift();
      itemsByName.set(normalizeName(product.name), matches);
      if (!item) {
        missingCmsItems += 1;
        continue;
      }

      const gallery = Array.isArray(item.gallery) ? item.gallery : [];
      const durableMedia = [item.image, ...gallery].find(isCloudinaryMedia);
      if (durableMedia) {
        const cloudinaryGallery = gallery.filter(isCloudinaryMedia);
        const imageNeedsRepair = !isCloudinaryMedia(item.image);
        const galleryNeedsRepair = gallery.length === 0
          || gallery.some((media) => !isCloudinaryMedia(media));
        if (imageNeedsRepair || galleryNeedsRepair) {
          if (runMode === "dry-run") {
            plannedLinkRepairs += 1;
          } else {
            const data = {};
            if (imageNeedsRepair) data.image = durableMedia.id;
            if (galleryNeedsRepair) {
              data.gallery = [
                ...new Set([durableMedia.id, ...cloudinaryGallery.map((media) => media.id)]),
              ];
            }
            await itemService.update({
              documentId: item.documentId,
              data,
              status: "published",
            });
          }
          alreadyLinked += 1;
        }
        continue;
      }

      if (runMode === "dry-run") {
        plannedUploads += 1;
        continue;
      }

      if (!isProduction && gallery.length > 0) {
        alreadyLinked += 1;
        continue;
      }

      if (!isProduction && item.image) {
        await itemService.update({
          documentId: item.documentId,
          data: { gallery: [item.image.id] },
          status: "published",
        });
        alreadyLinked += 1;
        continue;
      }

      let file = uploadedByUrl.get(url);
      if (!file) {
        const downloaded = downloadImage(url, tempDirectory, index);
        const [uploadedFile] = await uploadService.upload({
          data: {
            fileInfo: {
              name: product.name,
              alternativeText: product.name,
              caption: `Drip Burgers menu photo: ${product.name}`,
            },
          },
          files: downloaded,
        });
        if (!uploadedFile || !Number.isInteger(uploadedFile.id)) {
          throw new Error(`Strapi did not return a media record for ${product.name}.`);
        }
        if (isProduction && !isCloudinaryMedia(uploadedFile)) {
          throw new Error(
            `Production upload did not return a durable Cloudinary URL for ${product.name}.`,
          );
        }
        file = uploadedFile;
        uploadedByUrl.set(url, file);
      }

      await itemService.update({
        documentId: item.documentId,
        data: {
          image: file.id,
          gallery: [file.id],
        },
        status: "published",
      });
      attached += 1;
    }

    if (runMode === "dry-run") {
      console.log(
        `Production media dry run for ${catalog.store.name}: ${plannedUploads} items need an official Cloudinary upload, `
        + `${plannedLinkRepairs} items can reuse existing Cloudinary media, `
        + `${missingCatalogImages} catalog items have no source photo, `
        + `${missingCmsItems} source items had no matching CMS record. `
        + "No media or menu records were changed. Set CONFIRM_PRODUCTION_MEDIA_IMPORT=YES to apply the repair.",
      );
    } else {
      console.log(
        `Menu image sync complete for ${catalog.store.name}: ${attached} items received an official photo, `
        + `${alreadyLinked} already had durable media, ${missingCatalogImages} catalog items have no source photo, `
        + `${missingCmsItems} source items had no matching CMS record.`,
      );
    }
  } finally {
    try {
      await strapi.destroy();
    } finally {
      rmSync(tempDirectory, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  seedMenuImages().catch((error) => {
    console.error("Could not sync menu images from the Drip Burgers online catalog:", error);
    process.exitCode = 1;
  });
}

module.exports = { getMediaSeedMode, isCloudinaryMedia };
