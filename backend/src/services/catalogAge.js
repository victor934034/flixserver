function availableUnder14(value) {
  const rating = String(value ?? '').trim().toUpperCase();
  if (/^(L|LIVRE|ER|G|TV-G|TV-Y|TV-Y7|PG|TV-PG|PG-13|TV-14)$/.test(rating)) return true;
  return Number.parseInt(rating, 10) <= 14;
}

module.exports = { availableUnder14 };
