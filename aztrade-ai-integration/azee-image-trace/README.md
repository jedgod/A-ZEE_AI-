# A-Zee Image Trace

The web scan results include **Trace this image**, a timeline of matched indexed pages, side-by-side previews for approved sources, and a saved caption wording check. The API uses existing A-Zee sessions and PostgreSQL scan history.

## Install

Use Node.js 22.18+ and start on a development branch in the A-Zee repository. Choose one patch.

| Starting point | Patch |
| --- | --- |
| A-Zee baseline `5e6fd0fd356d1347416787d1d1073a8fb304c2bc` | `azee-image-trace-all-in-one.patch` |
| The previous A-Zee Image Source Verification package is already applied | `azee-image-trace-upgrade.patch` |

```sh
git apply --check /absolute/path/to/selected.patch
git apply /absolute/path/to/selected.patch
npm ci
npm run db:migrate
npm test -- tests/vision-detect.test.ts tests/vision-upload.test.ts tests/vision-trace.test.ts
node --test tests/image-source-ingest.test.mjs
npm run typecheck
npm run build
```

Apply the migrations before releasing the API. Migration 045 adds verification evidence to the scan record. Migration 046 stores the latest caption check per scan, including its text, result, and timestamp. Deleting a scan deletes its caption check. Verification data and caption text follow scan-history retention. The existing public matcher and signed credential verifier run independently. This release adds the trace UI on web. Mobile clients can continue using the existing scan endpoint.

## Index source evidence

Copy the example manifest and replace sample entries with authorized, verified records. For each entry, provide a local filename relative to the manifest or a directly downloadable HTTPS asset URL as `imageUrl`, plus a public evidence page as `pageUrl`. Local files need an actual `observedAt` timestamp. For remote records without this value, the importer records when it observed the source.

| Field | Meaning |
| --- | --- |
| `caption` | Publisher wording transcribed from the evidence page by the operator. Maximum 1,000 characters. |
| `publisher` | Display name verified by the operator. Maximum 160 characters. |
| `comparisonAllowed` | Enable only where you have permission to store and serve a thumbnail. |

```sh
export AZ_IMAGE_INDEX_ALLOWED_HOSTS='images.example.org'
export AZ_IMAGE_INDEX_USER_AGENT='AZeeImageIndex/1.0 (mailto:operator@example.org)'
export AZ_IMAGE_INDEX_FILE=/absolute/path/to/image-index.json
export AZ_IMAGE_PREVIEW_DIR=/absolute/path/to/image-previews
node --experimental-strip-types scripts/index-public-images.mjs ./sources.json "$AZ_IMAGE_INDEX_FILE"
```

Run one ingestion job per index file. The manifest defines the full snapshot, so include old entries that should remain searchable. Keep the index and preview directory outside the web root. The ingestion account writes them, and each A-Zee web replica needs read access to the same current files. Remote ingestion applies a host allowlist and public IP checks. For Wikimedia Commons, use curated categories from the `commons` section with a descriptive User-Agent. Curated imports include the public link and fingerprint. Publisher captions and display permission are entered through approved manifest records.

To revoke display permission, rebuild the index without that flag for the page. The preview API checks the current index on each request and denies access from previous scans after revocation. Delete physical preview files for revoked or removed hashes after confirming no still-authorized entry uses them. Existing scan history records an evidence snapshot at scan time. Old scans without the new metadata can be rescanned.

## API

| Method and path | Response |
| --- | --- |
| `POST /api/vision/detect-ai` | Existing multipart upload endpoint. Field `file`. Returns scan and source metadata. |
| `GET /api/vision/scans/{id}/caption` | Latest saved check, or `{ "data": null }` when the owned scan has none. |
| `POST /api/vision/scans/{id}/caption` | Checks and saves `{ "caption": "Caption to compare" }` under the owned scan. Uses the existing same-origin and request rate-limit checks. |
| `GET /api/vision/scans/{id}/compare/{source}` | Same-origin JPEG for an authorized source on the owned scan. Returns 404 for unknown or unauthorized records. |

The original preview in the comparison panel comes from the current upload in the browser. Image bytes from user scans are used for verification and are not saved to the scan history or sent to a third-party search provider.

## Interpret results

- The timeline orders returned matches by recorded observation time. A date can reflect a repost or import.
- SHA-256 exact matches can provide caption evidence. A perceptual match is a lead. The wording check normalizes case, whitespace, and equivalent Unicode composition. It reports same wording, different wording, or insufficient evidence. It does not infer conflicting claims or validate the event.
- A trusted signed AI claim is independent of the source result. A match can be a repost of an AI-generated image. Images without trusted AI provenance can remain inconclusive.
- Coverage is limited to indexed sources. Private social accounts and chats are outside this dataset. A WhatsApp download can still match a copy from an indexed public page, subject to recompression and edits.
- A next accuracy milestone is crop-aware matching benchmarked against recompressed files, screenshots, watermarks, and unrelated lookalikes. Unsigned AI-image detection requires calibrated internal model weights and a separate evaluation.

## Verification

The focused detector, upload, and trace tests passed. Ingestion tests exercised authorization flags, bounded metadata-free thumbnails, and snapshot behavior. The migration and application SQL passed against disposable PGlite using PostgreSQL semantics with a minimal scan table. The focused detector/matcher TypeScript check and both patch-application checks passed. Full repository build, deployment database, live external indexing, native-device trace UI, and production rollout require verification in the target environment.
