import { sha256Hex } from "@capsule/core";

export interface CompareOptions {
  ignoredPaths?: string[];
  ignoredHeaders?: string[];
  numericTolerance?: number;
}

export interface ResponseSnapshot {
  status: number;
  headers: Record<string, string>;
  body?: unknown;
  rawBuffer?: Buffer;
}

export interface FieldDiff {
  path: string;
  expected: unknown;
  actual: unknown;
  reason: string;
}

export interface ResponseComparisonResult {
  equal: boolean;
  statusMatch: boolean;
  headerDiffs: FieldDiff[];
  bodyDiffs: FieldDiff[];
}

export function compareResponses(
  expected: ResponseSnapshot,
  actual: ResponseSnapshot,
  options: CompareOptions = {}
): ResponseComparisonResult {
  const statusMatch = expected.status === actual.status;
  const ignoredHeaders = new Set((options.ignoredHeaders ?? ["date", "etag"]).map((h) => h.toLowerCase()));
  const headerDiffs: FieldDiff[] = [];

  const allHeaderKeys = new Set([
    ...Object.keys(expected.headers).map((k) => k.toLowerCase()),
    ...Object.keys(actual.headers).map((k) => k.toLowerCase())
  ]);

  for (const key of allHeaderKeys) {
    if (ignoredHeaders.has(key)) continue;
    const expVal = expected.headers[key];
    const actVal = actual.headers[key];
    if (expVal !== actVal) {
      headerDiffs.push({
        path: `headers.${key}`,
        expected: expVal,
        actual: actVal,
        reason: expVal === undefined ? "unexpected_header" : actVal === undefined ? "missing_header" : "value_mismatch"
      });
    }
  }

  const bodyDiffs: FieldDiff[] = [];
  if (expected.rawBuffer && actual.rawBuffer) {
    const expHash = sha256Hex(expected.rawBuffer);
    const actHash = sha256Hex(actual.rawBuffer);
    if (expHash !== actHash) {
      bodyDiffs.push({
        path: "$",
        expected: `sha256:${expHash}`,
        actual: `sha256:${actHash}`,
        reason: "binary_hash_mismatch"
      });
    }
  } else {
    compareValues(
      expected.body,
      actual.body,
      "$",
      new Set(options.ignoredPaths ?? []),
      options.numericTolerance,
      bodyDiffs
    );
  }

  return {
    equal: statusMatch && headerDiffs.length === 0 && bodyDiffs.length === 0,
    statusMatch,
    headerDiffs,
    bodyDiffs
  };
}

export function compareValues(
  expected: unknown,
  actual: unknown,
  currentPath: string,
  ignoredPaths: Set<string>,
  numericTolerance: number | undefined,
  diffs: FieldDiff[]
): void {
  if (ignoredPaths.has(currentPath)) {
    return;
  }

  if (expected === actual) {
    return;
  }

  if (typeof expected === "number" && typeof actual === "number") {
    if (numericTolerance !== undefined && Math.abs(expected - actual) <= numericTolerance) {
      return;
    }
    diffs.push({ path: currentPath, expected, actual, reason: "value_mismatch" });
    return;
  }

  if (
    expected === null ||
    actual === null ||
    typeof expected !== "object" ||
    typeof actual !== "object"
  ) {
    diffs.push({ path: currentPath, expected, actual, reason: "value_mismatch" });
    return;
  }

  if (Array.isArray(expected) || Array.isArray(actual)) {
    if (!Array.isArray(expected) || !Array.isArray(actual)) {
      diffs.push({ path: currentPath, expected, actual, reason: "type_mismatch" });
      return;
    }
    const maxLen = Math.max(expected.length, actual.length);
    for (let i = 0; i < maxLen; i++) {
      if (i >= expected.length) {
        diffs.push({
          path: `${currentPath}[${i}]`,
          expected: undefined,
          actual: actual[i],
          reason: "extra_array_element"
        });
      } else if (i >= actual.length) {
        diffs.push({
          path: `${currentPath}[${i}]`,
          expected: expected[i],
          actual: undefined,
          reason: "missing_array_element"
        });
      } else {
        compareValues(
          expected[i],
          actual[i],
          `${currentPath}[${i}]`,
          ignoredPaths,
          numericTolerance,
          diffs
        );
      }
    }
    return;
  }

  const expObj = expected as Record<string, unknown>;
  const actObj = actual as Record<string, unknown>;
  const keys = new Set([...Object.keys(expObj), ...Object.keys(actObj)]);

  for (const key of Array.from(keys).sort()) {
    const childPath = `${currentPath}.${key}`;
    if (ignoredPaths.has(childPath)) continue;

    if (!(key in expObj)) {
      diffs.push({ path: childPath, expected: undefined, actual: actObj[key], reason: "extra_key" });
    } else if (!(key in actObj)) {
      diffs.push({ path: childPath, expected: expObj[key], actual: undefined, reason: "missing_key" });
    } else {
      compareValues(expObj[key], actObj[key], childPath, ignoredPaths, numericTolerance, diffs);
    }
  }
}
