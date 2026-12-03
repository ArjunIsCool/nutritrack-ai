import test from 'node:test';
import assert from 'node:assert/strict';
import { getNutritionReference } from '../src/nutritionReferences.js';

test('WHO adult sodium upper limit is available regardless of country', () => {
  const result = getNutritionReference('sodium_mg', { age: 30, countryCode: 'IN' });
  assert.equal(result.value, 2000);
  assert.equal(result.kind, 'upper-limit');
  assert.match(result.sourceUrl, /who.int/);
});

test('ICMR India adult references depend on sex and the single activity setting', () => {
  const male = getNutritionReference('fiber_g', { age: 25, sex: 'male', countryCode: 'IN', activity: 'moderate' });
  const female = getNutritionReference('iron_mg', { age: 25, sex: 'female', countryCode: 'IN' });
  assert.equal(male.value, 40);
  assert.equal(female.value, 29);
  assert.equal(getNutritionReference('vitamin_b12_ug', { age: 25, sex: 'male', countryCode: 'IN' }).value, 2.2);
});

test('National Academies references are available for supported US and Canada adult profiles', () => {
  assert.equal(getNutritionReference('fiber_g', { age: 25, sex: 'male', countryCode: 'US' }).value, 38);
  assert.equal(getNutritionReference('iron_mg', { age: 25, sex: 'female', countryCode: 'CA' }).value, 18);
  assert.equal(getNutritionReference('vitamin_c_mg', { age: 25, sex: 'female', countryCode: 'US' }).value, 75);
});

test('does not invent jurisdictional targets for unsupported countries or ages', () => {
  assert.equal(getNutritionReference('iron_mg', { age: 25, sex: 'male', countryCode: 'GB' }), null);
  assert.equal(getNutritionReference('iron_mg', { age: 70, sex: 'male', countryCode: 'IN' }), null);
  assert.equal(getNutritionReference('added_sugars_g', { age: 25, sex: 'male', countryCode: 'IN' }).kind, 'upper-limit-proxy');
});

test('ICMR India adult references include major vitamins and minerals', () => {
  const profile = { age: 25, sex: 'male', countryCode: 'IN', activity: 'moderate' };
  assert.equal(getNutritionReference('calcium_mg', profile).value, 1000);
  assert.equal(getNutritionReference('magnesium_mg', profile).value, 440);
  assert.equal(getNutritionReference('zinc_mg', profile).value, 17);
  assert.equal(getNutritionReference('iodine_ug', profile).value, 140);
  assert.equal(getNutritionReference('vitamin_b1_mg', profile).value, 1.8);
  assert.equal(getNutritionReference('vitamin_b2_mg', profile).value, 2.5);
  assert.equal(getNutritionReference('vitamin_b3_mg', profile).value, 18);
  assert.equal(getNutritionReference('vitamin_b6_mg', profile).value, 2.4);
  assert.equal(getNutritionReference('vitamin_b9_ug_dfe', profile).value, 300);
  assert.equal(getNutritionReference('vitamin_a_ug_rae', profile).value, 1000);
  assert.equal(getNutritionReference('vitamin_d_ug', profile).value, 15);
});

test('added sugar tracker clearly labels WHO free-sugar guidance as a proxy', () => {
  const result = getNutritionReference('added_sugars_g', {
    age: 25, sex: 'male', countryCode: 'IN', weight: 70, height: 175,
    activity: 'moderate', goal: 'lose', pace: 0.25,
  });
  assert.equal(result.kind, 'upper-limit-proxy');
  assert.match(result.label, /partial proxy/i);
  assert.match(result.sourceUrl, /who.int/);
  assert.ok(result.value > 0);
});

test('single activity setting maps to fibre reference categories', () => {
  assert.equal(getNutritionReference('fiber_g', { age: 25, sex: 'male', countryCode: 'IN', activity: 'sedentary' }).value, 30);
  assert.equal(getNutritionReference('fiber_g', { age: 25, sex: 'male', countryCode: 'IN', activity: 'light' }).value, 30);
  assert.equal(getNutritionReference('fiber_g', { age: 25, sex: 'male', countryCode: 'IN', activity: 'moderate' }).value, 40);
  assert.equal(getNutritionReference('fiber_g', { age: 25, sex: 'male', countryCode: 'IN', activity: 'high' }).value, 50);
});
