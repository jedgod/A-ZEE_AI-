# A-Zee Image Trace · Crop-aware matching

Apply one patch from the A-Zee repository root.

| Starting point | Patch |
| --- | --- |
| Previous A-Zee Image Trace package | `azee-image-crop-upgrade.patch` |
| Baseline `5e6fd0fd356d1347416787d1d1073a8fb304c2bc` | `azee-image-crop-all-in-one.patch` |

Run `git apply --check /path/to/selected.patch` before `git apply /path/to/selected.patch`. See IMAGE-TRACE-SETUP.md for original environment variables and migrations 045–046. This upgrade uses the existing PostgreSQL verification JSON and scan API. It adds an optional match method and requires no further database migration. API result records continue to use `kind: "possible"`; crop-aware hits also carry `method: "region"`. The web and mobile match lists show **Possible shared image region**. The browser can compare approved source previews.

## Build and enable

1. Set `AZ_IMAGE_CROP_MATCH=1` in the indexing process and rebuild the authorized source index with:

   ```sh
   node --experimental-strip-types scripts/index-public-images.mjs ./sources.json "$AZ_IMAGE_INDEX_FILE"
   ```

2. Use the rebuilt index on each web replica, then enable `AZ_IMAGE_CROP_MATCH=1` in the web process. The old index can still be read, but entries without local signatures use the previous whole-image matcher. Feature extraction runs inside A-Zee. Uploads are not sent to social platforms.
3. Set `AZ_IMAGE_CROP_MATCH=0` in the web process to disable regional matching. The previous snapshot can also be restored. Scan history retains evidence stored when each scan ran.

The index remains capped at 10,000 entries. The snapshot size cap is 32 MB with local signatures. The matcher uses up to 96 points per image, ignores overly common descriptor buckets, and checks up to 128 candidates for consistent translation and scaling. It requires at least five spatially separated correspondences before reporting a shared region. Repeated graphics, reused backgrounds and template overlays can still match. Small or low-detail crops, severe resizing, rotation or mirroring can miss. Caption checks still require an exact file match.

## Run the benchmark

```sh
AZ_IMAGE_BENCHMARK_MANIFEST=/path/to/manifest.json \
AZ_IMAGE_BENCHMARK_OUTPUT=/path/to/benchmark.json \
npm test -- tests/vision-crop-benchmark.test.ts
```

Paths in the manifest are relative to the manifest. The supplied example supports consented or licensed originals, actual app exports and negatives. Use platform, device, export method and app version in cohort labels. A query whose source is outside the index uses `null`. You can set `generateProfiles: true` to generate locally transformed copies from your source set in addition to manually labeled queries. The simulated profiles use the resize/crop/compression parameters in the test. Actual platform exports can be evaluated without transformation.

The bundled run used 22 sources (sample photos, document and map graphics, and generated same-layout templates). It tested 220 transformed positives and 34 open-set negatives, including 12 generated lookalikes. The report counts a hit when the expected URL appears among the eight results and counts a wrong-source query when any returned URL is unexpected. Known platform names describe local transformations in this run. They do not represent files sent or saved by those apps. The benchmark does not establish performance on an independent production corpus or at maximum index size. The supplied manifest can be used to assess both before enabling broadly.

## Verification

The focused TypeScript check, baseline and upgrade patch applicability, 12 detector/API/benchmark checks and six ingestion and disposable PostgreSQL-compatible PGlite tests passed. The full A-Zee repository build, deployment and native-device testing were outside this checkout. Unsigned AI-image detection requires a separate internally hosted model and evaluation.
