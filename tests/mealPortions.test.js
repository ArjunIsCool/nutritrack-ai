import assert from 'node:assert/strict';
import test from 'node:test';
import { adjustPortions } from '../src/mealPortions.js';
import { createNutritionSnapshot } from '../src/nutritionSchema.js';

const original = {
  items: [{ name: 'Rice', quantity: '100 g', calories: 130,
    nutrition: createNutritionSnapshot({energy_kcal:130, protein_g:2, sodium_mg:0}) },
    { name:'Dal', nutrition:createNutritionSnapshot({energy_kcal:100, protein_g:6}) }],
  totals: { calories:235, protein:8 },
  nutrition: createNutritionSnapshot({energy_kcal:235, protein_g:8, sodium_mg:10, vitamin_c_mg:8}),
};
test('correcting one item updates the saved item, macros and full meal snapshot', () => {
  const meal = adjustPortions(original, [0.5, 1]);
  assert.equal(meal.items[0].quantity, '0.5 × (100 g)');
  assert.equal(meal.items[0].calories, 65);
  assert.equal(meal.items[0].nutrients.energy_kcal, 65);
  assert.equal(meal.items[1], original.items[1]);
  assert.equal(meal.totals.calories, 170);
  assert.equal(meal.nutrition.nutrients.energy_kcal.value, 170);
  assert.equal(meal.totals.protein, 7);
  assert.equal(meal.nutrition.nutrients.vitamin_c_mg.value, null);
  assert.equal(meal.nutrition.nutrients.sodium_mg.value, 10);
  assert.equal(original.totals.calories, 235);
});
test('multiple changes use the original quantities and resetting restores the original estimate', () => {
  assert.equal(adjustPortions(original,[2,0.5]).totals.calories,315);
  assert.equal(adjustPortions(original,[1,1]),original);
});
