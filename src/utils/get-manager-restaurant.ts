import type { Core } from "@strapi/strapi";

export async function getManagerRestaurantId(
  strapi: Core.Strapi,
  email: string | undefined,
): Promise<string | null> {
  if (!email) return null;

  const assignment = await strapi.db
    .query("api::manager-assignment.manager-assignment")
    .findOne({ where: { admin_email: email } });

  return assignment ? assignment.restaurant_id : null;
}
