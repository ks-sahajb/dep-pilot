# Verification

Driving the app — host and container — at baseline and after the bumps land. The profile's Checks, Start, Services, Docker and Smoke pages say what to run; this file says how to make the result mean something.

## Probe per package

Each package that moved gets the narrowest interaction that forces its code to run, and the probe's *result* is inspected — a 200 proves the route answered, not that the library did the work.

| What moved | Probe | What proves it |
|---|---|---|
| Image processing (sharp, imagemin) | Request the framework's optimizer endpoint with an `Accept: image/webp` header | Response bytes are a re-encoded format at the requested dimensions (`file` on the payload), not the original |
| HTTP client (axios, got, ky) | Load a page whose data it fetches server-side | Real records render — counts, titles, list items |
| Cookie / storage helper | Toggle something that persists, navigate away, come back | The value survives the navigation and the UI reflects it |
| Router / path matcher | Exercise each route shape the app defines | Literal routes answer; if the app declares no wildcard or optional-group routes, that grep *is* the probe for a matching-semantics change |
| Body parser, logger, auth middleware | POST a body, unauthenticated then authenticated | Body parsed, 401 without credentials, log line emitted |
| Headless browser (puppeteer, playwright) | Run the feature that drives it end to end | The artefact it produces is valid — a PDF with a real page count and title |
| YAML / config parser | Grep for runtime parsing of that format | Either a file it parses gets loaded, or nothing parses it and the semantics change is unreachable |
| Framework patch (next, vite, nuxt) | Full page render plus one client-side navigation | Pages render and route transitions work without console errors |
| CMS / admin backend (strapi, payload) | Load the admin login page and one public API list endpoint | Admin bundle boots without a pageerror; the API returns real records |

For a package whose changed API the project never calls, grep for the specific removed or renamed symbols from the changelog — that's the evidence, and it belongs in the report next to the probes.

## Probe the image, not just the host

A native module resolves through optional platform dependencies, so a musl-based container can miss a binary that glibc-based dev machines resolve fine — and an install-script removal (sharp 0.35 did exactly this) makes that resolution the only path there is.

```bash
docker build -t <app>:<cycle> .
docker run -d --name <app>-test -p <free-port>:3000 <app>:<cycle>
curl -sL -H 'Accept: image/webp' -o "$SCRATCH/probe.bin" "http://localhost:<free-port>/_next/image?url=%2Flogo.png&w=1200&q=<a quality the profile allows>"
file "$SCRATCH/probe.bin"      # expect the re-encoded format, not the original
docker rm -f <app>-test
```

A build that succeeds proves the install resolved; only running the probe inside the container proves the runtime binary loaded. Reach for the HTTP probe rather than a `require()`/`import()` inside `docker exec` — a standalone build's module resolution differs from the app's, so a failed import there is a false alarm, while the served response is the real answer.

## Driver

`agent-browser` when it's on `PATH` (a developer machine). Otherwise Playwright, installed in a scratch directory with its own `package.json` so the project's tree — the thing under test — stays exactly as the cycle left it:

```bash
cd "$SCRATCH" && npm init -y >/dev/null && npm i playwright@1.66.0 && npx playwright install --with-deps chromium
```

```js
import { chromium } from 'playwright';
const br = await chromium.launch();
```

Capture failures as you go, and separate the classes:

```js
p.on('pageerror', e => errs.push('PAGEERROR ' + String(e)));
p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
p.on('requestfailed', r => errs.push('REQFAIL ' + r.url()));
```

An uncaught `pageerror` is the signal that matters most — it's the shape a broken runtime dependency takes.

## Reaching the API from localhost

A frontend whose `.env` points at a production API gets its client-side XHRs refused by CORS the moment it runs on `localhost`, and every feature fed by those calls renders empty. That's the environment, not a regression — but it also blocks the verification, so route around it: intercept the API host and refetch each request through Playwright's own request context (no CORS there), answering preflights and adding permissive headers.

```js
await ctx.route('**://api.example.com/**', async route => {
  const req = route.request();
  if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });
  const r = await ctx.request.fetch(req.url(), { method: req.method(), headers: { ...req.headers(), origin: 'https://api.example.com' }, data: req.postDataBuffer() || undefined });
  route.fulfill({ status: r.status(), headers: { ...CORS, 'content-type': r.headers()['content-type'] }, body: await r.body() });
});
```

The alternative — a local proxy plus a rebuild — costs more, because `NEXT_PUBLIC_*`-style variables bake in at build time.

## Finding the controls

Component libraries render custom controls: a styled `div` that looks like a checkbox has no `input[type=checkbox]` behind it, and a guessed selector times out while the feature works perfectly. Ask the page what it exposes before scripting against it:

```js
await p.locator('[aria-label]').evaluateAll(es => [...new Set(es.map(e => e.getAttribute('aria-label')))]);
await p.locator('button').evaluateAll(es => es.map(e => e.textContent.trim()));
```

Then drive by the accessible names it actually reports. A timeout means your selector was wrong until a screenshot proves otherwise.

## Look at the screenshots

Screenshot each step and **read the images**. Assertions confirm what you thought to ask; the screenshot shows what shipped — a broken layout, a missing font, an empty map, an alt-text placeholder where a logo belongs. A step that "passed" on a selector count and failed on the screen is the failure this whole step exists to catch.

## False alarms

Three noisy findings that are not regressions:

- **Cancelled prefetches.** Framework link prefetches abort when the script navigates away, and each aborted request fires `requestfailed`. Confirm with a direct `curl` of the same URL — a 200 means the asset is fine.
- **Third-party endpoints.** Analytics with a placeholder measurement id, or an external logo/media service returning 4xx/5xx, fails identically before and after the cycle.
- **A dev server holding the port.** A `next start` that dies on a manifest error usually means another process rewrote the build directory in dev mode. Check what's listening before blaming the build, and leave someone else's server alone — use a free port.

## Classify every failure

Each finding lands in one of three buckets, and the report says which: **regression** from this cycle (fix before reporting), **pre-existing** (same behaviour at the baseline), or **environment** (local API, external service, missing local config). Only the first blocks the cycle.
