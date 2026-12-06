# `.capsule` Archive Format (v1.0)

A `.capsule` file is a standard ZIP archive with the following layout:

```text
session.capsule
├── manifest.json
├── metadata.json
├── events/
│   └── events.ndjson
├── blobs/
│   └── <blobId>.bin
└── checksums.json
```

## Validation Rules on Import

1. Reject any entry containing `..`, null bytes, or absolute paths.
2. Enforce maximum entry count and maximum total decompressed bytes.
3. Validate `manifest.json` schema and require `formatVersion === "1.0"`.
4. Verify `checksums.json` SHA-256 digests for every file in the archive.
5. Validate `metadata.json` and every line of `events/events.ndjson` against Zod schemas.
6. Verify every `bodyBlob` reference exists in `blobs/` and matches its SHA-256 checksum.
