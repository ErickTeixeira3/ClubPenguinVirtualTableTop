import { describe, expect, it } from "vitest";
import { EFFECT_TYPES } from "../../../../src/domain/constants.js";
import { ERROR_CODES } from "../../../../src/domain/errors.js";
import * as combatBarrel from "../../../../src/engines/combat/index.js";
import { computeModifiedEffectValue } from "../../../../src/engines/combat/index.js";

describe("engines/combat/effectPipeline", () => {
  it("exports all expected combat barrel helpers", () => {
    expect(Object.keys(combatBarrel).sort()).toEqual([
      "buildTargetInfo",
      "collectCombatTriggers",
      "collectSavingThrowAssists",
      "composeSavingThrowFormula",
      "computeModifiedEffectValue",
      "evaluateDcFormula",
      "evaluatePendingHitEvaluation",
      "evaluateSavingThrowOutcome",
      "normalizeCombatEntry",
      "resolveTokenTargetData",
      "summarizeCombatEntryCosts"
    ]);
  });

  describe("computeModifiedEffectValue", () => {
    it("handles all 5 effect types, unknown fallback, and avoids -0 on zero damage", () => {
      expect(computeModifiedEffectValue()).toMatchObject({
        baseValue: 0,
        finalValue: 0,
        effectType: EFFECT_TYPES.DAMAGE,
        resourceKey: "hp"
      });
      expect(
        Object.is(
          computeModifiedEffectValue({
            baseValue: 0,
            effectType: EFFECT_TYPES.DAMAGE
          }).resourceDelta,
          0
        )
      ).toBe(true);

      expect(
        computeModifiedEffectValue({
          baseValue: 10,
          effectType: EFFECT_TYPES.HEAL
        })
      ).toMatchObject({ resourceKey: "hp", resourceDelta: 10 });

      expect(
        computeModifiedEffectValue({
          baseValue: 6,
          effectType: EFFECT_TYPES.MP_DAMAGE
        })
      ).toMatchObject({ resourceKey: "mp", resourceDelta: -6 });

      expect(
        computeModifiedEffectValue({
          baseValue: 8,
          effectType: EFFECT_TYPES.MP_HEAL
        })
      ).toMatchObject({ resourceKey: "mp", resourceDelta: 8 });

      expect(
        computeModifiedEffectValue({
          baseValue: 5,
          effectType: EFFECT_TYPES.UTILITY
        })
      ).toMatchObject({ resourceKey: null, resourceDelta: 0 });

      expect(() =>
        computeModifiedEffectValue({
          baseValue: 4,
          effectType: "unknown_type"
        })
      ).toThrowError(
        expect.objectContaining({ code: ERROR_CODES.INVALID_ENUM_VALUE })
      );
    });

    it("applies outgoing -> incoming -> hooks -> half floor math cleanly", () => {
      const res = computeModifiedEffectValue({
        baseValue: 7,
        scaleMode: "half",
        effectType: EFFECT_TYPES.DAMAGE,
        manualModifiers: [
          { id: "fury", label: "Fúria", phase: "outgoing", flatDelta: 3 },
          { id: "m_out", label: "Manual Out", phase: "outgoing", flatDelta: 2 },
          { id: "shield", label: "Escudo", phase: "incoming", flatDelta: -2, multiplier: 0.5 },
          { id: "m_in", label: "Manual In", phase: "incoming", flatDelta: -1 },
          { id: "m_off", enabled: false, flatDelta: 99 }
        ],
        modifierHooks: [
          "not_a_fn",
          () => null,
          () => ({ id: "noop", flatDelta: 0, multiplier: 1 }),
          ({ currentValue }) => ({
            id: "passive_bonus",
            label: "Passivo",
            flatDelta: currentValue > 0 ? 1 : 0,
            multiplier: NaN
          })
        ]
      });

      // 7 + 3 + 2 (out) = 12; 12 - 2 = 10 * 0.5 = 5; 5 - 1 = 4; 4 + 1 (hook) = 5; floor(5/2) = 2
      expect(res.finalValue).toBe(2);
      expect(res.resourceDelta).toBe(-2);
      expect(res.appliedModifiers).toHaveLength(5);
    });

    it("handles custom scaleMode and empty customValue fallback", () => {
      const custom = computeModifiedEffectValue({
        baseValue: 10,
        scaleMode: "custom",
        customValue: "15",
        manualModifiers: [{ id: "m1", label: "Extra", flatDelta: 3 }],
        modifierHooks: [() => ({ flatDelta: 50 })]
      });
      expect(custom.baseValue).toBe(15);
      expect(custom.finalValue).toBe(18);

      const emptyCustom = computeModifiedEffectValue({
        baseValue: 9,
        scaleMode: "custom",
        customValue: ""
      });
      expect(emptyCustom.baseValue).toBe(9);
      expect(emptyCustom.finalValue).toBe(9);
    });
  });
});
