export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function json(value, status = 200, cache = 'no-store') {
  return Response.json(value, {status, headers: {'Cache-Control': cache, 'X-Content-Type-Options': 'nosniff'}});
}
