export class ApiError extends Error {
  status: number;
  code: string;
  details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message: string, details?: unknown) =>
  new ApiError(400, "BAD_REQUEST", message, details);

export const unauthorized = (message = "Authentication required.") =>
  new ApiError(401, "UNAUTHORIZED", message);

export const forbidden = (message = "You do not have access to this resource.") =>
  new ApiError(403, "FORBIDDEN", message);

export const notFound = (message = "Resource not found.") =>
  new ApiError(404, "NOT_FOUND", message);

export const conflict = (code: string, message: string, details?: unknown) =>
  new ApiError(409, code, message, details);

export const unprocessable = (code: string, message: string, details?: unknown) =>
  new ApiError(422, code, message, details);

export const tooManyRequests = (message = "Too many requests. Please try again later.") =>
  new ApiError(429, "TOO_MANY_ATTEMPTS", message);

export const trialExpired = () =>
  new ApiError(402, "TRIAL_EXPIRED", "Your free trial has ended. Choose a plan to continue.");

export const demoReadOnly = () =>
  new ApiError(403, "DEMO_READ_ONLY", "This demo workspace is read-only. Changes are disabled.");

export const registrationDisabled = () =>
  new ApiError(403, "REGISTRATION_DISABLED", "Registration is closed. An invitation is required.");

export const inviteInvalid = () =>
  new ApiError(400, "INVITE_INVALID", "This invitation is invalid, used or expired.");
