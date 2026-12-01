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
  const catalog = loadOnlineCatalog();
  const restaurantId = process.env.SEED_MENU_RESTAURANT_ID || DEFAULT_RESTAURANT_ID;
  const appContext = await compileStrapi();
  const strapi = createStrapi(appContext);
  const tempDirectory = mkdtempSync(path.join(os.tmpdir(), "drip-menu-images-"));

  try {
    await strapi.load();

    const databaseClient = strapi.config.get("database.connection.client");
    if (process.env.NODE_ENV === "production" || databaseClient !== "sqlite") {
      throw new Error("Menu image seeding is restricted to local SQLite development.");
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
      if (gallery.length > 0) {
        alreadyLinked += 1;
        continue;
      }

      if (item.image) {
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

    console.log(
      `Menu image sync complete for ${catalog.store.name}: ${attached} items received an official photo, `
      + `${alreadyLinked} already had media, ${missingCatalogImages} catalog items have no source photo, `
      + `${missingCmsItems} source items had no matching CMS record.`,
    );
  } finally {
    try {
      await strapi.destroy();
    } finally {
      rmSync(tempDirectory, { recursive: true, force: true });
    }
  }
}

seedMenuImages().catch((error) => {
  console.error("Could not sync menu images from the Drip Burgers online catalog:", error);
  process.exitCode = 1;
});
