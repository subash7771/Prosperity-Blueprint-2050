# Website Development

This repository uses React, React Router, Vite, and a Node.js/Express API server. The Nepal Prosperity Blueprint's existing frontend is preserved as an incremental migration layer while its section URLs are handled by React Router.

## Requirements

- Node.js 22.13 or newer
- npm

## Start developing

```bash
npm install
cp .env.example .env
npm run dev
```

In a second terminal, start the API server:

```bash
npm run dev:server
```

Keep both terminals running. If Vite reports `ECONNREFUSED 127.0.0.1:3000`, start the API server with `npm run dev:server` and check its output for errors.

Open the Vite URL shown in the first terminal (normally <http://127.0.0.1:5173>). The Vite server proxies API and authentication requests to Express on port 3000.

Run `npm run build` before `npm start` to build the frontend into `dist/`; the Express server serves that production build. The Express server commands load `.env` automatically when it exists.

## Manual editing map

| File or folder | Purpose |
| --- | --- |
| `src/` | React Router application and migration wrapper for the current site |
| `index.html` | Vite entry page |
| `public/legacy-site.html` | Existing website markup and content, retained during the incremental migration |
| `vite.config.mjs` | Vite development server and Express API proxy |
| `auth.js` | Account, login, profile, and OAuth browser behavior |
| `report.js` | Shared complaint form submission behavior |
| `locations.json` | Bilingual district and local-unit reference list for the blueprint dialog |
| `locations-LICENSE.txt` | License for the local geographic reference data |
| `backend/server.js` | Express routes, static-file delivery, databases, feeds, and APIs |
| `images/` | Local website images |
| `.env.example` | Copyable environment-variable reference |
| `data/` | Local SQLite data; ignored except for `.gitkeep` |
| `package.json` | Node version, dependencies, and development commands |

Keep `public/legacy-site.html`, `auth.js`, `report.js`, `locations.json`, `locations-LICENSE.txt`, the `images/` directory, and the backend files together unless their paths are also updated in `backend/server.js`.

Nijiloot information, social contacts, and the report form are available in a homepage dialog. Older `/links` URLs redirect to the Nijiloot section. The form submits through `/api/reports`.

The Sectors dropdown and agriculture section link to `/organic-farm-blueprint.html`, a standalone illustrative farm plan. Its crop, bio-input and financial assumptions require local verification; inquiries use WhatsApp rather than an online submission form.

The homepage blueprint introduction opens a bilingual plan dialog with proposed project templates for ten areas and a local implementation process. These are planning proposals, not approved projects or fixed budgets.

For a selected district and local unit, the dialog identifies leadership roles but leaves names and individual compensation unverified. Its budget comparison uses temporary user-entered figures for the same local unit and fiscal year; no amounts are stored or presented as official data.

The dialog's district and local-unit reference is derived from [Nepal Data](https://github.com/code-geek/nepal_data/tree/c1c1ad6f8c2b0316c78652738353dd19a5f2052c) (MIT license; see `locations-LICENSE.txt`). Designated areas were excluded, leaving 77 districts and 753 local units. This 2022 snapshot requires verification against current official records. It does not contain a complete verified list of settlement names; the site's approximately 35,000 figure is an estimate, not an inventory.

## Reuse for another website

1. Replace the title, metadata, navigation, sections, and language content in the React app and migrate sections out of `public/legacy-site.html`.
2. Replace files in `images/` and update their URLs.
3. Rename the package, description, and branding in `package.json`.
4. Remove features and API routes that the new website does not need.
5. Update deployment settings in `.hostinger/site.json` or remove that file for another hosting provider.
6. Review all `.gov.np`, Nepal news, email, OAuth, and domain-specific values before publishing.
7. Run `npm run build` before serving or deploying.

Do not place passwords, API keys, OAuth secrets, or production database credentials in HTML, JavaScript, or committed files. Put them in `.env`, which is ignored by Git.

## Commands

```bash
npm run dev         # Vite frontend development server
npm run dev:server  # Express API with backend watching
npm start           # serve the production build and API
npm run build       # validate and build the frontend
npm run check  # syntax and basic structure validation
npm test       # same validation used by automation
```

## Environment

The local defaults are:

- `HOST=127.0.0.1`
- `PORT=3000`
- local SQLite storage under `data/`

OAuth, email, and MySQL are optional. Accounts use SQLite; reports use SQLite when MySQL is not configured. Public chat posting requires MySQL.

For public deployment, set:

- `NODE_ENV=production`
- `HOST=0.0.0.0` when required by the host
- `PUBLIC_BASE_URL` to the canonical HTTPS URL
- `DATA_DIR` to a persistent writable folder when using SQLite
- the provider-specific email, OAuth, and database secrets you actually use

## Deployment checks

1. Run `npm ci`.
2. Run `npm run build`.
3. Set production environment variables on the host.
4. Start with `npm start`.
5. Check `GET /api/health`.
6. Verify the home page, mobile layout, forms, links, and all enabled OAuth callbacks on the deployed domain.

## GitHub Actions CI and Hostinger CD

The workflow in `.github/workflows/ci.yml` runs `npm ci`, `npm test`, and `npm run build` on every push, pull request targeting `main`, or manual dispatch. It uses the Node.js version in `.nvmrc` and needs no repository secrets.

For continuous deployment, [connect the GitHub repository to the existing Node.js website in Hostinger hPanel](https://docs.hostinger.com/node.js/git-deployments) and select the `main` branch. Set the build command to `npm run build`, the start command to `npm start`, and Node.js to version 22. Hostinger then installs dependencies, builds, and restarts the app on each push to `main`.

To keep failed changes from reaching production, configure GitHub branch protection for `main` and require the workflow's **Test and build** check before merging pull requests (select the exact check name shown by GitHub). Store production environment variables in Hostinger hPanel, not GitHub Actions.
