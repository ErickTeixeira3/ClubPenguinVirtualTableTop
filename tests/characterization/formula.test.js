// Caracterização (Fase 0 / migrado para engine puro na Fase 11): motor de fórmulas (src/engines/formula).
import { describe, expect, it } from "vitest";
import { buildCharacterVariableMap, evaluateFormula } from "../../src/engines/formula/index.js";

function createQueueRng(pairs) {
  const queue = pairs.map(([value, sides]) => (value - 0.5) / sides);
  return () => {
    if (queue.length === 0) throw new Error("Rolagem inesperada: a fila de dados acabou.");
    return queue.shift();
  };
}

const hero = {
  level: 3,
  defense: 12,
  resources: { hp: { current: 20, max: 25 }, mp: { current: 7, max: 10 } },
  attributes: [
    { key: "forca", label: "Força", value: 3 },
    { key: "agilidade", label: "Agilidade", value: -2 }
  ],
  skills: [{ key: "luta", name: "Luta", bonus: 5 }]
};

describe("buildCharacterVariableMap", () => {
  it("expõe atributos em lista por chave normalizada", () => {
    const vars = buildCharacterVariableMap(hero);
    expect(vars.forca).toBe(3);
    expect(vars.agilidade).toBe(-2);
  });

  it("aceita atributos em mapa (objeto com value ou número)", () => {
    const vars = buildCharacterVariableMap({
      attributes: { Presença: { value: 4, label: "Carisma" }, vigor: 2 }
    });
    expect(vars.presenca).toBe(4);
    expect(vars.vigor).toBe(2);
  });

  it("expõe perícias em lista e em mapa pela chave explícita", () => {
    expect(buildCharacterVariableMap(hero).luta).toBe(5);
    const vars = buildCharacterVariableMap({
      skills: { furtividade: { bonus: 2, label: "Furtividade Urbana" } }
    });
    expect(vars.furtividade).toBe(2);
  });

  it("expõe Defesa, vida, energia e nível com seus aliases", () => {
    const vars = buildCharacterVariableMap(hero);
    expect(vars).toMatchObject({
      defesa: 12,
      defense: 12,
      hp: 20,
      vida: 20,
      mp: 7,
      energia: 7,
      nivel: 3
    });
    expect(buildCharacterVariableMap({}).nivel).toBe(1);
    expect(buildCharacterVariableMap(null)).toEqual({});
  });
});

describe("evaluateFormula", () => {
  it("resolve variáveis, rola os dados e soma", () => {
    const rng = createQueueRng([[15, 20]]);
    const result = evaluateFormula("1d20 + @forca", hero, { rng });
    expect(result).toMatchObject({
      ok: true,
      formulaOriginal: "1d20 + @forca",
      formulaResolved: "1d20 + 3",
      expressionFinal: "15 + 3",
      total: 18,
      isCrit: false,
      isFumble: false
    });
    expect(result.diceBreakdown).toHaveLength(1);
    expect(result.diceBreakdown[0]).toMatchObject({ notation: "1d20", subtotal: 15 });
  });

  it("resolve variáveis com acento e maiúsculas pela chave normalizada", () => {
    const rng = createQueueRng([[10, 20]]);
    expect(evaluateFormula("1d20 + @Força", hero, { rng })).toMatchObject({
      ok: true,
      formulaResolved: "1d20 + 3",
      total: 13
    });
  });

  it("envolve valores negativos em parênteses", () => {
    const rng = createQueueRng([[10, 20]]);
    expect(evaluateFormula("1d20 + @agilidade", hero, { rng })).toMatchObject({
      ok: true,
      formulaResolved: "1d20 + (-2)",
      total: 8
    });
  });

  it("usa perícias, Defesa e nível como variáveis", () => {
    const rng = createQueueRng([[2, 20]]);
    expect(evaluateFormula("1d20 + @luta + @nivel", hero, { rng }).total).toBe(10);
    expect(evaluateFormula("@defesa + 2", hero).total).toBe(14);
  });

  it("respeita precedência, parênteses, sinais unários, divisão e arredonda em 2 casas", () => {
    expect(evaluateFormula("2 + 3 * 4").total).toBe(14);
    expect(evaluateFormula("(2 + 3) * 4").total).toBe(20);
    expect(evaluateFormula("-3 + 5").total).toBe(2);
    expect(evaluateFormula("7 / 2").total).toBe(3.5);
    expect(evaluateFormula("10 / 3").total).toBe(3.33);
    expect(evaluateFormula("2 * (3 + (4 - 1))").total).toBe(12);
  });

  it("soma várias expressões de dados e mantém kh/kl", () => {
    const sum = evaluateFormula("2d6 + 1d4 + 1", null, {
      rng: createQueueRng([[3, 6], [5, 6], [2, 4]])
    });
    expect(sum).toMatchObject({ ok: true, expressionFinal: "8 + 2 + 1", total: 11 });
    expect(sum.diceBreakdown).toHaveLength(2);

    expect(
      evaluateFormula("2d20kh1 + 2", null, { rng: createQueueRng([[5, 20], [17, 20]]) })
    ).toMatchObject({ ok: true, expressionFinal: "17 + 2", total: 19 });
  });

  it("sinaliza crítico e falha do d20", () => {
    expect(
      evaluateFormula("1d20 + 1", null, { rng: createQueueRng([[20, 20]]) })
    ).toMatchObject({ ok: true, total: 21, isCrit: true, isFumble: false });
    expect(
      evaluateFormula("1d20 + 1", null, { rng: createQueueRng([[1, 20]]) })
    ).toMatchObject({ ok: true, total: 2, isCrit: false, isFumble: true });
  });

  it("fórmula vazia vira 1d20", () => {
    expect(
      evaluateFormula("   ", null, { rng: createQueueRng([[9, 20]]) })
    ).toMatchObject({ ok: true, formulaOriginal: "1d20", total: 9 });
    expect(
      evaluateFormula(null, null, { rng: createQueueRng([[4, 20]]) })
    ).toMatchObject({ ok: true, formulaOriginal: "1d20", total: 4 });
  });
});
