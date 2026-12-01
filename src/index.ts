import type { Core } from "@strapi/strapi";
import { getManagerRestaurantId } from "./utils/get-manager-restaurant";

export default {
  register(/* { strapi }: { strapi: Core.Strapi } */) {},

  async bootstrap({ strapi }: { strapi: Core.Strapi }) {
    const publicRole = await strapi.db
      .query("plugin::users-permissions.role")
      .findOne({
        where: { type: "public" },
        populate: ["permissions"],
      });

    if (!publicRole) {
      throw new Error("Strapi Public role is missing; public menu reads cannot be configured.");
    }

    const publicMenuActions = [
      "api::category.category.find",
      "api::category.category.findOne",
      "api::menu-item.menu-item.find",
      "api::menu-item.menu-item.findOne",
    ];
    const grantedActions = new Set<string>(
      publicRole.permissions.map((permission: { action: string }) => permission.action),
    );

    for (const action of publicMenuActions) {
      if (grantedActions.has(action)) continue;
      await strapi.db.query("plugin::users-permissions.permission").create({
        data: { action, role: publicRole.id },
      });
    }

    await strapi.admin.services.permission.conditionProvider.register({
      displayName: "Same restaurant as manager",
      name: "same-restaurant",
      plugin: "admin",
      async handler(user: { email: string }) {
        const restaurantId = await getManagerRestaurantId(strapi, user.email);
        const assignment = await strapi.db
          .query("api::manager-assignment.manager-assignment")
          .findOne({ where: { admin_email: user.email } });

        if (!assignment) {
          return { restaurant_id: "__no_restaurant_assigned__" };
        }

        return { restaurant_id: restaurantId ?? "__no_restaurant_assigned__" };
      },
    });
  },
};
