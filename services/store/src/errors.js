export class StoreError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export const notFound = (what) => new StoreError(`${what} no existe`, 404);
export const conflict = (message) => new StoreError(message, 409);
