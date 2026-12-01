const { createStrapi, compileStrapi } = require("@strapi/strapi");

const slides = [
  {
    tab_label: "Signature burgers",
    eyebrow: "Built for the first bite",
    headline: "Juicy. Saucy. Impossible to ignore.",
    body: "Smashed-to-order patties, toasted buns, and signature sauces stacked into a burger worth remembering.",
    media_url: "https://images.unsplash.com/photo-1568901346375-23c9450c58cd?auto=format&fit=crop&w=1400&q=88",
    button_label: "Explore burgers",
    button_link: "/menu",
    accent: "amber",
    layout: "media-left",
    autoplay_seconds: 7,
    pause_on_hover: true,
    sort_order: 1,
  },
  {
    tab_label: "Combos & deals",
    eyebrow: "More flavor, together",
    headline: "Big appetite? Get the full spread.",
    body: "Pair crowd-favorite burgers and loaded sides in combos designed for maximum satisfaction.",
    media_url: "https://images.unsplash.com/photo-1573080496219-bb080dd4f877?auto=format&fit=crop&w=1400&q=88",
    button_label: "View combo deals",
    button_link: "/menu",
    accent: "pink",
    layout: "media-right",
    autoplay_seconds: 7,
    pause_on_hover: true,
    sort_order: 2,
  },
  {
    tab_label: "Shakes & drinks",
    eyebrow: "The coolest finish",
    headline: "Turn every bite into a celebration.",
    body: "Creamy shakes and ice-cold drinks bring the perfect sweet finish to your meal.",
    media_url: "https://images.unsplash.com/photo-1579954115545-a95591f28bfc?auto=format&fit=crop&w=1400&q=88",
    button_label: "Browse drinks",
    button_link: "/menu",
    accent: "sky",
    layout: "media-left",
    autoplay_seconds: 7,
    pause_on_hover: true,
    sort_order: 3,
  },
];

async function seedShowcase() {
  const restaurantId = process.env.SEED_MENU_RESTAURANT_ID
    || "11111111-1111-4111-8111-111111111111";
  const appContext = await compileStrapi();
  const strapi = createStrapi(appContext);

  try {
    await strapi.load();
    const databaseClient = strapi.config.get("database.connection.client");
    if (process.env.NODE_ENV === "production" || databaseClient !== "sqlite") {
      throw new Error("Showcase seeding is restricted to local SQLite development.");
    }

    const service = strapi.documents("api::showcase-slide.showcase-slide");
    let created = 0;
    for (const slide of slides) {
      const existing = await service.findMany({
        filters: {
          tab_label: { $eq: slide.tab_label },
          restaurant_id: { $eq: restaurantId },
        },
        status: "published",
        fields: ["documentId"],
        limit: 1,
      });
      if (existing.length) continue;

      await service.create({
        data: { ...slide, restaurant_id: restaurantId, is_active: true },
        status: "published",
      });
      created += 1;
    }
    console.log(`Created ${created} showcase slides; existing slides were preserved.`);
  } finally {
    await strapi.destroy();
  }
}

seedShowcase().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
