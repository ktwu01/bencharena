# BenchArena

Find an AI benchmark, read community reviews, and compare two benchmarks in the same field. Benchmark Radar supplies the catalog, identifiers, and source links. BenchArena stores community reviews and matchup votes separately from reported model scores.

## Local setup

1. Install Node.js 24 and Python 3.12 or later.
2. Run `npm ci`.
3. Run `npm run build` to fetch and verify the Radar data release and generate the catalog.
4. Run `npx wrangler d1 migrations apply bencharena --local`.
5. Run `npm run dev`.
6. Open [the local site](http://localhost:8787).

The catalog includes every record published in the [Radar release manifest](https://benchmarkradar.ai/data/cli/manifest.json). The importer checks the archive hash and record count. Exact Radar keys anchor reviews and votes. Radar slugs identify pages. Matchups use the primary Radar field and omit unclassified records. Search covers the catalog by name, alias, and field.

## Production

Use Workers Free with Static Assets and D1. All catalog pages and search assets bypass the Worker. The review and matchup panels call the API on demand. During a quota outage, the catalog remains available.

1. Authenticate Wrangler with the Cloudflare account that will host BenchArena.
2. Create the database with `npx wrangler d1 create bencharena`. Copy its ID to `BENCHARENA_D1_ID`.
3. Run `node scripts/production-config.js` to generate the production config.
4. Apply remote migrations with `npx wrangler d1 migrations apply bencharena --remote --config production.local.jsonc`.
5. Deploy with `npm run deploy -- --config production.local.jsonc`.
6. Register a GitHub OAuth app with callback `https://bencharena.org/api/auth/callback`. Store its client ID and client secret using `npx wrangler secret put GITHUB_CLIENT_ID --config production.local.jsonc` and `npx wrangler secret put GITHUB_CLIENT_SECRET --config production.local.jsonc`.
7. For a preview OAuth test, use a separate OAuth app and set `BENCHARENA_PUBLIC_ORIGIN` to the assigned Workers preview origin before generating the config.
8. Copy the active DNS records to Cloudflare. Set the assigned nameservers at Spaceship and add `bencharena.org` as a Worker custom domain. Retain the current redirect until the preview passes.
9. Set the repository variables `CLOUDFLARE_ACCOUNT_ID`, `BENCHARENA_D1_ID`, and `CLOUDFLARE_READY=true`. Store a deployment token scoped to the BenchArena Worker as the repository secret `CLOUDFLARE_API_TOKEN`. The deployment workflow rebuilds from Radar daily.

Apply new D1 migrations with an operator credential before merging a deployment that depends on them. The scheduled workflow uses the deployed schema.

## Community moderation

A GitHub account can keep one active review per benchmark and one vote per matchup. The four vote choices are counted separately. Reviewers can disclose their affiliation by choosing the maintainer experience. Reports are private to operators. Use the D1 console to check the `reports` table and set `reviews.hidden = 1` for a removed review. Public panels omit hidden reviews.

Data and citation information ships with the site. Third-party materials retain their original terms. See [Benchmark Radar data terms](https://github.com/ktwu01/benchmark-radar/blob/main/LICENSE-CONTENT.md).
