/** Errors the API turns into clean 4xx responses. Messages are plain and never contain row values. */
export class NotFound extends Error {
  constructor(message = "Not found.") {
    super(message);
    this.name = "NotFound";
  }
}

export class Conflict extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Conflict";
  }
}

export class Invalid extends Error {
  constructor(message: string) {
    super(message);
    this.name = "Invalid";
  }
}

/** Raised inside a batch transaction when this worker no longer holds the lease. Aborts the transaction. */
export class FencedOut extends Error {
  constructor() {
    super("Another worker has taken over this run.");
    this.name = "FencedOut";
  }
}

/** Raised by "pull the plug": aborts the open transaction and walks away without releasing the lease. */
export class PlugPulled extends Error {
  constructor() {
    super("The import was stopped mid-batch.");
    this.name = "PlugPulled";
  }
}

/** Raised when a file would take a workspace past its limits. Maps to a 409 with the sentence. */
export class WorkspaceFull extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkspaceFull";
  }
}
