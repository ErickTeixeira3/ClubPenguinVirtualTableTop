import { CHAT_PAGE_SIZE } from "../../domain/constants.js";

function normalizePageSize(pageSize) {
  const numeric = Number(pageSize);
  if (!Number.isFinite(numeric) || numeric < 1) {
    return CHAT_PAGE_SIZE;
  }
  return Math.floor(numeric);
}

export function getTotalPages(lastSeq, pageSize = CHAT_PAGE_SIZE) {
  const size = normalizePageSize(pageSize);
  const seq = Number(lastSeq);
  if (!Number.isInteger(seq) || seq <= 0) {
    return 1;
  }
  return Math.ceil(seq / size);
}

export function getPageSeqBounds(pageNumber, pageSize = CHAT_PAGE_SIZE) {
  const size = normalizePageSize(pageSize);
  const parsed = Number(pageNumber);
  const page = Number.isFinite(parsed) && parsed >= 1 ? Math.floor(parsed) : 1;
  return {
    page,
    startSeq: (page - 1) * size + 1,
    endSeq: page * size
  };
}

export function getPageForSeq(seq, pageSize = CHAT_PAGE_SIZE) {
  const size = normalizePageSize(pageSize);
  if (!Number.isInteger(seq) || seq < 1) {
    return 1;
  }
  return Math.ceil(seq / size);
}

export function clampPageNumber(pageNumber, totalPages) {
  const parsedTotal = Number(totalPages);
  const total =
    Number.isFinite(parsedTotal) && parsedTotal >= 1
      ? Math.floor(parsedTotal)
      : 1;
  if (typeof pageNumber === "string" && pageNumber.trim() === "") {
    return null;
  }
  const parsed = Number(pageNumber);
  if (!Number.isFinite(parsed)) {
    return null;
  }
  return Math.min(total, Math.max(1, Math.floor(parsed)));
}

export function getMaxMessageSeq(messages, fallback = 0) {
  let maxSeq =
    Number.isInteger(fallback) && fallback > 0 ? fallback : 0;
  if (!Array.isArray(messages)) {
    return maxSeq;
  }
  for (const msg of messages) {
    const seq = msg?.seq;
    if (Number.isInteger(seq) && seq > maxSeq) {
      maxSeq = seq;
    }
  }
  return maxSeq;
}

export function getMessageTimestampMs(createdAt) {
  if (!createdAt) return 0;
  if (typeof createdAt.toMillis === "function") {
    const ms = createdAt.toMillis();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (createdAt instanceof Date) {
    const ms = createdAt.getTime();
    return Number.isFinite(ms) ? ms : 0;
  }
  if (typeof createdAt === "number" && Number.isFinite(createdAt)) {
    return createdAt;
  }
  if (
    typeof createdAt === "object" &&
    typeof createdAt.seconds === "number" &&
    Number.isFinite(createdAt.seconds)
  ) {
    const nanos =
      typeof createdAt.nanoseconds === "number" &&
      Number.isFinite(createdAt.nanoseconds)
        ? createdAt.nanoseconds
        : 0;
    return createdAt.seconds * 1000 + Math.floor(nanos / 1e6);
  }
  return 0;
}

export function compareMessagesV2(left, right) {
  const leftSeq = left?.seq;
  const rightSeq = right?.seq;
  const leftHasSeq = Number.isInteger(leftSeq);
  const rightHasSeq = Number.isInteger(rightSeq);

  if (leftHasSeq && rightHasSeq && leftSeq !== rightSeq) {
    return leftSeq - rightSeq;
  }
  if (leftHasSeq && !rightHasSeq) return 1;
  if (!leftHasSeq && rightHasSeq) return -1;

  const byTime =
    getMessageTimestampMs(left?.createdAt) -
    getMessageTimestampMs(right?.createdAt);
  if (byTime !== 0) return byTime;

  return String(left?.id || "").localeCompare(String(right?.id || ""));
}

export function filterMessagesForPage(
  messages,
  pageNumber,
  pageSize = CHAT_PAGE_SIZE
) {
  if (!Array.isArray(messages) || messages.length === 0) {
    return [];
  }
  const { startSeq, endSeq } = getPageSeqBounds(pageNumber, pageSize);
  return messages
    .filter(
      (msg) =>
        Number.isInteger(msg?.seq) &&
        msg.seq >= startSeq &&
        msg.seq <= endSeq
    )
    .sort(compareMessagesV2);
}
