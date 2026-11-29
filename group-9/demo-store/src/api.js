// Every call from the shop goes to our own store server (/store-api), never straight to Aerrand.
// Errors come back in Aerrand's shape: { error: { code, message, details } }.

export class StoreError extends Error {
  constructor(code, message, details) {
    super(message);
    this.code = code;
    this.details = details || {};
  }
}

export async function storeApi(path, { method = "GET", body } = {}) {
  let response;
  try {
    response = await fetch(`/store-api${path}`, {
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new StoreError("store_server_down", "Can't reach the store server. Is `npm run dev` running?");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (!data?.error) throw new StoreError("store_server_down", "The store server didn't answer. It may be restarting: try again in a moment. If it keeps happening, check that `npm run dev` is running.");
    throw new StoreError(data.error.code, data.error.message, data.error.details);
  }
  return data;
}

export const money = (amount) => `$${Number(amount).toFixed(2)}`;
