# Cloudflare setup

This application uses only Cloudflare Workers, D1, and R2.

## Create resources

1. Create a D1 database, such as \`website-data\`.
2. Create an R2 bucket, such as \`website-media\`.
3. In Worker **website** > **Settings** > **Bindings**, add:
   - D1 binding: \`DB\`
   - R2 binding: \`BUCKET\`
4. Add a Worker secret named \`SETUP_KEY\`. Use a long random value.

## Create database tables

Open your D1 database > **Console** and run:

\`migrations/0001_initial_schema.sql\`

## Deploy and create admin

Keep Workers Builds connected to \`main\`. After deployment, open:

\`https://YOUR-WORKER-DOMAIN/admin/setup.html\`

Enter the \`SETUP_KEY\`, email, username, and a password of at least 12 characters. This works only while no administrator exists. Then sign in at \`/admin/login.html\`.

## Notes

- Do not add Firebase settings or credentials.
- R2 stores uploads through the \`BUCKET\` binding.
- D1 stores catalog data through the \`DB\` binding.
- Admin authentication is enforced by the Worker.
