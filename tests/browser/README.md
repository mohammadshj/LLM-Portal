Run `streaming.cjs` from a **disposable local Compose test stack** with the current backend, frontend and migrations. The scenario temporarily switches the global comparison setting off and on and restores its previous value during teardown. It checks single selection, reading old replies and editing an earlier comparison with one model. It creates a temporary ordinary user and three visible models, then removes them. It uses the actual API, database, Nginx, Chromium and CSRF-protected web session. The mock OpenAI-compatible service runs on loopback port 11983 inside the backend container. Set `LLM_DISCOVERY_LOCAL_ORIGINS=http://127.0.0.1:11983` for the disposable backend before starting it. The runner controls when each model finishes and checks that stopping a conversation closes its upstream socket. It gates final text until the page has rendered two reasoning deltas, then checks the selected effort, the stored trace after reload, and the mobile layout in both themes. No provider key is needed.

Install Playwright outside the application and run the test with its Chromium or an installed system Chromium.

```sh
npm install --prefix /tmp/portal-browser playwright
NODE_PATH=/tmp/portal-browser/node_modules CHROMIUM_BIN=/usr/bin/chromium node tests/browser/streaming.cjs
```

Set `PORTAL_TEST_URL` if the local frontend uses a port other than 8080. Compose commands run in the project root and honor `COMPOSE_PROJECT_NAME`, `COMPOSE_FILE` and the Docker CLI configuration. HTTP proxies in the test backend should bypass loopback.

The workspace checks exercise one, two and three models, model search and thinking settings, keyboard submission, draft preparation after Stop, history search/rename/delete, safe Markdown and highlighted code copy. The runner verifies that typing sends no estimate requests, stopping one comparison model preserves its siblings, and a regenerated answer is stored in a new revision. Pins, response feedback, the personal spending report, and the Markdown download use the authenticated application. Chromium checks document overflow at 320, 360, 390, 640, 768, 1024, 1440 and 1920 CSS pixels in both themes. A gated long response checks that reading older messages suspends auto-scroll. To capture test views, set `PORTAL_SCREENSHOTS` to an existing output directory outside the repository.

The runner also syncs the loopback HTTP model catalog using an exact, test-process-only local origin, enables the two new models and reloads the SPA. It checks that an unknown model exposes no effort selector and that the catalog's explicit `xhigh` value reaches the upstream chat request.

The revision scenario edits the first turn of a three-model chat and switches between branches before and after a reload. It checks the inherited model settings, restores a follow-up turn and verifies that browsing makes no additional provider calls. It also checks an incomplete streamed formula, a completed KaTeX fraction, literal code, Persian text direction and local horizontal scrolling for a long formula at 320 px in both themes.

## API gateway

