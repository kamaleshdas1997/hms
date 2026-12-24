/** An error whose message is safe and useful to show to the person. */
export class AppError extends Error {}

export class ForbiddenError extends AppError {
  constructor(message = "You do not have permission to do this.") {
    super(message);
  }
}
