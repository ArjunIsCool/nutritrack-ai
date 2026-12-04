import { NUTRIENTS } from './nutritionSchema.js';

const macros = {
  calories: 'energy_kcal', protein: 'protein_g', carbs: 'carbohydrate_g',
  fat: 'total_fat_g', fiber: 'fiber_g', sugar: 'total_sugars_g',
};

export function portionLabel(item) {
  return [item.quantity, item.portion].find(v => typeof v === 'string' && v.trim()) || '1 estimated portion';
}

// Apply differences to the original whole-meal estimate, which may include
// rounding or ingredients not itemised by the model.
export function adjustPortions(original, factors) {
  if (original.items.every((_, i) => factors[i] === 1)) return original;
  const items = original.items.map((item, i) => {
    const factor = factors[i];
    if (factor === 1) return item;
    const nutrients = Object.fromEntries(Object.entries(item.nutrition.nutrients).map(([key, entry]) =>
      [key, { ...entry, value: entry.value === null ? null : entry.value * factor, basis: 'item-portion' }]));
    const values = Object.fromEntries(NUTRIENTS.map(([key]) => [key, nutrients[key].value]));
    return { ...item, quantity: factor + ' × (' + portionLabel(item) + ')', portionFactor: factor,
      originalQuantity: portionLabel(item), nutrients: values,
      nutrition: { ...item.nutrition, basis: 'item-portion', nutrients },
      ...Object.fromEntries(Object.entries(macros).map(([macro, key]) => [macro, values[key]])) };
  });
  const nutrients = { ...original.nutrition.nutrients };
  for (const [key] of NUTRIENTS) {
    const entry = nutrients[key];
    let value = entry.value;
    for (const [i, item] of original.items.entries()) {
      if (value === null || factors[i] === 1) continue;
      const amount = item.nutrition.nutrients[key].value;
      value = amount === null ? null : value + amount * (factors[i] - 1);
    }
    nutrients[key] = { ...entry, value: value === null ? null : Math.max(0, value),
      ...(value === null ? { status: 'unavailable', source: null } : {}) };
  }
  return { ...original, items, nutrition: { ...original.nutrition, nutrients },
    totals: { ...original.totals, ...Object.fromEntries(Object.entries(macros).map(([macro, key]) => [macro, nutrients[key].value])) } };
}
