import { lineUnit, price, normalizePromo, lineKey } from '../shared/pricing.js';
export class ApiError extends Error {
  constructor(status, code, message, fields = {}) {
    super(message);
    Object.assign(this,{status,code,fields});
  }
}
export const fail = (status,code,message,fields) => { throw new ApiError(status,code,message,fields); };
export const validateRoom = room => {
  if (!['number','string'].includes(typeof room) || !/^\d{3,4}$/.test(String(room)) || Number(room) < 101 || Number(room) > 9999) {
    fail(422,'INVALID_ROOM','Enter a room number from 101 to 9999.',{room:'Room must be 101–9999.'});
  }
  return Number(room);
};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const boundedText = (value, max) => typeof value === 'string' && value.trim().length <= max;
export function getSlots(now = Date.now()) {
  const halfHour = 30 * 60 * 1000;
  const first = Math.ceil((now + 45 * 60 * 1000) / halfHour) * halfHour;
  return Array.from({length: 24}, (_,i) => new Date(first + i * halfHour).toISOString());
}
export function validateQuote(body, menu) {
  if(!object(body)) fail(400,'INVALID_BODY','Expected a JSON object.');
  if(!Array.isArray(body.lines) || !body.lines.length || body.lines.length > 50) {
    fail(422,'INVALID_CART','Your cart must contain between 1 and 50 distinct items.',{lines:'Add items to your cart.'});
  }
  if (body.promoCode !== undefined && (!boundedText(body.promoCode,40))) {
    fail(422,'INVALID_PROMO','Invalid promo code.',{promoCode:'Enter a valid promo code.'});
  }
  const tip = body.tip ?? {type:'percent', value:0};
  if(!object(tip) || !Number.isSafeInteger(tip.value) || !(
    (tip.type === 'percent' && [0,5,10,15].includes(tip.value)) ||
    (tip.type === 'custom' && tip.value >= 0 && tip.value <= 1000000)
  )) fail(422,'INVALID_TIP','Tip must be a supported percentage or a non-negative amount up to €10,000.',{tip:'Enter a valid tip.'});
  const merged = new Map();
  for(const input of body.lines) {
    if(!object(input)) fail(422,'INVALID_LINE','Invalid cart line.');
    const item = menu.items.find(i=>i.id===input.itemId);
    if(!item) fail(404,'UNKNOWN_ITEM','A menu item was not found.');
    if(!item.available) fail(409,'SOLD_OUT',item.name+' is currently unavailable.',{lines:item.name+' is sold out.'});
    if(!Number.isSafeInteger(input.quantity) || input.quantity<1 || input.quantity>99)
      fail(422,'INVALID_QUANTITY','Quantity must be an integer from 1 to 99.',{lines:'Invalid item quantity.'});
    if(!item.options.some(o=>o.id===input.optionId))
      fail(422,'INVALID_OPTION','Select a valid '+item.optionGroup.toLowerCase()+'.');
    if(!Array.isArray(input.extraIds) || new Set(input.extraIds).size !== input.extraIds.length ||
       input.extraIds.some(id=>!item.extras.some(e=>e.id===id)))
      fail(422,'INVALID_EXTRAS','Choose valid, unique extras.');
    if(!boundedText(input.notes ?? '',300)) fail(422,'INVALID_NOTES','Kitchen notes cannot exceed 300 characters.');
    const line = {itemId:item.id, name:item.name, optionId:input.optionId,
      optionLabel:item.options.find(o=>o.id===input.optionId).label,
      extraIds:[...input.extraIds].sort(), extraLabels:item.extras.filter(e=>input.extraIds.includes(e.id)).map(e=>e.label),
      notes:(input.notes??'').trim(), quantity:input.quantity};
    line.unitPrice = lineUnit(item,line);
    const key = lineKey(line);
    if(merged.has(key)) {
      const existing = merged.get(key);
      existing.quantity += line.quantity;
      if(existing.quantity>99) fail(422,'INVALID_QUANTITY','Maximum quantity per configuration is 99.');
    } else merged.set(key,line);
  }
  const lines = [...merged.values()].map(l=>({...l,lineTotal:l.unitPrice*l.quantity}));
  const totals = price(lines,normalizePromo(body.promoCode),tip);
  if(!totals.promotion.valid) fail(422,'PROMO_REJECTED',totals.promotion.reason,{promoCode:totals.promotion.reason});
  return {lines, totals, promoCode:totals.promotion.code, tip:{type:tip.type,value:tip.value}};
}
export function validateCheckout(body, room, menu) {
  const quote = validateQuote(body,menu);
  if(validateRoom(body.roomNumber) !== room) fail(403,'ROOM_MISMATCH','Checkout room must match the requested room.');
  const guest = body.guest, delivery = body.delivery;
  const fields = {};
  if(!object(guest) || !boundedText(guest.fullName,100) || guest.fullName.trim().length<2) fields.fullName='Enter your full name (2–100 characters).';
  if(!object(delivery) || !['asap','scheduled'].includes(delivery.type)) fields.deliveryType='Choose a delivery time.';
  if(object(delivery) && delivery.type==='scheduled') {
    const t = typeof delivery.slot === 'string' ? Date.parse(delivery.slot) : NaN;
    if(!Number.isFinite(t) || typeof delivery.slot !== 'string' || t % 1800000!==0 || t<Date.now()+40*60000 || t>Date.now()+14*3600000)
      fields.slot='Choose a currently available future time slot.';
  }
  if(!['room','card','wallet'].includes(body.paymentMethod)) fields.paymentMethod='Choose a payment method.';
  if(typeof body.ecoCutlery!=='boolean') fields.ecoCutlery='Choose your cutlery preference.';
  if(!boundedText(body.deliveryInstructions??'',500)) fields.deliveryInstructions='Instructions cannot exceed 500 characters.';
  if(Object.keys(fields).length) fail(422,'INVALID_CHECKOUT','Please correct the highlighted fields.',fields);
  return {...quote, roomNumber:room, guest:{fullName:guest.fullName.trim()},
    delivery:{type:delivery.type,slot:delivery.type==='scheduled'?new Date(delivery.slot).toISOString():null},
    paymentMethod:body.paymentMethod, ecoCutlery:body.ecoCutlery, deliveryInstructions:(body.deliveryInstructions??'').trim()};
}
