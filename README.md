# Restaurant Menu CMS

Strapi 5 CMS for the WhatsApp-integrated restaurant menu PWA. This service owns menu content and homepage showcase slides — categories, dishes, addons, images, and showcase media. Orders, customers, and loyalty live in a separate Express + Supabase backend (`restaurant-engine`); the two systems don't share a database.

**Live URL:** `https://dripbgcms.onrender.com`
**API reference for consumers of this service:** see the separately shared CMS API docs (covers `populate`, filtering by `restaurant_id`, response shapes, image formats).

---

## Content types

- **Category** — `name`, `icon_emoji`, `sort_order`, `restaurant_id`. Has many Menu Items (`menu_items`).
- **Menu Item** — `name`, `description`, `price`, `image` (primary photo), `gallery` (up to three photos shown to customers), `is_available`, `status_badge` (enum: `best_seller` / `chefs_choice` / `none`), `spice_level` (enum: `mild` / `medium` / `hot`), `is_halal` / `is_vegetarian` / `is_vegan` (booleans), `restaurant_id`, `category` (relation), `inclusions` (repeatable `Checklist Item` component — free bundled items like "Fries"), `suggested_addons` (many-to-many self-relation — priced upsell items for the "People also order" tray).
- **Showcase Slide** — homepage hero content exposed at `/api/showcase-slides`, including tab label, headline, media, CTA, restaurant, active state, and sort order.
- **Manager Assignment** — `admin_email`, `restaurant_id`. Not customer-facing; internal mapping table used by the permission system below.

**Multi-restaurant model:** this CMS serves multiple restaurants from one instance. There is no native cross-database relation to the Supabase `restaurants` table — `restaurant_id` is a plain text field storing that UUID, validated only by application logic (lifecycle hooks), not a real foreign key.

**Menu scope:** one shared menu per restaurant across all its branches — not per-branch.

---

## Per-restaurant admin scoping

Restaurant staff log into this CMS's own admin panel and should only see/edit their own restaurant's content. Since Strapi's admin panel doesn't support row-level permissions natively, and its internal admin user model isn't safely extensible, this is built from three pieces working together:

1. **A custom RBAC condition** (`same-restaurant`, registered in `src/index.ts` bootstrap) — looks up the logged-in admin's email in `Manager Assignment` to find their `restaurant_id`, and restricts what the `Restaurant Manager` role can see/act on in the Content Manager to matching rows only.
2. **Lifecycle hooks** (`src/api/category/content-types/category/lifecycles.ts` and the equivalent for `menu-item`) — force-overwrite `restaurant_id` on create, server-side, based on the same lookup. This holds even if someone bypasses the UI and hits the API directly with a spoofed value. Super Admins (no `Manager Assignment` row) are unaffected — their input is trusted as-is.
3. **Field-level permissions** — `restaurant_id` is hidden from the `Restaurant Manager` role entirely on create/update, since it's set automatically and showing it would just be confusing.

**Shared logic** for the email → restaurant_id lookup lives in `src/utils/get-manager-restaurant.ts`, used by both the condition and both lifecycle hooks — update it in one place if the lookup logic ever changes.

### Onboarding a new restaurant's manager

This is currently a manual, three-part process:

1. **Settings → Administration Panel → Users → Invite** — create their admin login, assign the `Restaurant Manager` role.
2. **Content Manager → Manager Assignment → Create new entry** — `admin_email` matching their login exactly, `restaurant_id` set to their restaurant's Supabase UUID.
3. They log in and only see their own restaurant's `Category` / `Menu Item` entries from that point on.

Your own team continues using the default Super Admin role, which is unaffected by any of the above and sees everything.

---

## Media storage

Production uploads go to **Cloudinary**, configured in `config/plugins.ts`. Local development uses Strapi's local upload provider when Cloudinary credentials are not configured, so menu photos can be tested without production credentials. Local uploaded files live in `public/uploads`; production needs Cloudinary because hosts such as Render don't persist local files across redeploys. `config/middlewares.ts` also allowlists `res.cloudinary.com` in the Content Security Policy so hosted images display in the admin panel and elsewhere.

### Repairing migrated production menu images

The menu image importer defaults to a read-only dry run in production. Set
`CLOUDINARY_NAME`, `CLOUDINARY_KEY`, and `CLOUDINARY_SECRET` on the CMS Render
service, deploy the importer, and run `npm run seed:menu-images` from the CMS
Render Shell to review the plan. To apply it, run
`CONFIRM_PRODUCTION_MEDIA_IMPORT=YES npm run seed:menu-images`. The repair
reuses the official catalog's available product photos, replaces stale local
media links with verified Cloudinary uploads, and leaves products without a
source photo unchanged.

---

## Environment variables

| Variable                                                   | Purpose                                                                                           |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                                 | Set to `production` in deployment — switches to the Postgres config below instead of local SQLite |
| `DATABASE_URL`                                             | Postgres connection string (Neon in production — see note below)                                  |
| `HOST`                                                     | `0.0.0.0` in deployment, so the app is reachable inside its container                             |
| `CORS_ORIGINS`                                             | Comma-separated frontend origins allowed to call the CMS; defaults to localhost Vite origins      |
| `APP_KEYS`                                                 | Two comma-separated random values — signs admin session cookies                                   |
| `API_TOKEN_SALT`                                           | Secures generated API tokens                                                                      |
| `ADMIN_JWT_SECRET`                                         | Secures admin panel login sessions                                                                |
| `TRANSFER_TOKEN_SALT`                                      | Used by Strapi's data transfer feature                                                            |
| `JWT_SECRET`                                               | Used by the Users & Permissions plugin (separate from `ADMIN_JWT_SECRET`)                         |
| `ENCRYPTION_KEY`                                           | Encrypts sensitive values Strapi stores internally                                                |
| `CLOUDINARY_NAME` / `CLOUDINARY_KEY` / `CLOUDINARY_SECRET` | Cloudinary credentials for media uploads                                                          |

