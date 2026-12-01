const { createStrapi, compileStrapi } = require("@strapi/strapi");
const {
  DEFAULT_RESTAURANT_ID,
  loadOnlineCatalog,
  normalizeName,
} = require("./online-menu-source.cjs");

function categoryIcon(name) {
  if (/burger/i.test(name)) return "🍔";
  if (/chicken|wing/i.test(name)) return "🍗";
  if (/fries|side/i.test(name)) return "🍟";
  if (/shake/i.test(name)) return "🥤";
  if (/drink|soda|minute maid|water/i.test(name)) return "🥤";
  if (/coffee|hot drink/i.test(name)) return "☕";
  if (/waffle/i.test(name)) return "🧇";
  if (/sauce/i.test(name)) return "🥣";
  return "🍽️";
}

function menuStation(categoryName) {
  return /shake|drink|soda|minute maid|water|coffee/i.test(categoryName)
    ? "cold_bar"
    : "grill";
}

function descriptionWithOptions(product) {
  const description = product.description?.trim() || "";
  const mealModifier = (product.modifiers || []).find(
    (modifier) => modifier.title?.value?.trim().toLowerCase() === "make it a meal",
  );
  const options = (mealModifier?.options || []).filter(
    (option) => typeof option.title === "string" && option.title.trim(),
  );
  if (!options.length) return description;

  const prices = [...new Set(options.map((option) => Number(option.option_price?.price))
    .filter(Number.isFinite))];
  const priceText = prices.length === 1
    ? ` (+KES ${prices[0]})`
    : ` (prices vary: ${prices.map((price) => `KES ${price}`).join(" / ")})`;
  const optionText = `${mealModifier.title.value}: ${options.map((option) => option.title.trim()).join("; ")}${priceText}.`;
  return [description, optionText].filter(Boolean).join("\n\n");
}

async function seedOnlineMenu() {
  const catalog = await loadOnlineCatalog();
  const menuCategories = catalog.categories.map((category, index) => ({
    ...category,
    sort_order: index + 1,
    icon_emoji: categoryIcon(category.name),
  }));
  const restaurantId = process.env.SEED_MENU_RESTAURANT_ID || DEFAULT_RESTAURANT_ID;
  const appContext = await compileStrapi();
  const strapi = createStrapi(appContext);

  try {
    await strapi.load();

    const databaseClient = strapi.config.get("database.connection.client");
    if (process.env.NODE_ENV === "production" || databaseClient !== "sqlite") {
      throw new Error("Online menu seeding is restricted to local SQLite development.");
    }

    const categoryService = strapi.documents("api::category.category");
    const itemService = strapi.documents("api::menu-item.menu-item");
    const existingCategories = await categoryService.findMany({
      filters: { restaurant_id: { $eq: restaurantId } },
      status: "published",
      fields: ["documentId", "name"],
      limit: 1000,
    });
    const existingItems = await itemService.findMany({
      filters: { restaurant_id: { $eq: restaurantId } },
      status: "published",
      fields: ["documentId", "name"],
      limit: 1000,
    });
    const categoriesByName = new Map();
    const itemsByName = new Map();
    for (const category of existingCategories) {
      const key = normalizeName(category.name || "");
      const matches = categoriesByName.get(key) || [];
      matches.push(category);
      categoriesByName.set(key, matches);
    }
    for (const item of existingItems) {
      const key = normalizeName(item.name || "");
      const matches = itemsByName.get(key) || [];
      matches.push(item);
      itemsByName.set(key, matches);
    }

    const categoryDocuments = new Map();
    let createdCategories = 0;
    let updatedCategories = 0;
    for (const category of catalog.categories) {
      const key = normalizeName(category.name);
      const matches = categoriesByName.get(key) || [];
      const existing = matches.shift();
      const data = {
        name: category.name,
        icon_emoji: category.icon_emoji,
        sort_order: category.sort_order,
        restaurant_id: restaurantId,
      };
      const document = existing
        ? await categoryService.update({
          documentId: existing.documentId,
          data,
          status: "published",
        })
        : await categoryService.create({ data, status: "published" });
      if (existing) updatedCategories += 1;
      else createdCategories += 1;
      categoryDocuments.set(key, document.documentId);
      categoriesByName.set(key, matches);
    }

    let createdItems = 0;
    let updatedItems = 0;
    for (const product of catalog.products) {
      const key = normalizeName(product.name);
      const matches = itemsByName.get(key) || [];
      const existing = matches.shift();
      const categoryDocumentId = categoryDocuments.get(normalizeName(product.category));
      const data = {
        name: product.name.trim(),
        description: descriptionWithOptions(product),
        price: Number(product.prices.price),
        is_available: product.status !== 0,
        status_badge: "none",
        spice_level: null,
        is_halal: null,
        is_vegetarian: null,
        is_vegan: null,
        station: menuStation(product.category),
        restaurant_id: restaurantId,
        category: { connect: [categoryDocumentId] },
      };
      if (existing) {
        await itemService.update({
          documentId: existing.documentId,
          data,
          status: "published",
        });
        updatedItems += 1;
      } else {
        await itemService.create({ data, status: "published" });
        createdItems += 1;
      }

      for (const duplicate of matches) {
        await itemService.unpublish({ documentId: duplicate.documentId });
      }
      itemsByName.set(key, matches);
    }

    let unpublishedItems = 0;
    for (const [key, items] of itemsByName) {
      for (const item of items) {
        await itemService.unpublish({ documentId: item.documentId });
        unpublishedItems += 1;
      }
      itemsByName.set(key, []);
    }

    let unpublishedCategories = 0;
    for (const [key, categories] of categoriesByName) {
      for (const category of categories) {
        await categoryService.unpublish({ documentId: category.documentId });
        unpublishedCategories += 1;
      }
      categoriesByName.set(key, []);
    }

    console.log(
      `Online menu sync complete for ${catalog.store.name} (${catalog.store.address}): `
      + `${catalog.categories.length} categories, ${catalog.products.length} KES-priced items; `
      + `${createdCategories} categories and ${createdItems} items added, `
      + `${updatedCategories} categories and ${updatedItems} items updated, `
      + `${unpublishedItems} old items and ${unpublishedCategories} old categories unpublished.`,
    );
  } finally {
    await strapi.destroy();
  }
}

if (require.main === module) {
  seedOnlineMenu().catch((error) => {
    console.error("Could not sync the local menu from Drip Burgers online catalog:", error);
    process.exitCode = 1;
  });
}
