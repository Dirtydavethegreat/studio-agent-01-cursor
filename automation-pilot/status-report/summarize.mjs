export const STATUSES = Object.freeze([
  "READY",
  "RUNNING",
  "REVIEW",
  "DONE",
  "BLOCKED",
]);

const STATUS_INDEX = new Map(STATUSES.map((status, index) => [status, index]));

export function summarizeOrders(orders) {
  if (!Array.isArray(orders)) {
    throw new TypeError(
      `Expected a JSON array of work orders, received ${describe(orders)}`,
    );
  }

  const counts = {
    READY: 0,
    RUNNING: 0,
    REVIEW: 0,
    DONE: 0,
    BLOCKED: 0,
  };
  const seen = new Set();

  for (let index = 0; index < orders.length; index += 1) {
    const order = orders[index];
    if (!isPlainObject(order)) {
      throw new TypeError(`Work order at index ${index} must be an object`);
    }
    if (!isValidId(order.id)) {
      throw new TypeError(`Work order at index ${index} has an invalid id`);
    }
    if (seen.has(order.id)) {
      throw new TypeError(
        `Duplicate work order id ${JSON.stringify(order.id)}`,
      );
    }
    seen.add(order.id);
    if (!STATUS_INDEX.has(order.status)) {
      const shown = Object.hasOwn(order, "status")
        ? ` ${preview(order.status)}`
        : "";
      throw new TypeError(
        `Work order ${JSON.stringify(order.id)} has an invalid status${shown}`,
      );
    }
    counts[order.status] += 1;
  }

  return { counts, total: orders.length };
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidId(id) {
  return typeof id === "string" && id.trim().length > 0;
}

function describe(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return "array";
  return typeof value;
}

function preview(value) {
  let text;
  if (typeof value === "string") {
    text = JSON.stringify(value);
  } else {
    try {
      text = JSON.stringify(value);
    } catch {
      text = undefined;
    }
    if (text === undefined) text = String(value);
  }
  if (text.length <= 80) return text;
  return `${text.slice(0, 77)}...`;
}
