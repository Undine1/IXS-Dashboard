function addThousandsSeparators(value) {
  return value.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

// Keep raw ERC-20 balances as integers until the final display rounding.
function formatTokenAmount(rawValue, decimals, fractionDigits = 2) {
  const raw = BigInt(rawValue);
  const negative = raw < 0n;
  const absolute = negative ? -raw : raw;
  const base = 10n ** BigInt(decimals);
  const fractionBase = 10n ** BigInt(fractionDigits);
  const rounded = (absolute * fractionBase + base / 2n) / base;
  const whole = rounded / fractionBase;
  const fraction = (rounded % fractionBase).toString().padStart(fractionDigits, '0');

  return `${negative ? '-' : ''}${addThousandsSeparators(whole.toString())}.${fraction}`;
}

module.exports = { addThousandsSeparators, formatTokenAmount };