For the gateway scenario see [the isolated test setup](../../docs/api-deployment.md#tests). Run `node tests/browser/gateway.cjs` with the four disposable provider test account variables, `PORTAL_TEST_URL` (without a trailing slash), and an enabled gateway. The member should have no keys and one authorized free text model. The test persists key history. Set `PORTAL_TEST_MOCK=1` **only** with the loopback mock as the sole eligible model. This sends a streaming completion. Set `PORTAL_TEST_EXPIRED=1` to also assert an existing expired key in the first admin page.

## Shared Select

Run the standalone form and keyboard checks against the frontend Vite dev server with the same Playwright installation. They use a local test page and need no backend or credentials.

```sh
PORTAL_TEST_URL=http://127.0.0.1:5173 node tests/browser/select.cjs
```

## Provider management and model selector

Use an isolated, migrated PostgreSQL database with an active staff superuser and an ordinary user. The test creates a connection and grants access to the ordinary user. Discard the database after testing. Run the Django ASGI server and the Playwright runner in the **same network namespace** so the fixture on 127.0.0.1 is reachable. For Vite on port 5173 and the backend on port 8000, set these backend variables in addition to the usual development environment.

```sh
export LLM_DISCOVERY_LOCAL_ORIGINS=http://127.0.0.1:11982,http://127.0.0.1:11983
export LLM_DISCOVERY_REGISTRY_OFFLINE=true
export CSRF_TRUSTED_ORIGINS=http://127.0.0.1:5173
export LLM_CREDENTIAL_KEYS="$(python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())')"
```

Set `PROVIDER_TEST_ADMIN`, `PROVIDER_TEST_PASSWORD`, `PROVIDER_TEST_MEMBER` and `PROVIDER_TEST_MEMBER_PASSWORD` in the test runner environment. Use disposable credentials. Use the same Playwright installation as above.

```sh
export NODE_PATH=/tmp/portal-browser/node_modules CHROMIUM_BIN=/usr/bin/chromium
export PORTAL_TEST_URL=http://127.0.0.1:5173
node tests/browser/providers.cjs
```

The test checks the NVIDIA preset, replaces its URL with a synthetic HTTP fixture, checks invalid credentials, preview, icons, loading and empty states, filters, tooltips, consent for an embedding request, publication, account access, repeated sync, sign-in as a member, keyboard selection and responsive layout. It uses no real provider credentials. The optional `PORTAL_SCREENSHOTS` directory receives four PNG files. Set `PORTAL_TEST_LOCAL=1` for `streaming.cjs` only when the local Python environment and backend share the same disposable database and the admin static files are served.

## Unified management

Use the disposable database, Playwright and four account variables from the provider scenario. Run `python manage.py seed_demo` in the backend first. Ensure the superuser and member can sign in. Use the same host and port for the SPA, Django admin, static files and API through a proxy. The management test creates a group and an account, grants credit, changes a demo model tariff and toggles the comparison setting. It restores the comparison setting on successful completion. Discard the test database afterwards.

```sh
node tests/browser/admin.cjs
```

The test checks the draft across navigation, group access, ledger and transaction detail, edits, reloads, route guards, mobile navigation, desktop and narrow widths, theme, LTR layout and logout. The optional screenshot directory must already exist. Run `node tests/browser/catalog.cjs` to check the public portal.

## Private image uploads

Use the local ASGI and Vite setup and the backend variables in the provider scenario. Install the backend requirements, activate the Python environment and run migrations on a disposable PostgreSQL database. The test runner must share the backend database and network namespace. Use temporary private media storage. Run this separately from other tests using port 11982.

```sh
export NODE_PATH=/tmp/portal-browser/node_modules CHROMIUM_BIN=/usr/bin/chromium
export PORTAL_TEST_LOCAL=1 PORTAL_TEST_URL=http://127.0.0.1:5173
node tests/browser/vision.cjs
```

The runner creates a temporary account, grants, models and a loopback Chat Completions server. It checks invalid files, multiple attachments, removal, drag and drop, paste, model compatibility, narrow screens, image-only streaming, follow-up context, the gallery, history and editing. All images are synthetic. Set `PORTAL_SCREENSHOTS` to an existing directory to save screenshots.

## Floating USD tariffs

Use the local ASGI and Vite setup above with a freshly migrated disposable PostgreSQL database. Run `python backend/manage.py seed_demo` and create an active staff superuser. Leave the exchange rate worker stopped and automatic history empty. The test changes a demo model tariff and creates manual rate and audit records. Discard the database after testing. Set `PROVIDER_TEST_ADMIN` and `PROVIDER_TEST_PASSWORD` to the disposable administrator credentials.

```sh
export NODE_PATH=/tmp/portal-browser/node_modules CHROMIUM_BIN=/usr/bin/chromium
export PORTAL_TEST_LOCAL=1 PORTAL_TEST_URL=http://127.0.0.1:5173
node tests/browser/exchange.cjs
```

This checks manual pricing, mobile layout, conversion preview and markup, model editing and the model picker when reverting to automatic pricing without a valid quote. No external feed is needed.
