import {
  StrictReplayError,
  type CapsuleEvent,
  type DependencyCallEventData,
  type DependencyResultEventData,
  type ReplayMode
} from "@capsule/core";
import type { CapsuleDatabase } from "@capsule/storage";

interface RecordedDependency {
  callEvent: CapsuleEvent;
  callData: DependencyCallEventData;
  resultData?: DependencyResultEventData;
  consumed: boolean;
}

export class DependencyReplayer {
  private readonly items: RecordedDependency[] = [];
  private readonly mode: ReplayMode;

  constructor(db: CapsuleDatabase, sessionId: string, mode: ReplayMode = "strict") {
    this.mode = mode;
    const events = db.getSessionEvents(sessionId);
    const resultsByParent = new Map<string, DependencyResultEventData>();

    for (const evt of events) {
      if (evt.type === "dependency.result" && evt.parentEventId) {
        resultsByParent.set(evt.parentEventId, evt.data as DependencyResultEventData);
      }
    }

    for (const evt of events) {
      if (evt.type !== "dependency.call") continue;
      this.items.push({
        callEvent: evt,
        callData: evt.data as DependencyCallEventData,
        resultData: resultsByParent.get(evt.id),
        consumed: false
      });
    }
  }

  replayCall(input: {
    kind: DependencyCallEventData["kind"];
    operation: string;
    target?: string;
    input?: unknown;
  }): unknown {
    const match = this.items.find(
      (item) =>
        !item.consumed &&
        item.callData.kind === input.kind &&
        item.callData.operation === input.operation &&
        (input.target === undefined || item.callData.target === input.target) &&
        (input.input === undefined ||
          JSON.stringify(item.callData.input) === JSON.stringify(input.input))
    );

    if (!match) {
      if (this.mode === "strict") {
        throw new StrictReplayError(
          `Strict replay blocked unexpected ${input.kind} call: ${input.operation}`,
          { kind: input.kind, operation: input.operation, target: input.target }
        );
      }
      return undefined;
    }

    match.consumed = true;
    if (match.resultData?.error) {
      throw new Error(match.resultData.error);
    }
    return match.resultData?.output;
  }

  getMissingCount(): number {
    return this.items.filter((i) => !i.consumed).length;
  }
}
