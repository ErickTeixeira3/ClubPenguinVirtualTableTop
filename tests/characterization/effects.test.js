// Caracterização (Fase 0 / migrado para engine puro na Fase 11): pipeline de efeitos (computeModifiedEffectValue em src/engines/combat).
import { describe, expect, it } from "vitest";
import { ERROR_CODES } from "../../src/domain/errors.js";
import { computeModifiedEffectValue } from "../../src/engines/combat/index.js";

describe("computeModifiedEffectValue", () => {
  it.each([
    ["damage", "hp", -10],
    ["heal", "hp", 10],
    ["mp_damage", "mp", -10],
    ["mp_heal", "mp", 10],
    ["utility", null, 0]
  ])("%s altera %s com o sinal do tipo", (effectType, resourceKey, resourceDelta) => {
    expect(computeModifiedEffectValue({ baseValue: 10, effectType })).toEqual({
      baseValue: 10,
      finalValue: 10,
      scaleMode: "full",
      effectType,
      resourceKey,
      resourceDelta,
      appliedModifiers: []
    });
  });

  it("tipo desconhecido lança AppError com INVALID_ENUM_VALUE", () => {
    expect(() => computeModifiedEffectValue({ baseValue: 4, effectType: "xyz" })).toThrowError(
      expect.objectContaining({ code: ERROR_CODES.INVALID_ENUM_VALUE })
    );
  });

  it("metade arredonda para baixo; base negativa vira 0", () => {
    expect(computeModifiedEffectValue({ baseValue: 11, scaleMode: "half" }).finalValue).toBe(5);
    expect(computeModifiedEffectValue({ baseValue: -5 }).finalValue).toBe(0);
  });

  it("modificadores manuais e hooks aplicam saída antes da entrada", () => {
    const result = computeModifiedEffectValue({
      baseValue: 10,
      effectType: "damage",
      manualModifiers: [
        { id: "fury", label: "Fúria", phase: "outgoing", flatDelta: 2 },
        { id: "armor", label: "Armadura", phase: "incoming", multiplier: 0.5 }
      ]
    });
    expect(result.finalValue).toBe(6);
    expect(result.appliedModifiers.map((m) => m.id)).toEqual(["fury", "armor"]);
  });

  it("modificadores manuais: sem fase contam como entrada; desligados são ignorados", () => {
    const result = computeModifiedEffectValue({
      baseValue: 10,
      manualModifiers: [
        { id: "m1", label: "Bênção", phase: "outgoing", flatDelta: 1 },
        { id: "m2", label: "Resistência", multiplier: 0.5 },
        { id: "m3", label: "Desligado", flatDelta: 50, enabled: false }
      ]
    });
    expect(result.finalValue).toBe(6);
    expect(result.appliedModifiers.map((m) => m.id)).toEqual(["m1", "m2"]);
  });

  it("arredonda o resultado e nunca fica abaixo de zero", () => {
    const halfMult = { manualModifiers: [{ id: "x", multiplier: 0.5 }] };
    expect(computeModifiedEffectValue({ baseValue: 7, ...halfMult }).finalValue).toBe(4);
    expect(computeModifiedEffectValue({ baseValue: 7, scaleMode: "half", ...halfMult }).finalValue).toBe(1);
    expect(
      computeModifiedEffectValue({ baseValue: 5, manualModifiers: [{ id: "big", flatDelta: -20 }] }).finalValue
    ).toBe(0);
  });

  it("valor personalizado ignora os modificadores das entidades e aplica só os manuais", () => {
    const custom = computeModifiedEffectValue({
      baseValue: 10,
      scaleMode: "custom",
      customValue: "7",
      manualModifiers: [{ id: "m", label: "Ajuste", phase: "outgoing", flatDelta: 1 }]
    });
    expect(custom).toMatchObject({ baseValue: 7, finalValue: 8, scaleMode: "custom", resourceDelta: -8 });
    expect(custom.appliedModifiers.map((m) => m.id)).toEqual(["m"]);

    expect(computeModifiedEffectValue({ baseValue: 9, scaleMode: "custom", customValue: "" }).finalValue).toBe(9);
  });
});
