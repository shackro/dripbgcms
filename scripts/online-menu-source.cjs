const { execFileSync } = require("node:child_process");

const CATALOG_URL = "https://dripburgers.africa.restaurant/";
const DEFAULT_RESTAURANT_ID = "11111111-1111-4111-8111-111111111111";
const PRODUCT_IMAGE_BASE_URL = "https://res.cloudinary.com/dbdlvvsd2/image/upload/images/1644/";

function normalizeName(name) {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function loadOnlineCatalog() {
  const html = execFileSync("curl", [
    "--fail",
    "--silent",
    "--show-error",
    "--location",
    "--max-time",
    "20",
    CATALOG_URL,
  ], {
    encoding: "utf8",
    maxBuffer: 32 * 1024 * 1024,
  });
  const pageData = html.match(
    /<script id="__NEXT_DATA__" type="application\/json">([^<]+)<\/script>/,
  )?.[1];
  if (!pageData) {
    throw new Error("The storefront response did not contain its menu data.");
  }

  const pageProps = JSON.parse(pageData).props?.pageProps;
  const store = pageProps?.store;
  const currency = store?.currencies?.find((entry) => entry.is_base_currency)?.currency;
  const categories = pageProps?.visibleProducts;
  if (store?.name !== "Drip Burgers" || currency !== "KES" || !Array.isArray(categories)) {
    throw new Error("The storefront identity, KES currency, or catalog format did not match.");
  }

  const menuCategories = categories
    .filter((category) => typeof category.name === "string" && Array.isArray(category.products))
    .map((category) => ({
      name: category.name.trim(),
      products: category.products.filter((product) => product.status !== 0),
    }));
  const products = menuCategories.flatMap((category) => category.products.map((product) => ({
    ...product,
    category: category.name,
  })));
  const names = new Set();
  for (const product of products) {
    const key = normalizeName(product.name || "");
    const price = Number(product.prices?.price);
    if (!key || !Number.isFinite(price) || price < 0) {
      throw new Error(`The storefront has a missing name or KES base price: ${product.name || "(unnamed item)"}.`);
    }
    if (names.has(key)) {
      throw new Error(`The storefront contains a duplicate menu item: ${product.name}.`);
    }
    names.add(key);
  }
  if (!products.length) {
    throw new Error("The storefront returned an empty menu.");
  }

  return { store, categories: menuCategories, products };
}

function productImageUrl(product) {
  const image = (Array.isArray(product.images) ? product.images : [])
    .find((entry) => typeof entry?.image === "string" && entry.image.trim());
  if (!image) return null;

  const filename = image.image.trim();
  if (!/^[a-z0-9_-]+\.(?:jpe?g|png|webp)$/i.test(filename)) {
    throw new Error(`The storefront returned an invalid image filename for ${product.name}.`);
  }
  return new URL(filename, PRODUCT_IMAGE_BASE_URL).toString();
}

module.exports = {
  DEFAULT_RESTAURANT_ID,
  loadOnlineCatalog,
  normalizeName,
  productImageUrl,
};
