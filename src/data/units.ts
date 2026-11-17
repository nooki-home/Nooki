/** Pack-size and unit-price helpers (architecture §3 unit price fields). */
import type { BaseUnit, DisplayBasis, PackSize, PackUnit, UnitPrice } from '../domain/types.ts';
import { round } from './helpers.ts';

const UNIT_FACTOR: Record<PackUnit, { base: BaseUnit; factor: number }> = {
  g: { base: 'g', factor: 1 },
  kg: { base: 'g', factor: 1000 },
  ml: { base: 'ml', factor: 1 },
  l: { base: 'ml', factor: 1000 },
  unit: { base: 'unit', factor: 1 },
};
const UNIT_LABEL: Record<PackUnit, string> = { g: 'g', kg: 'kg', ml: 'ml', l: 'L', unit: 'pcs' };

export function makePackSize(packQuantity: number, packUnit: PackUnit, packCount = 1, labelUnit?: string): PackSize {
  const { base, factor } = UNIT_FACTOR[packUnit];
  const unitText = labelUnit ?? UNIT_LABEL[packUnit];
  return {
    packQuantity,
    packUnit,
    packCount,
    baseUnit: base,
    baseQuantity: round(packQuantity * factor * packCount, 3),
    label: `${packCount > 1 ? `${packCount} × ` : ''}${packQuantity} ${unitText}`,
  };
}

export function displayBasisFor(baseUnit: BaseUnit): DisplayBasis {
  if (baseUnit === 'g') return { baseUnit, per: 100, label: 'per 100 g' };
  if (baseUnit === 'ml') return { baseUnit, per: 100, label: 'per 100 ml' };
  return { baseUnit, per: 1, label: 'per unit' };
}

export function makeUnitPrice(perBaseUnit: number, baseUnit: BaseUnit): UnitPrice {
  const displayBasis = displayBasisFor(baseUnit);
  return {
    perBaseUnit: round(perBaseUnit, 8),
    baseUnit,
    displayValue: round(perBaseUnit * displayBasis.per, 4),
    displayBasis,
  };
}

/** Unit price for `totalPrice` SGD buying `baseQuantity` base units. */
export function unitPriceFor(totalPrice: number, baseQuantity: number, baseUnit: BaseUnit): UnitPrice {
  return makeUnitPrice(totalPrice / baseQuantity, baseUnit);
}
