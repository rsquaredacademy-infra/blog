# Cloudflare Pages build

Production is **Quarto 1.10.18**, not the legacy Hugo 0.44 build. The live homepage and posts declare `quarto-1.10.18`; the live sitemap uses `/posts/<slug>/index.html`. `.github/workflows/quarto-publish.yml` renders Quarto 1.10.18 and publishes `_site` to Netlify. Do not use the legacy `public` output or combine the inactive `static/_redirects` with the current root redirects.

On Linux, install Quarto **1.10.18**, Node.js 22 or later, curl, Git, R 4.5 and the repository's renv packages (the same prerequisites as production CI). From the repository root:

```sh
node scripts/build-pages.mjs
```

The output is `dist-pages/`. `QUARTO_BIN` optionally selects the Quarto executable; no Cloudflare or Netlify credentials are needed. The build checks the exact Quarto version, renders into a temporary directory, packages the result, checks Pages limits, and verifies each large-file target with an HTTP HEAD request. It leaves Netlify configuration and the existing root/static policy files unchanged.

`AGENTS.md` prohibits a full Windows render because the binning post can consume approximately 18 GB. To package an existing completed Quarto 1.10.18 render without running the generator, use:

```powershell
node scripts/build-pages.mjs --from-render F:/path/to/completed/_site
```

The supplied directory must have a Quarto 1.10.18 homepage. This mode packages the supplied files; it does not prove they were rebuilt from the current source. A downloaded production snapshot is useful for migration checks but is not a source-build acceptance result.

The root `_redirects` is converted in its original order, dropping Netlify's `!` suffix. Each exact rule gets a trailing-slash companion because Netlify normalizes that slash and Pages matches literally. New large-download 302s precede `/post/*`. Unforced rules that overlap generated files are reported because Pages always applies redirects. There are no new platform API calls or deployment steps in the build. `_headers` is copied byte-for-byte from the root file, whose six header values match production responses. Netlify does not serve `/_headers` as a file: requesting it returns its 404 page, so byte equality against that URL cannot establish the deployed header file's bytes. `robots.txt` can be compared directly. `scripts/pages-404.html` is a plain Rsquared Academy 404 page (Netlify's own branded default must not be served from Pages).

`robots.txt` is written with LF line endings to match production's Linux checkout, including when packaging on Windows. This does not change the source file.

Oversized tracked downloads are excluded and get `/post/...` 302s to `https://raw.githubusercontent.com/rsquaredacademy-infra/blog/master/<repo path>`. Raw CSV downloads use `text/plain`; compare downloaded length to the remote Content-Length, since Windows checkout line endings can change local CSV length. `online-retail.xlsx` is below 25 MiB and needs no size redirect. R2 is the later option and requires Aravind's approval.

Run local checks without credentials:

```powershell
$env:WRANGLER_SEND_METRICS = 'false'
npx wrangler pages dev dist-pages --port 4183
# In another terminal:
node scripts/check-redirects.mjs
node scripts/check-pages.mjs
```

`PAGES_LOCAL_URL` optionally changes the comparison origin (default `http://localhost:4183`). The redirect checker probes every line of both redirect sources, including two concrete paths for every wildcard. It compares first-response status and Location, preserving redirect chains rather than following them. Same-site absolute and relative Locations are normalized to a path for comparison. Any difference or request error exits nonzero. `--capture baseline.json` records production responses before a change; `--before baseline.json` compares Pages against that saved baseline. The sitemap, downloads, robots, header values, file limits and smoke checks are covered by `check-pages.mjs`.

After Aravind's OK, desk-platform can run this exact Direct Upload command (it has **not** been run during preparation):

```sh
npx wrangler pages deploy dist-pages --project-name rsq-blog --branch main
```

The literal `/_headers` byte-equality check exits nonzero because production returns 404 at that URL. The six actual response-header values must still match. This is reported separately from other failures; do not replace `_headers` with that 404 body to silence the check.

The 2026-12-22 Windows handoff folder is packaged from a production HTTP snapshot, with repository redirects, headers and robots. It contains all 94 sitemap URLs; all 757 redirect probes match. A six-document small-copy Quarto render also passed. The full source rebuild remains unverified and must run on Linux before treating this as a completed source-build acceptance result.

`.github/workflows/pages-build.yml` is that Linux build: on a push to `task/cf-pages` (or a manual run) it renders with the production Quarto/R/renv steps, packages `dist-pages` with `--from-render _site`, and uploads it as the `blog-dist-pages` artifact. It has no secrets and deploys nothing; `quarto-publish.yml` still deploys Netlify from `master`.

Do not flip DNS until the supported comparison checks pass and the source-build limitation in the handoff report is resolved.
