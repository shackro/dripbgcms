import type { Schema, Struct } from '@strapi/strapi';

export interface MenuChecklistItem extends Struct.ComponentSchema {
  collectionName: 'components_menu_checklist_items';
  info: {
    displayName: 'Checklist Item';
  };
  attributes: {
    label: Schema.Attribute.String;
  };
}

declare module '@strapi/strapi' {
  export namespace Public {
    export interface ComponentSchemas {
      'menu.checklist-item': MenuChecklistItem;
    }
  }
}
