// Caracterização (Fase 0 / migrado para engine puro na Fase 11): parser de dados (src/engines/dice).
import { describe, expect, it } from "vitest";
import { evaluateDiceToken, rollSingleDie } from "../../src/engines/dice/index.js";

function createQueueRng(pairs) {
  const queue = pairs.map(([value, sides]) => (value - 0.5) / sides);
  return () => {
    if (queue.length === 0) throw new Error("Rolagem inesperada: a fila de dados acabou.");
    return queue.shift();
  };
}

describe("evaluateDiceToken", () => {
  it("rola NdX e soma todos os dados", () => {
    const rng = createQueueRng([[3, 6], [4, 6]]);
    expect(evaluateDiceToken("2d6", rng)).toEqual({
      notation: "2d6",
      count: 2,
      sides: 6,
      keepMode: null,
      keepCount: 2,
      rawRolls: [3, 4],
      keptRolls: [3, 4],
      subtotal: 7,
      isCrit: false,
      isFumble: false
    });
  });

  it("aceita contagem omitida (d20 = 1d20) e maiúsculas", () => {
    expect(evaluateDiceToken("d20", createQueueRng([[11, 20]]))).toMatchObject({
      count: 1,
      sides: 20,
      subtotal: 11
    });
    expect(evaluateDiceToken("1D8", createQueueRng([[5, 8]]))).toMatchObject({
      count: 1,
      sides: 8,
      subtotal: 5
    });
  });

  it("kh mantém os maiores e kl os menores", () => {
    expect(evaluateDiceToken("2d20kh1", createQueueRng([[4, 20], [18, 20]]))).toMatchObject({
      keepMode: "kh",
      keepCount: 1,
      rawRolls: [4, 18],
      keptRolls: [18],
      subtotal: 18
    });
    expect(evaluateDiceToken("2d20kl1", createQueueRng([[4, 20], [18, 20]]))).toMatchObject({
      keepMode: "kl",
      keptRolls: [4],
      subtotal: 4
    });
    expect(
      evaluateDiceToken("4d6kh3", createQueueRng([[2, 6], [6, 6], [5, 6], [1, 6]]))
    ).toMatchObject({ keptRolls: [6, 5, 2], subtotal: 13 });
  });

  it("crítico e falha só com um único d20 mantido", () => {
    expect(evaluateDiceToken("1d20", createQueueRng([[20, 20]]))).toMatchObject({
      isCrit: true,
      isFumble: false
    });
    expect(evaluateDiceToken("1d20", createQueueRng([[1, 20]]))).toMatchObject({
      isCrit: false,
      isFumble: true
    });
    expect(evaluateDiceToken("2d20kh1", createQueueRng([[20, 20], [3, 20]]))).toMatchObject({
      isCrit: true
    });
    expect(evaluateDiceToken("2d20kl1", createQueueRng([[1, 20], [3, 20]]))).toMatchObject({
      isFumble: true
    });
    expect(evaluateDiceToken("2d20", createQueueRng([[20, 20], [5, 20]]))).toMatchObject({
      subtotal: 25,
      isCrit: false,
      isFumble: false
    });
    expect(evaluateDiceToken("1d6", createQueueRng([[6, 6]]))).toMatchObject({ isCrit: false });
  });

  it("limita contagem (1..100), lados (2..1000) e quantidade mantida", () => {
    const minRng = () => 0;
    expect(evaluateDiceToken("0d6", minRng)).toMatchObject({ count: 1 });
    expect(evaluateDiceToken("500d2", minRng)).toMatchObject({ count: 100, subtotal: 100 });
    expect(evaluateDiceToken("1d1", minRng)).toMatchObject({ sides: 2 });
    expect(evaluateDiceToken("1d5000", minRng)).toMatchObject({ sides: 1000 });
    expect(evaluateDiceToken("2d6kh5", minRng)).toMatchObject({ keepCount: 2 });
    expect(evaluateDiceToken("3d6kh0", minRng)).toMatchObject({ keepCount: 1 });
  });

  it("devolve null para o que não é notação de dado", () => {
    const rng = () => 0.5;
    expect(evaluateDiceToken("abc", rng)).toBeNull();
    expect(evaluateDiceToken("d", rng)).toBeNull();
    expect(evaluateDiceToken("2d", rng)).toBeNull();
    expect(evaluateDiceToken("2d6+1", rng)).toBeNull();
  });
});

describe("rollSingleDie", () => {
  it("devolve um valor entre 1 e o número de lados", () => {
    const rng = createQueueRng([[1, 6], [6, 6]]);
    expect(rollSingleDie(6, rng)).toBe(1);
    expect(rollSingleDie(6, rng)).toBe(6);
  });

  it("usa no mínimo 2 lados e 6 quando o valor é inválido", () => {
    const highRng = () => 0.99;
    expect(rollSingleDie(1, highRng)).toBe(2);
    expect(rollSingleDie("x", highRng)).toBe(6);
  });
});
