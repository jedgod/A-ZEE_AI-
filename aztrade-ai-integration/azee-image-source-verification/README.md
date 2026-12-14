# A-Zee Image Source Verification

A single repository patch for `jedgod/A-ZEE_AI-` at `5e6fd0fd356d1347416787d1d1073a8fb304c2bc`. It includes the earlier Image Verify changes. Apply it to that starting point, or merge the overlapping edits if your development branch already has the earlier patch.

## Install on a development branch

Use Node.js 22.18+ and a supported native binary for C2PA. From the repository root:

```sh
git apply --check /absolute/path/to/azee-image-source-verification.patch
git apply /absolute/path/to/azee-image-source-verification.patch
npm ci
npm run db:migrate
node --test tests/image-source-ingest.test.mjs
npm test -- tests/vision-detect.test.ts tests/vision-upload.test.ts
npm run typecheck
npm run build
```

Run migrations on the development database before starting the changed API. Migration 045 adds a nullable verification column and appears in the existing runner's list. The existing web and Expo clients call the same authenticated multipart endpoint, `POST /api/vision/detect-ai`. Rebuild or update the mobile app so it displays the new result card. Already saved scans remain in history and can be rescanned.

## Index approved public sources

Copy `source-manifest.example.json` and replace the illustrative entries with approved sources. For a Commons-only trial, set `"sources": []`. For an existing manifest, the earlier array of local inputs is also supported.

| Input | Role |
| --- | --- |
| `image` | Local file from an approved archive, relative to the manifest |
| `imageUrl` | Direct public HTTPS asset address from a source your organization is authorized to index |
| `pageUrl` | Evidence link where the image was obtained or observed; record the public post/page, even when the image resides on a different host |
| `observedAt` | Known observation time. Required for local files; otherwise the remote import uses its own observation time |
| `commons` | Optional curated Wikimedia Commons categories discovered through MediaWiki imageinfo |

Set a descriptive outbound User-Agent with a valid contact for Wikimedia imports. Use exact approved download hostnames for direct HTTPS entries. Commons discovery uses its API host and Wikimedia's image host separately.

```sh
export AZ_IMAGE_INDEX_USER_AGENT='AZeeImageIndex/1.0 (mailto:you@example.org)'
export AZ_IMAGE_INDEX_ALLOWED_HOSTS='images.example.org'
node --experimental-strip-types scripts/index-public-images.mjs ./sources.json /absolute/path/to/public-image-index.json
export AZ_IMAGE_INDEX_FILE=/absolute/path/to/public-image-index.json
```

Start A-Zee with that environment variable. Put the index on persistent storage and give the app user read access. Run one index refresh job per output file. The manifest describes the entire current corpus each run. The worker publishes an atomic replacement and preserves earlier observation dates for unchanged page/file pairs. The app reloads the snapshot when it changes. Keep the previous snapshot if you need rollback or historical records. The worker caps the corpus at 10,000 entries or 5 MB and limits remote downloads to 500 per run. Transient import failures leave the previous snapshot in place.

Use a separate ingestion process with public network access. Downloads are HTTPS-only, checked against exact hostname allowlists, limited to public IPv4 destinations, pinned to a validated DNS result, and reject redirects. The scanner needs only filesystem access to the resulting index. Uploaded images are compared inside A-Zee and are excluded from ingestion. Use the environment's egress policy to keep the scan service private.

## Read the evidence

- **Exact file** uses SHA-256. A possible visual match uses a grayscale fingerprint and, where available, a compatible aspect ratio. False matches remain possible, and cropping or heavy editing may miss.
- Results link to observed copies. The date reflects the index's observation, and each URL is a lead for investigation. The app cannot establish the original creator from a repost.
- **Signed AI claim** requires a trusted embedded C2PA creation claim. Public matches do not affect the AI verdict. Images with absent or untrusted provenance remain inconclusive. The patch has no unsigned AI pixel model and sends no uploads to a third-party classifier.
- Coverage is limited to imported public material. For platforms that only share a post link, locate the permitted asset through its approved API or import a local copy with the page URL. This package contains no authenticated or private-social crawler. Review applicable source licensing and attribution requirements.

## Verification

Ten focused tests passed, covering detection evidence, recompressed images, multipart validation, source filtering, snapshot replacement, and preservation of earlier observation dates. The detector and matcher passed a focused TypeScript check. The patch applied cleanly against the recovered baseline files. The Commons API test used fixture responses. A live smoke attempt hit a DNS resolution error in this environment. The complete repository build, real PostgreSQL migration, native-device tests, signed fixture verification, and live Commons downloads remain to be verified on the deployment host.