All secret values were generated fresh for production — not reused from local `.env`, so a leaked local file can't compromise the live admin panel.

**Why Neon, not Render's own Postgres:** Render's free-tier databases expire and are deleted 30 days after creation. Neon's free tier doesn't expire, so the database survives independently of whatever we do with the Render web service itself.

---

## Local development

```bash
npm ci
HOST=127.0.0.1 npm run develop
```

The host override keeps the development server on this computer only. Runs against local SQLite by default (`config/database.ts`). To use Supabase Postgres for development, copy `.env.example` to `.env`, set `DATABASE_CLIENT=postgres`, and set `DATABASE_URL` to the connection string for a **dedicated development Supabase project**. Keep `DATABASE_SSL=true` and `DATABASE_SSL_REJECT_UNAUTHORIZED=true`; use a direct or session-pooler connection, not the transaction pooler. URL-encode special characters in the database password.

Strapi applies content-type schema changes to the configured database when it starts. Never point local development at production. Schema changes (new fields, content types) are code, tracked in Git, and deploy automatically. Content (actual categories/menu items you create) lives in the database only and does **not** transfer between local and production automatically.

For phone debugging over the LAN, replace `<LAN_IP>` with this computer's LAN address and allow the Vite origin explicitly:

```bash
CORS_ORIGINS="http://localhost:5173,http://127.0.0.1:5173,http://<LAN_IP>:5173" HOST=0.0.0.0 PORT=1337 npm run develop
```

Set `VITE_STRAPI_URL=http://<LAN_IP>:1337` in the frontend's ignored `.env.development.local`. The engine should use `CMS_API_URL=http://127.0.0.1:1337/api`; keep its Strapi token on the engine, never in frontend variables.

The `.env` file contains secrets and is ignored by Git. Do not commit it or share the connection string. The example secret values are placeholders for local-only development; replace them with generated values before using an internet-accessible environment.

## Deployment

Hosted on **Render** (persistent Node process — Strapi doesn't run well on serverless platforms like Vercel due to its filesystem and long-running-process requirements). Auto-deploys on every push to `main`. Build command: `npm install && npm run build`; start command: `npm run start`.

The repository also includes a Render Blueprint (`render.yaml`). To create a
new service from it, configure the secrets listed as **sync false** in the
Render dashboard: `DATABASE_URL` for this CMS alone, `CORS_ORIGINS`,
`CLOUDINARY_NAME`, `CLOUDINARY_KEY`, `CLOUDINARY_SECRET`, and the Strapi
signing secrets. If reusing the existing production CMS database, copy the
existing service's `APP_KEYS`, `API_TOKEN_SALT`, `ADMIN_JWT_SECRET`,
`TRANSFER_TOKEN_SALT`, `JWT_SECRET`, and `ENCRYPTION_KEY` values exactly;
changing them can invalidate existing API tokens or stored encrypted values.
For a genuinely new CMS/database, generate fresh unique values and save them
securely. Keep `DATABASE_SSL_REJECT_UNAUTHORIZED` enabled for hosted
PostgreSQL. Do not reuse the operations-engine database or commit production
`.env` files.

**Known limitation:** currently on Render's free tier, which spins down after inactivity — the first request after idle time may take several seconds. Accepted for now during frontend integration testing; revisit before onboarding real restaurant traffic.

---

## Public API

`find` / `findOne` are enabled for the `Public` role on both `Category` and `Menu Item` — no authentication required to read published content. Nothing else (`create`/`update`/`delete`) is public. Consumers must filter by `restaurant_id` and use `populate` to include relations/components — see the separate API reference doc for details and examples.

The Strapi bootstrap enforces those four read-only permissions idempotently.
For local development, `npm run seed:menu` adds missing menu categories and
items from the shared frontend menu data without replacing existing CMS entries.
It aligns them with the local engine restaurant ID by default; set
`SEED_MENU_RESTAURANT_ID` only when intentionally targeting another local
restaurant. The script refuses to run outside local SQLite development.

To sync the live Drip Burgers online catalog, run `npm run seed:online-menu`.
This fetches the public storefront at `https://dripburgers.africa.restaurant/`
and syncs its Mombasa Road menu, including current base prices in KES and
classic-burger meal options. It is restricted to local SQLite development and
uses the local engine restaurant ID by default. Existing matching records are
updated; items and categories no longer present in that catalog are
unpublished, not deleted. Confirm branch availability and prices with the
restaurant before presenting them as final or using them for real orders.

To attach the catalog's available product photos to matching local menu items,
run `npm run seed:menu-images`. It stores each source photo in Strapi Media
Library and links it to both the primary `image` and multi-image `gallery`
fields. The source catalog has one photo for some products and no photo for
others; this command does not invent or duplicate missing product photography.
Managers can add further distinct photos to `gallery` in Content Manager.
Like the menu sync, image seeding is restricted to local SQLite development.

---

## Further Strapi reference

- [Strapi documentation](https://docs.strapi.io)
- [Strapi CLI reference](https://docs.strapi.io/dev-docs/cli)
