const { createStrapi, compileStrapi } = require("@strapi/strapi");

async function seedMenu() {
  const { categories, menuItems } = await import("../../Digmenu_1.2/src/lib/mockData.js");
  const sourceRestaurantId = categories[0]?.restaurant_id;
  const restaurantId = process.env.SEED_MENU_RESTAURANT_ID
    || "11111111-1111-4111-8111-111111111111";
  if (!sourceRestaurantId || categories.some((category) => category.restaurant_id !== sourceRestaurantId)) {
    throw new Error("The menu seed must contain categories for exactly one restaurant.");
  }

  const appContext = await compileStrapi();
  const strapi = createStrapi(appContext);

  try {
    await strapi.load();

    const databaseClient = strapi.config.get("database.connection.client");
    if (process.env.NODE_ENV === "production" || databaseClient !== "sqlite") {
      throw new Error("Menu seeding is restricted to local SQLite development.");
    }

    const categoryDocuments = new Map();
    let createdCategories = 0;
    let migratedCategories = 0;
    for (const category of categories) {
      const categoryService = strapi.documents("api::category.category");
      const existing = await categoryService.findMany({
        filters: { name: { $eq: category.name }, restaurant_id: { $eq: restaurantId } },
        status: "published",
        fields: ["documentId"],
        limit: 1,
      });
      let document = existing[0];
      let migrated = false;
      if (!document && sourceRestaurantId !== restaurantId) {
        const source = await categoryService.findMany({
          filters: { name: { $eq: category.name }, restaurant_id: { $eq: sourceRestaurantId } },
          status: "published",
          fields: ["documentId"],
          limit: 1,
        });
        if (source[0]) {
          document = await categoryService.update({
            documentId: source[0].documentId,
            data: { restaurant_id: restaurantId },
            status: "published",
          });
          migratedCategories += 1;
          migrated = true;
        }
      }
      if (!document) {
        document = await categoryService.create({
          data: {
            name: category.name,
            icon_emoji: category.icon_emoji,
            sort_order: category.sort_order,
            restaurant_id: restaurantId,
          },
          status: "published",
        });
      }
      if (!existing.length && !migrated) createdCategories += 1;
      categoryDocuments.set(category.name, document.documentId);
    }

    let createdItems = 0;
    let migratedItems = 0;
    for (const item of menuItems) {
      const itemService = strapi.documents("api::menu-item.menu-item");
      const existing = await itemService.findMany({
        filters: { name: { $eq: item.name }, restaurant_id: { $eq: restaurantId } },
        status: "published",
        fields: ["documentId"],
        limit: 1,
      });
      if (existing.length) continue;

      const source = sourceRestaurantId === restaurantId ? [] : await itemService.findMany({
        filters: { name: { $eq: item.name }, restaurant_id: { $eq: sourceRestaurantId } },
        status: "published",
        fields: ["documentId"],
        limit: 1,
      });
      if (source[0]) {
        await itemService.update({
          documentId: source[0].documentId,
          data: { restaurant_id: restaurantId },
          status: "published",
        });
        migratedItems += 1;
        continue;
      }

      const categoryDocumentId = categoryDocuments.get(item.category.name);
      if (!categoryDocumentId) {
        throw new Error(`No CMS category was created for ${item.category.name}.`);
      }

      await itemService.create({
        data: {
          name: item.name,
          description: item.description,
          price: item.price,
          is_available: item.is_available,
          status_badge: item.status_badge || "none",
          spice_level: item.spice_level,
          is_halal: item.is_halal,
          is_vegetarian: item.is_vegetarian,
          is_vegan: item.is_vegan,
          restaurant_id: restaurantId,
          category: { connect: [categoryDocumentId] },
          inclusions: item.inclusions,
        },
        status: "published",
      });
      createdItems += 1;
    }

    console.log(
      `Menu seed complete: ${createdCategories} categories and ${createdItems} items added; `
      + `${migratedCategories} categories and ${migratedItems} items aligned to the local engine restaurant.`,
    );
  } finally {
    await strapi.destroy();
  }
}

seedMenu().catch((error) => {
  console.error("Could not seed local menu:", error);
  process.exitCode = 1;
});
