// Shared deterministic cent-based pricing. The server resolves every line
// against the authoritative menu before calling this module.
export const DELIVERY_FEE = 500;
export const FREE_DELIVERY_MIN = 5000;
export const SUITE_MIN = 4000;
export const VAT_RATE = 13;
export const PROMOS = Object.freeze(['VIP15', 'SUITE10', 'FREEDEL']);
export const money = cents => new Intl.NumberFormat('en-IE', {
  style: 'currency', currency: 'EUR'
}).format(cents / 100);
export const normalizePromo = code => typeof code === 'string' ? code.trim().toUpperCase() : '';
export const lineKey = line => JSON.stringify([
  line.itemId, line.optionId, [...line.extraIds].sort(), line.notes.trim()
]);
export function getPromo(code, subtotal) {
  code = normalizePromo(code);
  if (!code) return { code: '', valid: true, discount: 0, freeDelivery: false };
  if (code === 'VIP15') return { code, valid: true, discount: Math.round(subtotal * 15 / 100), freeDelivery: false };
  if (code === 'SUITE10') {
    if (subtotal < SUITE_MIN) return { code, valid: false, discount: 0, freeDelivery: false, reason: 'SUITE10 requires a subtotal of at least €40.00.' };
    return { code, valid: true, discount: 1000, freeDelivery: false };
  }
  if (code === 'FREEDEL') return { code, valid: true, discount: 0, freeDelivery: true };
  return { code, valid: false, discount: 0, freeDelivery: false, reason: 'That promo code is not recognized.' };
}
export function lineUnit(item, line) {
  const option = item.options.find(o => o.id === line.optionId);
  if (!option) throw new Error('Invalid option.');
  return item.price + option.delta + line.extraIds.reduce((sum,id) => {
    const extra = item.extras.find(e => e.id === id);
    if (!extra) throw new Error('Invalid extra.');
    return sum + extra.delta;
  }, 0);
}
export function price(lines, promoCode = '', tip = {type:'percent', value:0}) {
  const subtotal = lines.reduce((sum,line) => sum + line.unitPrice * line.quantity, 0);
  const promotion = getPromo(promoCode, subtotal);
  const discount = promotion.discount;
  const deliveryFee = subtotal === 0 || subtotal >= FREE_DELIVERY_MIN || promotion.freeDelivery ? 0 : DELIVERY_FEE;
  const taxable = subtotal - discount;
  const vat = Math.round(taxable * VAT_RATE / 100);
  // Percentage tip is on discounted food & drink subtotal, excluding VAT/fee.
  const tipAmount = tip.type === 'custom' ? tip.value : Math.round(taxable * tip.value / 100);
  return { subtotal, discount, deliveryFee, taxable, vat, tip: tipAmount, total: taxable + deliveryFee + vat + tipAmount, promotion };
}
