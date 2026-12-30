export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "AppError";
  }

  static badRequest(code: string, message: string, details?: unknown) {
    return new AppError(400, code, message, details);
  }
  static unauthorized(message = "Unauthorized") {
    return new AppError(401, "UNAUTHORIZED", message);
  }
  static forbidden(code: string, message: string) {
    return new AppError(403, code, message);
  }
  static notFound(entity: string) {
    return new AppError(404, "NOT_FOUND", `${entity} not found`);
  }
  static conflict(code: string, message: string) {
    return new AppError(409, code, message);
  }
}

export function firstRow<T>(rows: T[], entity = "Record"): T {
  const row = rows[0];
  if (!row) {
    throw AppError.notFound(entity);
  }
  return row;
}
