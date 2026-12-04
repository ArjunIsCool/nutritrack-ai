import React, { useEffect, useRef, useState } from 'react';
import { adjustPortions, portionLabel } from './mealPortions.js';
import { NUTRIENTS } from './nutritionSchema.js';

const format = value => Number.isFinite(value) ? value.toLocaleString(undefined, { maximumFractionDigits: 2 }) : '—';

export default function MealReview({ original, busy, error, onBack, onSave }) {
  const [amounts, setAmounts] = useState(() => original.items.map(() => '1'));
  const heading = useRef(null);
  useEffect(() => { heading.current.focus(); }, []);
  const factors = amounts.map(Number);
  const valid = factors.every(n => Number.isFinite(n) && n > 0);
  const meal = valid ? adjustPortions(original, factors) : original;
  const assumptions = [...new Set(original.assumptions || [])];
  return <section className="card meal-review">
    <h2 ref={heading} tabIndex={-1}>Review your meal</h2>
    <h3>{meal.meal_name}</h3>
    {original.needs_clarification && original.clarifying_question && <p className="review-question">{original.clarifying_question} Adjust the portions below, or edit the description for a new analysis.</p>}
    {assumptions.length > 0 && <div><strong>Assumptions used</strong><ul>{assumptions.map(a => <li key={a}>{a}</li>)}</ul></div>}
    {original.items.length > 0 && <section><h3>Portions eaten</h3>
      <p>Use 0.5 for half the amount shown, or 2 for double.</p>
      {original.items.map((item, i) => <label className="portion-row" key={i}>
        <span><strong>{item.name}</strong><span>{portionLabel(item)}</span></span>
        <input type="number" step="any" min="0" inputMode="decimal" aria-label={'Portion multiplier for ' + item.name}
          value={amounts[i]} disabled={busy} aria-invalid={!(factors[i] > 0)}
          onChange={e => setAmounts(amounts.map((v, index) => index === i ? e.target.value : v))}/>
      </label>)}</section>}
    {valid ? <p className="review-energy" aria-live="polite">{format(meal.totals.calories)} kcal estimated</p> : <p role="alert">Enter a portion greater than zero for each food.</p>}
    {valid && <details><summary>Nutrition details</summary>
      <dl>{NUTRIENTS.map(([key, label, unit]) => {
        const entry = meal.nutrition.nutrients[key];
        return <div key={key}><dt>{label}</dt><dd>{entry.value == null ? 'Not available' : format(entry.value) + ' ' + unit + ' · ' + entry.status}</dd></div>;
      })}</dl></details>}
    {original.assessment && <details><summary>Original AI assessment</summary><p>{original.quality}</p><p>{original.assessment}</p></details>}
    {original.products?.length > 0 && <details><summary>Product labels and sources</summary>
      {original.products.map((p,i) => <section key={i}><h4>{p.name}</h4><p>{[p.brand,p.packageSize,p.barcode,p.nutritionBasis,p.confidence].filter(Boolean).join(' · ')}</p>
        <p>{p.ingredients || 'Ingredients unavailable'}</p><p>Allergens: {p.allergens?.join(', ') || 'Not identified'}</p>
        {p.warnings?.map((w,j) => <p key={j}>{w}</p>)}{p.sources?.map((s,j) => <p key={j}><a href={s.url} target="_blank" rel="noreferrer">{s.title || s.url}</a></p>)}</section>)}</details>}
    {error && <p role="alert">{error}</p>}
    <div className="review-actions"><button className="secondary-btn" disabled={busy} onClick={onBack}>Edit meal description</button>
      <button className="primary-btn" disabled={!valid || busy} onClick={() => onSave(meal)}>{busy ? 'Saving…' : 'Save meal'}</button></div>
  </section>;
}
