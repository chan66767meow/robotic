# A reading assignment for ClaudeBot

The optional Worker serves a short plain-text essay with status 200 on a
proxied hostname. It needs no API key, external model call or database.
The included Chinese sample is unsigned. Set the **plain text** variable
`CLAUDE_ESSAY` to use your own copy. The response is public, so keep secrets out.

## What gets the essay

All of these conditions must hold.

- The request uses GET or HEAD and the path is not `/robots.txt`.
- The User-Agent includes the `ClaudeBot` product token.
- Cloudflare's `CF-Connecting-IP` belongs to the crawler ranges in
  [the snapshot](../data/anthropic.json). The larger firewall list includes
  other services and would be too broad here.

HEAD has no body. The essay uses `private, no-store` and never calls the origin.
By default, browsers, Claude-User, Claude-SearchBot and unmatched or missing IPs go through
`fetch(request)` unchanged. This depends on Cloudflare setting the source IP.
It is a courtesy response, not access control. New crawler IPs can pass through
until you refresh and redeploy.

## Optional random decoy keys

Set the Worker **plain text** variable `DECOY_KEYS` to `on` to reserve four
paths. Leave it unset or remove it to disable the feature. Only enable it on
a hostname where the application does not use these paths.

| Exact path | GET response |
| --- | --- |
| `/.env`, `/.env.local`, `/.env.production` | Plain text `API_KEY=decoy_…` |
| `/auth.json` | JSON `{"api_key":"decoy_…"}` |

The essay takes priority for verified ClaudeBot requests. Everyone else,
including a person visiting one of these URLs, gets a fresh random placeholder
on each GET. Query strings do not affect the match. HEAD has no body.
Other methods and paths keep their usual behavior.

The Worker generates 24 random bytes per GET, encodes them as 48 hex characters
and adds a fictional prefix. It never contacts the origin for a decoy, stores
the value or registers it with any provider. The response uses `private, no-store`.
There is no alert if someone copies a value. Keep real secrets out of the
published site and protect the origin independently.

## Try it on a preview hostname

Use a **Worker Route** on an existing proxied web hostname. Keep your DNS,
origin and Pages project as they are. Check for overlapping routes and any WAF
or AI Crawl Control block first. A blocked crawler cannot receive the essay.
Do not stack the blanket block rule from this repository on this hostname.
Keep serving the real robots.txt and respect any existing opt-out.

From the repository root with Node.js 22.12+ and Python 3.10+, check the snapshot
and run the tests.

```sh
python data/update.py --check
node --test cloudflare/worker.test.mjs
```

Choose one way to deploy.

### Cloudflare dashboard

1. Generate a single module locally. On Windows, `node cloudflare/standalone.mjs | Set-Clipboard`
   works in UTF-8 PowerShell. Alternatively run `node cloudflare/standalone.mjs`
   and copy its output.
2. Create a dedicated module Worker with no production route. Enable
   `nodejs_compat` and use compatibility date `2026-04-01` or later.
   Paste the module in the editor. Disable public workers.dev and preview URLs.
3. Optionally set `CLAUDE_ESSAY` in Variables and Secrets. Deploy the code and add
   a **Route** like `preview.example.com/*` in Domains & Routes. Replace the
   example with one exact hostname. Do not use a wildcard across subdomains.

### Wrangler

In a signed-in Wrangler environment, replace the hostname in the second command.
The first command only builds the bundle.

```sh
npx wrangler@4 deploy --config cloudflare/wrangler.toml --dry-run
npx wrangler@4 deploy --config cloudflare/wrangler.toml --route "preview.example.com/*"
```

Verify an ordinary page, its assets and robots.txt against the preview site
before adding any production route. A fake ClaudeBot header from your personal
IP should still show the normal page. The local tests cover the positive match.
To roll back, remove just this Worker's route.

The Worker reads the checked-in crawler snapshot at build time. After running
`python data/update.py`, review the changes, rerun checks and regenerate or
redeploy. The existing update workflow only updates the default branch.

References for [crawler identities](https://support.claude.com/en/articles/8896518),
[published IP ranges](https://claude.com/crawling/bots.json) and
[Cloudflare routes](https://developers.cloudflare.com/workers/configuration/routing/routes/).
