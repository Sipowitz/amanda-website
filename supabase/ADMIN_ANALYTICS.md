# Admin website analytics

The `admin-analytics` Edge Function reads aggregated Cloudflare Web Analytics
data for the protected `/admin/analytics` page. It does not install tracking,
set cookies, or expose Cloudflare credentials to the browser.

## Required production configuration

Set these Edge Function secrets in the target Supabase project:

- `CLOUDFLARE_API_TOKEN`: a Cloudflare token with account Analytics Read access.
- `CLOUDFLARE_ACCOUNT_ID`: the Cloudflare account containing the Web Analytics site.
- `PUBLIC_SITE_URL`: the exact production origin, without a trailing slash.

When `PUBLIC_SITE_URL` is either production hostname, the function accepts the
exact HTTPS origins `https://reachamandabeach.com` and
`https://www.reachamandabeach.com`. Other environments remain restricted to
their single configured origin.

`SUPABASE_URL` and `SUPABASE_ANON_KEY` are supplied automatically by Supabase.
The function validates the caller's JWT and then calls the existing
`public.is_admin()` allowlist check before reading analytics or using its cache.

Reporting windows are half-open UTC ranges: the first bucket starts at the
reported `window.start`, and `window.end` is excluded. The 24-hour report has
exactly 24 UTC hour buckets. The 7-, 30-, and 90-day reports have exactly that
many UTC day buckets. The final bucket is the bucket containing the report end
(or the preceding bucket when the end falls exactly on a boundary), so it may
be partial but no extra boundary bucket is returned.

## Historical query limits and missing data

The 180-day Visitor Growth report uses two non-overlapping, UTC-aligned
90-day Cloudflare queries, issued concurrently with the existing 10-second
per-request timeout and 60-second report cache. Other periods retain their
original query behavior. No historical data is stored permanently.

Production investigation on 2026-12-01 confirmed that the single 180-day query
introduced by `f646ae2` failed with a Cloudflare GraphQL quota error:
`cannot request a time range wider than 13w2d`. The account's
`rumPageloadEventsAdaptiveGroups` settings returned `maxDuration: 8035200`
(93 days), `notOlderThan: 15897600` (184 days), `maxPageSize: 10000`, and
`maxNumberOfFields: 30`. Retention is distinct from the maximum query range.
This was not a timeout or an aggregation/response-size failure.

Each chunk keeps the existing filters and aggregations. Historical page queries
request all paths up to the supported 10,000-row limit before merging and
ranking the combined top ten; reaching the limit fails safely. A failed chunk
fails the report, rather than returning or caching partial history.

Unreported daily rows remain `null` in `growthTrend`; existing visitor-trend
zero filling is unchanged. Production currently has unreported days within
both comparison windows, also absent from the working shorter report.
Therefore comparisons remain unavailable and rolling lines have gaps wherever
a full 30-day total cannot be established. Aggregated bars include only reported
visits and mark partial coverage. Successful retrieval does not establish that
an absent day had zero traffic.

## Deployment

From the repository root, with the values already present in the operator's
shell environment:

```sh
npx supabase login
npx supabase link --project-ref <PROJECT_REF>
npx supabase secrets set \
  CLOUDFLARE_API_TOKEN="$CLOUDFLARE_API_TOKEN" \
  CLOUDFLARE_ACCOUNT_ID="$CLOUDFLARE_ACCOUNT_ID" \
  PUBLIC_SITE_URL="$PUBLIC_SITE_URL" \
  --project-ref <PROJECT_REF>
npx supabase functions deploy admin-analytics --project-ref <PROJECT_REF>
```

Deploy the frontend through the project's normal production release process
after the function is available. Do not put either Cloudflare value in a
`VITE_` variable or commit it to source control.
