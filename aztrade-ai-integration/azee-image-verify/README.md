# A-Zee Image Verify

This patch targets `jedgod/A-ZEE_AI-` at commit `5e6fd0fd356d1347416787d1d1073a8fb304c2bc`.

## Apply in a development worktree

From the repository root on a branch based on that commit:

```sh
git apply --check /path/to/azee-image-verify.patch
git apply /path/to/azee-image-verify.patch
npm ci
npm run db:migrate
npm test -- tests/vision-detect.test.ts tests/vision-upload.test.ts
npm run typecheck
npm run build
```

Run the migration against the development database before starting the updated API. The new nullable column preserves existing scan rows. The updated cards show older results as inconclusive and invite users to rescan. The API keeps the previous result fields for installed clients, which may still show legacy numeric meters until updated. Type-check the Expo application separately and test on the Android device. The C2PA package requires Node.js 22 or newer and a supported native binary. The index script uses Node's TypeScript stripping support.

## Make public matching return results

Prepare a manifest of local, approved source images. The path is relative to the manifest file and `observedAt` is when the source was actually observed.

```json
[
  {
    "image": "approved-assets/photo.jpg",
    "pageUrl": "https://example.org/source-page",
    "observedAt": "2026-01-01T00:00:00Z"
  }
]
```

```sh
node --experimental-strip-types scripts/index-public-images.mjs ./sources.json ./public-image-index.json
export AZ_IMAGE_INDEX_FILE=/absolute/path/to/public-image-index.json
```

Start or restart the A-Zee server after setting the variable or replacing the index. Only index material you are authorized to use. Run indexing as a trusted operator with read access to the approved source files. Keep the index readable by the server and writable only by the operator. It stores hashes, public page URLs and observation timestamps. Uploads are compared in memory and are never enrolled in this index. Scan results, including any matching evidence links, are stored under the account through the existing history API.

## What the result means

- **Signed AI claim** means the native C2PA library accepted the active embedded credential as trusted and the signed creation action declared trained algorithmic media.
- **Inconclusive** includes unsigned images, credentials outside the configured trust, malformed credentials and metadata-only hints. A valid signature says what a trusted signer asserted.
- **Exact file** is a SHA-256 match. **Possible visual match** uses a small grayscale perceptual hash, intended for comparing near copies such as resized or lightly recompressed images. A near match can be wrong. Crops and screenshots may fail to match. Index size is capped at 10,000 source entries or 5 MB.
- The index is operator-supplied and contains no platform crawler, private social access, watermark detection or local pixel classifier. The patch removes the outside classifier from this upload path. Stripped WhatsApp images with no trusted signed evidence will stay inconclusive, even with a source match.

The credential reader disables remote manifest and OCSP fetching. For deployment with strict private processing, also enforce the no-external-egress policy in the runtime. The credential trust roots follow the packaged verifier defaults. Before release, run end-to-end checks with a trusted signed AI fixture, a tampered signed fixture, current production trust policy and the target device. Run original, recompressed and unrelated images through the populated index to measure false matches against your own corpus.

## Verification performed for this patch

Six focused tests ran against the actual Sharp and C2PA libraries in an isolated checkout, with authentication and persistence mocked for the multipart route. The index CLI built an index from a local image. The changed server detector and upload code passed a focused type-check. Full repository build, database migration, signed fixture and device verification still need to run in the integration environment.
