/** Typed domain errors. `code` is stable and machine-readable; `status` is the HTTP mapping. */
export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status: number,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = code;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, details?: unknown) {
    super("ValidationError", message, 422, details);
  }
}
export class NotFoundError extends AppError {
  constructor(what: string) {
    super("NotFoundError", `${what} not found`, 404);
  }
}
export class InvalidStateTransitionError extends AppError {
  constructor(message: string, details?: unknown) {
    super("InvalidStateTransitionError", message, 409, details);
  }
}
export class ForbiddenError extends AppError {
  constructor(message: string) {
    super("ForbiddenError", message, 403);
  }
}
export class UnauthorizedError extends AppError {
  constructor(message = "Missing or invalid credentials") {
    super("UnauthorizedError", message, 401);
  }
}
export class CryptographicHashMismatchError extends AppError {
  constructor(declared: string, actual: string) {
    super(
      "CryptographicHashMismatchError",
      `CryptographicHashMismatchError: declared SHA-256 ${declared} does not match uploaded bytes ${actual}`,
      422,
      { declared, actual },
    );
  }
}
export class IdempotencyConflictError extends AppError {
  constructor(message: string) {
    super("IdempotencyConflictError", message, 409);
  }
}
/** The payment provider could not be reached or answered with a server error; the outcome is unknown. */
export class PaymentProviderUnavailableError extends AppError {
  constructor(message: string) {
    super("PaymentProviderUnavailableError", message, 503);
  }
}
export class PaymentFailedError extends AppError {
  constructor(message: string) {
    super("PaymentFailedError", message, 402);
  }
}
/** Raised when a vertical profile asks for behaviour Layer A does not implement (spec section 1 anti-goal). */
export class ProfileDesignViolationError extends AppError {
  constructor(message: string, details?: unknown) {
    super("ProfileDesignViolationError", message, 500, details);
  }
}
