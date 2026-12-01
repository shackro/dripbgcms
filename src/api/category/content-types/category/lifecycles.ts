import { getManagerRestaurantId } from "../../../../utils/get-manager-restaurant";

export default {
  async beforeCreate(event: any) {
    const ctx = strapi.requestContext.get();
    const email = ctx?.state?.user?.email;

    const restaurantId = await getManagerRestaurantId(strapi, email);
    if (restaurantId) {
      event.params.data.restaurant_id = restaurantId;
    }
  },
};
