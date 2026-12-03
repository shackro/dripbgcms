export default ({ env }: { env: (key: string, defaultValue?: string) => string }) => ({
  connection: {
    client: "postgres",
    connection: {
      connectionString: env("DATABASE_URL"),
      schema: env("DATABASE_SCHEMA", "restaurant_cms"),
      ssl: {
        rejectUnauthorized: env("DATABASE_SSL_REJECT_UNAUTHORIZED", "true").toLowerCase() !== "false",
      },
    },
    debug: false,
  },
});
