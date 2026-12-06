export class CapsuleError extends Error {
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = this.constructor.name;
    this.code = code;
    this.details = details;
  }
}

export class ArchiveValidationError extends CapsuleError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("ARCHIVE_VALIDATION_ERROR", message, details);
  }
}

export class UnsupportedVersionError extends CapsuleError {
  constructor(version: string) {
    super("UNSUPPORTED_VERSION", `Unsupported capsule format version: ${version}`, {
      version
    });
  }
}

export class StrictReplayError extends CapsuleError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("STRICT_REPLAY_ERROR", message, details);
  }
}

export class SessionStateError extends CapsuleError {
  constructor(message: string, details?: Record<string, unknown>) {
    super("SESSION_STATE_ERROR", message, details);
  }
}
