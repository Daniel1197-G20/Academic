export function uniqueBanksByCode(banks = []) {
  if (!Array.isArray(banks)) return [];
  const seen = new Set();
  return banks.filter((bank) => {
    const code = String(bank?.code ?? '').trim();
    if (!code || seen.has(code)) return false;
    seen.add(code);
    return true;
  });
}
