const UTC_TIMESTAMP =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,3})?(Z|[+-]00:00)$/;

export function reportDurations(records) {
  if (!Array.isArray(records)) {
    throw new TypeError(
      `Expected a JSON array of run records, received ${describe(records)}`,
    );
  }

  const seen = new Set();
  let completed = 0;
  let unfinished = 0;
  let sum = 0;
  let min = null;
  let max = null;

  for (let index = 0; index < records.length; index += 1) {
    const record = records[index];
    if (!isPlainObject(record)) {
      throw new TypeError(`Run record at index ${index} must be an object`);
    }
    if (!isValidId(record.id)) {
      throw new TypeError(`Run record at index ${index} has an invalid id`);
    }
    if (seen.has(record.id)) {
      throw new TypeError(`Duplicate run id ${JSON.stringify(record.id)}`);
    }
    seen.add(record.id);

    const start = readTimestamp(record, "start", false);
    const end = readTimestamp(record, "end", true);
    if (end === null) {
      unfinished += 1;
      continue;
    }
    if (end < start) {
      throw new TypeError(
        `Run record ${JSON.stringify(record.id)} has an end before its start`,
      );
    }

    const duration = end - start;
    if (
      !Number.isSafeInteger(duration) ||
      !Number.isSafeInteger(sum + duration)
    ) {
      throw new TypeError(
        `Run record ${JSON.stringify(record.id)} has a duration outside the safe integer millisecond range`,
      );
    }
    sum += duration;
    completed += 1;
    if (min === null || duration < min) min = duration;
    if (max === null || duration > max) max = duration;
  }

  return {
    counts: { completed, unfinished },
    durationMs:
      completed === 0
        ? { min: null, max: null, mean: null }
        : { min, max, mean: sum / completed },
  };
}

function readTimestamp(record, field, allowNull) {
  const id = JSON.stringify(record.id);
  if (!Object.hasOwn(record, field)) {
    throw new TypeError(`Run record ${id} has an invalid ${field} timestamp`);
  }
  const value = record[field];
  if (allowNull && value === null) return null;
  const parsed = parseUtcMillis(value);
  if (parsed === null) {
    throw new TypeError(
      `Run record ${id} has an invalid ${field} timestamp ${preview(value)}`,
    );
  }
  return parsed;
}

function parseUtcMillis(value) {
  if (typeof value !== "string") return null;
  const match = UTC_TIMESTAMP.exec(value);
  if (!match) return null;

  const year = Number.parseInt(match[1], 10);
  const month = Number.parseInt(match[2], 10);
  const day = Number.parseInt(match[3], 10);
  const hour = Number.parseInt(match[4], 10);
  const minute = Number.parseInt(match[5], 10);
  const second = Number.parseInt(match[6], 10);
  const fraction = match[7] ? match[7].slice(1) : "";
  const ms =
    fraction === "" ? 0 : Number.parseInt(fraction.padEnd(3, "0"), 10);

  if (
    month < 1 ||
    month > 12 ||
    day < 1 ||
    hour > 23 ||
    minute > 59 ||
    second > 59
  ) {
    return null;
  }

  // Date.UTC maps years 0–99 onto 1900–1999. Shift by one 400-year
  // Gregorian cycle so the calendar day is checked, then restore the year.
  const calendarYear = year <= 99 ? year + 400 : year;
  const utc = Date.UTC(
    calendarYear,
    month - 1,
    day,
    hour,
    minute,
    second,
    ms,
  );
  if (!Number.isSafeInteger(utc)) return null;
  const date = new Date(utc);
  if (calendarYear !== year) date.setUTCFullYear(year);
  const millis = date.getTime();
  if (!Number.isSafeInteger(millis)) return null;
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day ||
    date.getUTCHours() !== hour ||
    date.getUTCMinutes() !== minute ||
    date.getUTCSeconds() !== second ||
    date.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return millis;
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
