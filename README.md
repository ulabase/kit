# Ulabase Kit

[![CLA assistant](https://cla-assistant.io/readme/badge/ulabase/kit)](https://cla-assistant.io/ulabase/kit)

[Ulabase](https://ulabase.com) gives you a production-ready backend — MongoDB, REST API, authentication, multi-tenancy, all managed.

This kit gives you the same speed on the frontend.

This is a monorepo with two layers: a **framework-agnostic core** and **framework adapters** built on top of it. Pick what you need.

## Core

**[`@ulabase/kit`](./packages/kit/README.md)** [![npm](https://img.shields.io/npm/v/@ulabase/kit)](https://www.npmjs.com/package/@ulabase/kit)  
Pure TypeScript, zero dependencies. All the auth logic: signup, login, email verification, invitations, password reset, multi-team. Plus [payments](./packages/kit/README.md#payments) for apps that sell something: subscription plans, Stripe Checkout and Portal, seat licences, products and orders — no Stripe.js, no publishable key. Works with any framework or none.

## Framework adapters

**[`@ulabase/kit-ng`](./packages/kit-ng/README.md)** [![npm](https://img.shields.io/npm/v/@ulabase/kit-ng)](https://www.npmjs.com/package/@ulabase/kit-ng)  
Angular — signals, route guards, HTTP interceptor.

**[`@ulabase/kit-react`](./packages/kit-react/README.md)** [![npm](https://img.shields.io/npm/v/@ulabase/kit-react)](https://www.npmjs.com/package/@ulabase/kit-react)  
React — context, hooks, and route guards, plus a `/next` subpath for Next.js: middleware
refresh and guards, first-party session cookie, fragment→cookie bridge, and server actions.

**[`@ulabase/kit-vue`](./packages/kit-vue/README.md)** [![npm](https://img.shields.io/npm/v/@ulabase/kit-vue)](https://www.npmjs.com/package/@ulabase/kit-vue)  
Vue — composables and navigation guards, plus a `/nuxt` subpath for Nuxt on the same pattern.

Each adapter exposes payments as its own surface, kept separate from auth because a
subscription is not a session: `RhPaymentsService` (Angular), `RhPaymentsProvider` +
`usePayments()` (React), `createRhPayments` + `usePayments()` (Vue). Subscription state loads
on sign-in and reloads on team switch, and stays untouched when `payments` is not enabled.

See **[docs/ADAPTERS.md](./docs/ADAPTERS.md)** for the adapter contract, the roadmap, and how
the access token is delivered in SPA and server-rendered apps.

## The CLI

**[`@ulabase/cli`](./packages/cli/README.md)** [![npm](https://img.shields.io/npm/v/@ulabase/cli)](https://www.npmjs.com/package/@ulabase/cli)  
The other half of forking a starter: the service it talks to. Collections, indexes, ACL
permissions and plugin configuration as a setup file committed to git, applied idempotently — so the
README checklist becomes one command, and a `--dry-run` in CI tells you what a service is missing
before a deploy claims it worked.

```bash
npm i -g ulabase                     # the `ulabase` command
npm i -D @ulabase/cli                # the library, for a project's setup file
npx ulabase setup --srv c0ffee       # a pipeline
```

Not an adapter: it runs in Node rather than a browser, holds no reactive state, and authenticates
as your Ulabase account rather than as a tenant. [Why](./docs/ADAPTERS.md#6-what-the-cli-is-not).

It signs in with a **personal access token**, issued at
[cloud.restheart.com](https://cloud.restheart.com) under your profile — not with your email and
password:

```bash
rhc login                                    # prompts for the token, stores it
RH_CLOUD_TOKEN=rhc_live_…  rhc setup         # or pass it, for CI
```

`RH_CLOUD_TOKEN` always wins over a stored session, which is what makes the same command work
unattended in a pipeline. [The CLI README](./packages/cli/README.md#logging-in) covers both,
including what a token is allowed to do and how a pipeline passes one.

## Quickstart

The fastest path to a working app is a starter: [React](https://github.com/ulabase/starter-react),
[Angular](https://github.com/ulabase/starter-ng), [Vue](https://github.com/ulabase/starter-vue) or
[e-commerce](https://github.com/ulabase/starter-ecommerce).

1. Create your account and a service on [Ulabase](https://ulabase.com): `npx ulabase signup` and
   `npx ulabase srv new` open the pages
2. `npx ulabase login --new-token`: it opens the page that creates a token, and stores the one you
   paste
3. `npx ulabase app new --name my-app --starter react`: it downloads the starter, installs its
   packages, configures your service and writes its address into the app
4. `cd my-app`, then `npm run dev` (`npm start` for Angular)

## Contributing

```bash
npm install     # install all workspace dependencies
npm run build   # build kit, then the adapters (kit-ng, kit-react, kit-vue) and the cli
```

> **Node ≥ 22.22.3** is required — the Angular 22 CLI that runs `kit-ng`'s tests enforces it.
> The rest of the workspace is fine on any Node 22.

Each package depends on `kit` at the exact version `0.0.0` — the version every package carries
in git, since releases are tag-driven. That is deliberate: any looser range is also satisfied
by a published version, so npm resolves `kit` from the registry instead of linking the local
workspace, and the dependant then compiles against a stale copy. The release workflow rewrites
this range to the tag before publishing, so `0.0.0` never reaches npm.

If workspace resolution ever looks wrong, reinstall from scratch — note that the nested
`node_modules` matter, because Node resolution walks up from the importing file and a stale
copy under `packages/kit-ng/` shadows the workspace symlink at the root:

```bash
rm -rf node_modules packages/*/node_modules
npm install
```

### Running adapter unit tests

The adapter suites mock `@ulabase/kit`, so they need no backend and no secrets — they
run on every push and pull request (the **Unit Tests** workflow), and locally with:

```bash
npm run build   # adapters resolve @ulabase/kit from its built dist
npm test -w packages/kit-react -w packages/kit-vue -w packages/kit-ng
```

`kit-ng` uses Angular's experimental Vitest runner (hence the Node requirement above); the
others use Vitest directly. See **[docs/ADAPTER_CONTRACT.md](./docs/ADAPTER_CONTRACT.md)** for
the shared behaviour checklist every adapter's tests implement.

### Running integration tests locally

The core's integration tests hit a live Ulabase instance. Create `packages/kit/.env`
(not committed):

```
ULABASE_TEST_API_URL=https://<your-service>.ulabase.app
ULABASE_TEST_ADMIN_PASSWORD=<root-password>
```

Then run:

```bash
npm test -w packages/kit
```

To open the HTML report after the run:

```bash
./packages/kit/open-report.sh
```

### Release pipeline

Releases are tag-driven — no manual versioning step needed.

```bash
git tag 1.2.3
git push origin 1.2.3
```

CI runs the integration tests against the Ulabase test instance. If they pass, all six packages (`kit`, `kit-ng`, `kit-react`, `kit-vue`, `cli`, `ulabase`) are published to npm at that version. If they fail, nothing is published.

Integration tests can also be triggered manually from the **Actions** tab → **Integration Tests** → **Run workflow**.

## Documentation

Comprehensive documentation is available in the **[openwiki/](./openwiki/)** directory:

- **[Quickstart](./openwiki/quickstart.md)** — Overview and navigation guide
- **[Architecture Overview](./openwiki/architecture/overview.md)** — Technical architecture and design decisions
- **[Token Delivery](./openwiki/architecture/token-delivery.md)** — Bearer vs cookie authentication modes
- **[@ulabase/kit](./openwiki/packages/kit.md)** — Core package API reference
- **[@ulabase/kit-ng](./openwiki/packages/kit-ng.md)** — Angular adapter documentation
- **[@ulabase/kit-react](./openwiki/packages/kit-react.md)** — React adapter with hooks, context, and Next.js SSR support
- **[@ulabase/kit-vue](./openwiki/packages/kit-vue.md)** — Vue adapter with composables and Nuxt SSR support
- **[Testing Guide](./openwiki/testing/guide.md)** — Integration test setup and execution
- **[Release Process](./openwiki/deployment/release.md)** — Tag-driven release workflow
- **[Contributing & Development](./openwiki/contributing/development.md)** — Local development setup

For framework adapters and token delivery details, see **[docs/ADAPTERS.md](./docs/ADAPTERS.md)**.
