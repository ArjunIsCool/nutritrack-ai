const ICMR_INDIA_ADULT = {
  male: {
    fiber_g: { sedentary: 30, moderate: 40, heavy: 50 },
    iron_mg: 19, vitamin_b12_ug: 2.2, vitamin_c_mg: 80,
    calcium_mg: 1000, magnesium_mg: 440, zinc_mg: 17, iodine_ug: 140,
    vitamin_b1_mg: { sedentary: 1.4, moderate: 1.8, heavy: 2.3 },
    vitamin_b2_mg: { sedentary: 2.0, moderate: 2.5, heavy: 3.2 },
    vitamin_b3_mg: { sedentary: 14, moderate: 18, heavy: 23 },
    vitamin_b6_mg: { sedentary: 1.9, moderate: 2.4, heavy: 3.1 },
    vitamin_b9_ug_dfe: 300, vitamin_a_ug_rae: 1000, vitamin_d_ug: 15,
  },
  female: {
    fiber_g: { sedentary: 25, moderate: 30, heavy: 40 },
    iron_mg: 29, vitamin_b12_ug: 2.2, vitamin_c_mg: 65,
    calcium_mg: 1000, magnesium_mg: 370, zinc_mg: 13.2, iodine_ug: 140,
    vitamin_b1_mg: { sedentary: 1.4, moderate: 1.7, heavy: 2.2 },
    vitamin_b2_mg: { sedentary: 1.9, moderate: 2.4, heavy: 3.1 },
    vitamin_b3_mg: { sedentary: 11, moderate: 14, heavy: 18 },
    vitamin_b6_mg: { sedentary: 1.9, moderate: 1.9, heavy: 2.4 },
    vitamin_b9_ug_dfe: 220, vitamin_a_ug_rae: 840, vitamin_d_ug: 15,
  },
};

export function getNutritionReference(nutrientKey, profile = {}) {
  const age = Number(profile.age);
  if (nutrientKey === "added_sugars_g" && Number.isFinite(age) && age >= 18) {
    const sex = String(profile.sex || "").toLowerCase();
    const weight = Number(profile.weight), height = Number(profile.height);
    const activity = { sedentary: 1.2, light: 1.375, moderate: 1.55, high: 1.725 }[profile.activity] || 1.2;
    const pace = Number(profile.pace) || 0;
    const goal = String(profile.goal || "maintain");
    const bmr = 10 * weight + 6.25 * height - 5 * age + (sex === "female" ? -161 : 5);
    const energy = Number.isFinite(bmr) && Number.isFinite(weight) && Number.isFinite(height)
      ? Math.max(1500, bmr * activity + (goal === "lose" ? -pace * 7700 / 7 : goal === "gain" ? pace * 7700 / 7 : 0))
      : 2000;
    return {
      value: Math.round(energy * 0.10 / 4), unit: "g/day", kind: "upper-limit-proxy",
      label: "WHO free-sugars guidance: less than 10% of energy; added sugars are only a partial proxy",
      source: "World Health Organization",
      sourceUrl: "https://www.who.int/news-room/fact-sheets/detail/healthy-diet",
    };
  }
  if (nutrientKey === "sodium_mg" && Number.isFinite(age) && age >= 18) {
    return {
      value: 2000, unit: "mg/day", kind: "upper-limit",
      label: "WHO adult recommendation: less than 2,000 mg/day",
      source: "World Health Organization",
      sourceUrl: "https://www.who.int/news-room/fact-sheets/detail/sodium-reduction",
    };
  }
  const sex = String(profile.sex || "").toLowerCase();
  const country = String(profile.countryCode || "").toUpperCase();
  if (["US", "CA"].includes(country) && Number.isFinite(age) && age >= 19 && age <= 50 && ["male", "female"].includes(sex)) {
    const northAmerican = {
      fiber_g: sex === "male" ? 38 : 25,
      iron_mg: sex === "male" ? 8 : 18,
      vitamin_b12_ug: 2.4,
      vitamin_c_mg: sex === "male" ? 90 : 75,
    };
    const value = northAmerican[nutrientKey];
    if (Number.isFinite(value)) {
      const units = { fiber_g: "g/day", iron_mg: "mg/day", vitamin_b12_ug: "µg/day", vitamin_c_mg: "mg/day" };
      return {
        value, unit: units[nutrientKey], kind: "rda-ai",
        label: "National Academies DRI for US/Canada adults aged 19–50",
        source: "National Academies / Food and Nutrition Board Dietary Reference Intakes",
        sourceUrl: "https://www.ncbi.nlm.nih.gov/books/NBK278991/",
      };
    }
  }
  if (country !== "IN" || !Number.isFinite(age) || age < 18 || age > 60 || !ICMR_INDIA_ADULT[sex]) return null;
  const activity = ({ sedentary: "sedentary", light: "sedentary", moderate: "moderate", high: "heavy" })[profile.activity] || "sedentary";
  const values = ICMR_INDIA_ADULT[sex];
  const rawValue = values[nutrientKey];
  const value = rawValue && typeof rawValue === "object" ? rawValue[activity] : rawValue;
  if (!Number.isFinite(value)) return null;
  const units = {
    fiber_g: "g/day", iron_mg: "mg/day", vitamin_b12_ug: "µg/day", vitamin_c_mg: "mg/day",
    calcium_mg: "mg/day", magnesium_mg: "mg/day", zinc_mg: "mg/day", iodine_ug: "µg/day",
    vitamin_b1_mg: "mg/day", vitamin_b2_mg: "mg/day", vitamin_b3_mg: "mg/day",
    vitamin_b6_mg: "mg/day", vitamin_b9_ug_dfe: "µg/day", vitamin_a_ug_rae: "µg RAE/day",
    vitamin_d_ug: "µg/day",
  };
  return {
    value, unit: units[nutrientKey], kind: "rda-ai",
    label: "ICMR–NIN 2020 adult reference (activity category: " + activity + ")",
    source: "ICMR–NIN, Nutrient Requirements for Indians (2020), summary of RDA",
    sourceUrl: "https://www.fssai.gov.in/upload/advisories/2021/08/6109077a384adDirection_RDA_02_08_2021.pdf",
  };
}
