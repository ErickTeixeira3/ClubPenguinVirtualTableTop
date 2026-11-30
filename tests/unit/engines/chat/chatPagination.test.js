import { describe, expect, it } from "vitest";
import { CHAT_PAGE_SIZE } from "../../../../src/domain/constants.js";
import {
  clampPageNumber,
  compareMessagesV2,
  filterMessagesForPage,
  getMaxMessageSeq,
  getMessageTimestampMs,
  getPageForSeq,
  getPageSeqBounds,
  getTotalPages,
  parseChatInput
} from "../../../../src/engines/chat/index.js";

describe("engines/chat — chatPagination & chatCommandParser", () => {
  it("calcula total de páginas com constante CHAT_PAGE_SIZE e fallbacks seguros", () => {
    expect(CHAT_PAGE_SIZE).toBe(50);
    expect(getTotalPages(0)).toBe(1);
    expect(getTotalPages(-5)).toBe(1);
    expect(getTotalPages(null)).toBe(1);
    expect(getTotalPages(1)).toBe(1);
    expect(getTotalPages(50)).toBe(1);
    expect(getTotalPages(51)).toBe(2);
    expect(getTotalPages(2030)).toBe(41);
    expect(getTotalPages(10, 0)).toBe(1);
  });

  it("calcula limites fixos [startSeq, endSeq] de página e página por seq", () => {
    expect(getPageSeqBounds(1)).toEqual({ page: 1, startSeq: 1, endSeq: 50 });
    expect(getPageSeqBounds(20)).toEqual({
      page: 20,
      startSeq: 951,
      endSeq: 1000
    });
    expect(getPageSeqBounds(41)).toEqual({
      page: 41,
      startSeq: 2001,
      endSeq: 2050
    });
    expect(getPageSeqBounds(0)).toEqual({ page: 1, startSeq: 1, endSeq: 50 });
    expect(getPageSeqBounds(2.9, 10)).toEqual({
      page: 2,
      startSeq: 11,
      endSeq: 20
    });

    expect(getPageForSeq(1)).toBe(1);
    expect(getPageForSeq(50)).toBe(1);
    expect(getPageForSeq(51)).toBe(2);
    expect(getPageForSeq(975)).toBe(20);
    expect(getPageForSeq(0)).toBe(1);
    expect(getPageForSeq("abc")).toBe(1);
  });

  it("valida e restringe número de página digitado pelo usuário", () => {
    expect(clampPageNumber("", 41)).toBeNull();
    expect(clampPageNumber("   ", 41)).toBeNull();
    expect(clampPageNumber("abc", 41)).toBeNull();
    expect(clampPageNumber(Number.NaN, 41)).toBeNull();
    expect(clampPageNumber(0, 41)).toBe(1);
    expect(clampPageNumber(-3, 41)).toBe(1);
    expect(clampPageNumber(20, 41)).toBe(20);
    expect(clampPageNumber("25.8", 41)).toBe(25);
    expect(clampPageNumber(999, 41)).toBe(41);
    expect(clampPageNumber(3, 0)).toBe(1);
  });

  it("calcula maior seq de mensagens respeitando fallback", () => {
    expect(getMaxMessageSeq(null, 100)).toBe(100);
    expect(getMaxMessageSeq([], -5)).toBe(0);
    expect(
      getMaxMessageSeq([{ seq: 10 }, { seq: "bad" }, { seq: 42 }, { seq: 15 }], 20)
    ).toBe(42);
    expect(getMaxMessageSeq([{ seq: 5 }], 50)).toBe(50);
  });

  it("converte createdAt em timestamp ms sem usar timestampMs legado", () => {
    expect(getMessageTimestampMs(null)).toBe(0);
    expect(getMessageTimestampMs({ toMillis: () => 1234 })).toBe(1234);
    expect(getMessageTimestampMs({ toMillis: () => Number.NaN })).toBe(0);
    expect(getMessageTimestampMs(new Date(5678))).toBe(5678);
    expect(getMessageTimestampMs(new Date("invalid"))).toBe(0);
    expect(getMessageTimestampMs(9000)).toBe(9000);
    expect(
      getMessageTimestampMs({ seconds: 10, nanoseconds: 250000000 })
    ).toBe(10250);
    expect(getMessageTimestampMs({ seconds: 10 })).toBe(10000);
    expect(getMessageTimestampMs("unsupported")).toBe(0);
  });

  it("ordena mensagens por seq ascendente com desempate determinístico", () => {
    expect(compareMessagesV2({ id: "b", seq: 2 }, { id: "a", seq: 1 })).toBeGreaterThan(0);
    expect(compareMessagesV2({ id: "a", seq: 1 }, { id: "b" })).toBe(1);
    expect(compareMessagesV2({ id: "a" }, { id: "b", seq: 1 })).toBe(-1);
    expect(
      compareMessagesV2({ id: "a", createdAt: 10 }, { id: "b", createdAt: 20 })
    ).toBeLessThan(0);
    expect(compareMessagesV2({ id: "a" }, { id: "b" })).toBeLessThan(0);
    expect(compareMessagesV2({}, {})).toBe(0);
  });

  it("filtra e ordena mensagens pertencentes ao intervalo da página", () => {
    expect(filterMessagesForPage(null, 1)).toEqual([]);
    const list = [
      { id: "m51", seq: 51 },
      { id: "m50", seq: 50 },
      { id: "m1", seq: 1 },
      { id: "m_no_seq" }
    ];
    expect(filterMessagesForPage(list, 1).map((m) => m.id)).toEqual(["m1", "m50"]);
    expect(filterMessagesForPage(list, 2).map((m) => m.id)).toEqual(["m51"]);
  });

  it("faz parse de comandos /r, /roll e texto comum pelo parser único", () => {
    expect(parseChatInput(null)).toEqual({ type: "empty" });
    expect(parseChatInput("   ")).toEqual({ type: "empty" });
    expect(parseChatInput("/r   ")).toEqual({
      type: "invalid",
      command: "/r",
      error: "MISSING_EXPRESSION",
      raw: "/r"
    });
    expect(parseChatInput("/ROLL 2d6 + 3")).toEqual({
      type: "roll",
      command: "/roll",
      expression: "2d6 + 3"
    });
    expect(parseChatInput("  Olá mesa  ")).toEqual({
      type: "text",
      text: "Olá mesa"
    });
  });
});
