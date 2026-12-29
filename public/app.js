import { money, lineKey, lineUnit, price, FREE_DELIVERY_MIN, getPromo, normalizePromo } from '/shared/pricing.js';

const $ = selector => document.querySelector(selector);
const brand = 'ChatGPT Grand Hotel — In-Room Dining';
const stages = ['Order Received','Kitchen Preparing','On the Way','Delivered'];
const closed = order => ['Delivered','Cancelled'].includes(order.status);
const validRoom = value => /^\d{3,4}$/.test(String(value)) && Number(value)>=101 && Number(value)<=9999;
const e = value => String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char]);
const date = value => value ? new Date(value).toLocaleString([], {dateStyle:'medium',timeStyle:'short'}) : '—';
const shortId = id => '#'+id.slice(0,12);
function readStorage(key,fallback) {
  try {const value=localStorage.getItem(key);return value===null?fallback:JSON.parse(value);}
  catch{return fallback;}
}
function writeStorage(key,value) {
  try{localStorage.setItem(key,JSON.stringify(value));}catch{/* In-memory fallback for restricted storage */}
}
const savedRoom=readStorage('grand.room',204);
const state={
  room:validRoom(savedRoom)?Number(savedRoom):204,
  menu:null,kitchen:null,orders:[],activeCount:0,ordersLoaded:false,orderError:'',category:'All',search:'',diet:new Set(),sort:'featured',
  view:'menu',selectedOrder:null,cartNotice:'',drawerMode:'cart',busy:false,orderBusy:false,modalType:null,
  cartCache:new Map(),orderRequest:0,toastTimer:null,checkout:null,confirmation:null
};
const defaultCart=()=>({lines:[],promoCode:'',tip:{type:'percent',value:0}});
function cart(room=state.room) {
  if(!state.cartCache.has(room)){
    const value=readStorage('grand.cart.'+room,defaultCart());
    const safe=defaultCart();
    if(value && Array.isArray(value.lines)){
      safe.lines=value.lines.filter(l=>l && typeof l.itemId==='string' && typeof l.optionId==='string' &&
        Array.isArray(l.extraIds) && l.extraIds.every(x=>typeof x==='string') && typeof l.notes==='string' &&
        Number.isSafeInteger(l.quantity) && l.quantity>=1 && l.quantity<=99).map(l=>({itemId:l.itemId,optionId:l.optionId,extraIds:[...new Set(l.extraIds)].sort(),notes:l.notes.slice(0,300),quantity:l.quantity}));
      safe.promoCode=normalizePromo(value.promoCode);
      const tip=value.tip;
      if(tip && Number.isSafeInteger(tip.value) && ((tip.type==='percent'&&[0,5,10,15].includes(tip.value)) ||
        (tip.type==='custom'&&tip.value>=0&&tip.value<=1000000))) safe.tip=tip;
    }
    state.cartCache.set(room,safe);
  }
  return state.cartCache.get(room);
}
const itemById=id=>state.menu?.items.find(i=>i.id===id);
function resolvedCart(room=state.room) {
  const result=[];
  for(const line of cart(room).lines){
    const item=itemById(line.itemId);
    if(!item)continue;
    try{result.push({...line,item,unitPrice:lineUnit(item,line)});}catch{/* invalid saved options omitted until menu sync */}
  }
  return result;
}
const totals=()=>price(resolvedCart(),cart().promoCode,cart().tip);
function saveCart(room=state.room) {
  writeStorage('grand.cart.'+room,cart(room));
  if(room===state.room)renderHeader();
}
function repairCart(){
  if(!state.menu)return;
  const previous=cart().lines.length;
  cart().lines=cart().lines.filter(l=> {
    const item=itemById(l.itemId);
    return item && item.options.some(o=>o.id===l.optionId) && l.extraIds.every(id=>item.extras.some(x=>x.id===id));
  });
  if(cart().lines.length!==previous)state.cartNotice='Some saved configurations are no longer available and were removed.';
  checkPromo();
  saveCart();
}
function checkPromo() {
  const promo=getPromo(cart().promoCode,price(resolvedCart()).subtotal);
  if(!promo.valid) {
    cart().promoCode='';
    state.cartNotice=promo.reason+' The discount was removed.';
    toast(state.cartNotice);
  }
}
function changedCart(){
  checkPromo();saveCart();if($('#drawer').open && state.drawerMode==='cart')renderCart();
}
function addLine(line,room=state.room){
  const c=cart(room), key=lineKey(line);
  const old=c.lines.find(l=>lineKey(l)===key);
  if(!old && c.lines.length>=50)return false;
  if(old && old.quantity+line.quantity>99)return false;
  if(old)old.quantity+=line.quantity;else c.lines.push(line);
  return true;
}
async function api(path,body,method=body===undefined?'GET':'POST'){
  let response;
  try {
    response=await fetch('/api'+path,{method,headers:body===undefined?{}:{'Content-Type':'application/json'},body:body===undefined?undefined:JSON.stringify(body),cache:'no-store',signal:AbortSignal.timeout(12000)});
  } catch {
    throw new Error('Unable to reach the hotel service. Please check your connection and try again.');
  }
  let payload;
  try{payload=await response.json();}catch{throw new Error('The hotel service returned an unexpected response. Please try again.');}
  if(!response.ok){
    const error=new Error(payload?.error?.message || 'Request failed. Please try again.');
    error.fields=payload?.error?.fields||{};error.code=payload?.error?.code;error.status=response.status;throw error;
  }
  return payload;
}
function toast(message){
  const el=$('#toast');el.textContent=message;el.classList.add('show');
  clearTimeout(state.toastTimer);state.toastTimer=setTimeout(()=>el.classList.remove('show'),4000);
}
function renderHeader() {
  $('#room-label').textContent='Room '+state.room;
  const lines=resolvedCart(),count=cart().lines.reduce((n,l)=>n+l.quantity,0);
  $('#cart-count').textContent=count;
  $('#cart-subtotal').textContent=' · '+money(price(lines).subtotal);
  $('#cart-button').setAttribute('aria-label','Open cart, '+count+' items, '+money(price(lines).subtotal));
  $('#order-count').textContent=state.ordersLoaded?state.activeCount:'…';
  $('#nav-orders').setAttribute('aria-label','My Orders, '+(state.ordersLoaded?state.activeCount:'loading')+' active orders');
  const k=state.kitchen;
  $('#kitchen-status').innerHTML=k?'<span class="status-dot '+(k.open?'open':'')+'"></span>'+e(k.open?'Kitchen open · Est. '+k.estimate:'Kitchen closed'):'<span class="status-dot"></span> Kitchen status unavailable';
}
function setView(view){
  state.view=view;
  $('#menu-view').hidden=view!=='menu';$('#orders-view').hidden=view!=='orders';
  for(const v of ['menu','orders']){
    const el=$('#nav-'+v);el.classList.toggle('active',v===view);
    if(v===view)el.setAttribute('aria-current','page');else el.removeAttribute('aria-current');
  }
  if(view==='orders'){renderOrders();loadOrders();}
}
function closeDialogs(){
  if($('#modal').open)$('#modal').close();
  if($('#drawer').open)$('#drawer').close();
}
function browseMenu(){
  closeDialogs();state.selectedOrder=null;state.confirmation=null;setView('menu');
  window.scrollTo({top:0,behavior:'auto'});$('#nav-menu').focus();
}
function openDialog(selector,content){
  const dialog=$(selector), target=selector==='#modal'?'#modal-content':'#drawer-content';
  const scroll=dialog.open ? dialog.querySelector('.dialog-body')?.scrollTop : 0;
  $(target).innerHTML=content;
  if(!dialog.open)dialog.showModal();
  else if(scroll) {const body=dialog.querySelector('.dialog-body');if(body)body.scrollTop=scroll;}
}
const closeButton=target=>'<button class="icon-btn" type="button" aria-label="Close '+(target==='drawer'?'cart':'dialog')+'" data-close="'+target+'">×</button>';
const dialogHead=(target,title,subtitle='')=>'<div class="dialog-head"><div><h2 id="'+target+'-heading">'+e(title)+'</h2>'+(subtitle?'<p class="muted">'+e(subtitle)+'</p>':'')+'</div>'+closeButton(target)+'</div>';
function artwork(item,extra=''){
  return '<div class="food-art '+extra+'" role="img" aria-label="'+e(item.name)+'"><span aria-hidden="true">'+e(item.emoji)+'</span><div class="art-tile art'+Number(item.artIndex)+'" aria-hidden="true"></div>'+
    (extra?'':!item.available?'<span class="art-label sold">Sold out</span>':item.featured?'<span class="art-label">Chef’s selection</span>':'')+'</div>';
}
const diets=['Vegetarian','Vegan','Gluten-Free','Dairy-Free','Spicy'];
function renderFilters(){
  if(!state.menu)return;
  $('#categories').innerHTML=['All',...state.menu.categories].map(cat=>'<button class="chip" data-category="'+e(cat)+'" aria-pressed="'+(cat===state.category)+'">'+e(cat==='All'?'All dishes':cat)+'</button>').join('');
  $('#diet-filters').innerHTML=diets.map(d=>'<button class="chip" data-diet="'+e(d)+'" aria-pressed="'+state.diet.has(d)+'">'+e(d)+'</button>').join('');
  $('#clear-filters').hidden=!state.diet.size&&!state.search&&state.category==='All';
}
function renderMenu(){
  if(!state.menu)return;
  renderFilters();
  const search=state.search.trim().toLowerCase();
  let items=state.menu.items.filter(i=>(state.category==='All'||i.category===state.category)&&
    (!search||[i.name,i.description,i.category,...i.dietary].join(' ').toLowerCase().includes(search))&&
    [...state.diet].every(d=>i.dietary.includes(d)));
  items=items.slice().sort((a,b)=>state.sort==='price'?a.price-b.price:state.sort==='prep'?a.prepMinutes-b.prepMinutes:Number(b.featured)-Number(a.featured));
  $('#result-count').textContent=items.length+' '+(items.length===1?'dish':'dishes');
  $('#menu-grid').setAttribute('aria-busy','false');
  $('#menu-grid').innerHTML=items.length?items.map(item=>'<article class="menu-card">'+artwork(item)+'<div class="card-copy"><div class="card-top"><h3>'+e(item.name)+'</h3><span class="price">'+money(item.price)+'</span></div><p class="description">'+e(item.description)+'</p><div class="badges">'+item.dietary.map(d=>'<span class="diet-badge">'+e(d)+'</span>').join('')+'</div><div class="card-foot"><span class="prep">◷ '+item.prepMinutes+' min</span><button class="add-button" data-add="'+e(item.id)+'" aria-label="'+e((item.available?'Customize ':'Sold out: ')+item.name)+'" '+(!item.available?'disabled':'')+'>'+(item.available?'+ Customize':'Unavailable')+'</button></div></div></article>').join(''):
    '<div class="empty"><h3>No matching dishes</h3><p>Try a different search or dietary preference.</p><button class="button secondary" data-reset>Clear filters</button></div>';
}
async function loadMenu(){
  try{state.menu=await api('/menu');repairCart();renderMenu();renderHeader();if($('#drawer').open&&state.drawerMode==='cart')renderCart();}
  catch(error){$('#menu-grid').setAttribute('aria-busy','false');$('#menu-grid').innerHTML='<div class="empty"><h3>Menu unavailable</h3><p>'+e(error.message)+'</p><button class="button secondary" data-retry-menu>Retry menu</button></div>';$('#result-count').textContent='Unable to load menu';}
}
async function loadKitchen(){
  try{state.kitchen=await api('/kitchen');}
  catch{state.kitchen=null;}
  renderHeader();
}
async function loadOrders({quiet=false}={}){
  const room=state.room,seq=++state.orderRequest;
  try{
    const reply=await api('/rooms/'+room+'/orders');
    if(room!==state.room||seq!==state.orderRequest)return;
    const different=JSON.stringify(reply.orders)!==JSON.stringify(state.orders)||!state.ordersLoaded||state.orderError;
    state.orders=reply.orders;state.activeCount=reply.activeCount;state.ordersLoaded=true;state.orderError='';
    renderHeader();
    if(state.view==='orders' && (!quiet||different))renderOrders();
  }catch(error){
    if(room!==state.room||seq!==state.orderRequest)return;
    state.orderError=error.message;state.ordersLoaded=false;renderHeader();
    if(state.view==='orders')renderOrders();
  }
}
function resetFilters(){
  state.category='All';state.diet.clear();state.search='';$('#search').value='';renderMenu();
}
function openRoom(){
  state.modalType='room';
  openDialog('#modal',dialogHead('modal','Switch room','Choose the room you are staying in.')+
    '<form id="room-form" novalidate><div class="dialog-body"><div class="field"><label for="room-number">Room number</label><input id="room-number" aria-describedby="room-error" type="number" inputmode="numeric" min="101" max="9999" step="1" value="'+state.room+'" required><small>101–9999. Each room has its own cart and orders.</small><span class="field-error" id="room-error" role="alert"></span></div></div><div class="dialog-footer"><button class="button primary full" type="submit">Switch room</button></div></form>');
  $('#room-number').focus();
  $('#room-form').onsubmit=event=>{
    event.preventDefault();
    const value=$('#room-number').value;
    if(!validRoom(value)){$('#room-number').setAttribute('aria-invalid','true');$('#room-error').textContent='Enter a room number between 101 and 9999.';return;}
    closeDialogs();state.room=Number(value);writeStorage('grand.room',state.room);state.orders=[];state.activeCount=0;state.ordersLoaded=false;state.orderError='';state.selectedOrder=null;state.confirmation=null;state.cartNotice='';state.checkout=null;repairCart();renderHeader();
    if(state.view==='orders')renderOrders();
    loadOrders();toast('Switched to Room '+state.room);
  };
}
function quantityHtml(value,scope,index=''){
  return '<div class="quantity"><button type="button" data-qty="'+scope+'" data-index="'+index+'" data-delta="-1" aria-label="Decrease quantity" '+(value<=1?'disabled':'')+'>−</button><output aria-label="Quantity" id="'+scope+'-quantity'+index+'">'+value+'</output><button type="button" data-qty="'+scope+'" data-index="'+index+'" data-delta="1" aria-label="Increase quantity" '+(value>=99?'disabled':'')+'>+</button></div>';
}
let customization=null;
function openCustomize(id){
  const item=itemById(id);
  if(!item?.available){toast('This item is currently unavailable.');return;}
  customization={item,room:state.room,quantity:1};
  state.modalType='custom';
  openDialog('#modal',dialogHead('modal',item.name,money(item.price)+' · '+item.prepMinutes+' min')+
    '<form id="custom-form"><div class="dialog-body">'+artwork(item,'custom-art')+'<p class="custom-intro muted">'+e(item.description)+'</p><fieldset><legend>'+e(item.optionGroup)+' <span class="hint">· Required</span></legend>'+item.options.map((o,i)=>'<label class="choice"><input required type="radio" name="option" value="'+e(o.id)+'" '+(i===0?'checked':'')+'><span>'+e(o.label)+'</span><span>'+(o.delta?'+'+money(o.delta):'Included')+'</span></label>').join('')+'</fieldset><fieldset><legend>Add extras <span class="hint">· Optional</span></legend>'+item.extras.map(o=>'<label class="choice"><input type="checkbox" name="extra" value="'+e(o.id)+'"><span>'+e(o.label)+'</span><span>'+(o.delta?'+'+money(o.delta):'Included')+'</span></label>').join('')+'</fieldset><div class="field"><label for="kitchen-notes">Kitchen / allergy notes</label><textarea id="kitchen-notes" maxlength="300" placeholder="Any special requests?"></textarea><small>For serious allergies, please contact the kitchen directly.</small></div><div id="custom-error" role="alert" class="field-error"></div><div class="qty-row"><strong>Quantity</strong>'+quantityHtml(1,'custom')+'</div></div><div class="dialog-footer"><button type="submit" class="button primary full" id="custom-add">Add to Cart — '+money(item.price)+'</button></div></form>');
  const form=$('#custom-form');
  function configuration(){
    return {itemId:item.id,optionId:form.querySelector('[name="option"]:checked')?.value,
      extraIds:[...form.querySelectorAll('[name="extra"]:checked')].map(x=>x.value).sort(),
      notes:$('#kitchen-notes').value.trim(),quantity:customization.quantity};
  }
  customization.update=()=>{
    $('#custom-quantity').textContent=customization.quantity;
    const buttons=form.querySelectorAll('[data-qty="custom"]');
    buttons[0].disabled=customization.quantity===1;buttons[1].disabled=customization.quantity===99;
    $('#custom-add').textContent='Add to Cart — '+money(lineUnit(item,configuration())*customization.quantity);
  };
  form.addEventListener('change',customization.update);
  form.onsubmit=event=>{
    event.preventDefault();
    if(state.room!==customization.room)return;
    if(!addLine(configuration())){$('#custom-error').textContent='Cart limit reached (99 per configuration, 50 configurations).';return;}
    changedCart();$('#modal').close();toast(item.name+' added to Room '+state.room+' cart.');
  };
}
function pricingHtml(p,showTotal=true){
  return '<div class="pricing"><div class="price-row"><span>Subtotal</span><strong>'+money(p.subtotal)+'</strong></div>'+
    '<div class="price-row"><span>Discount'+(p.promotion.code?' · '+e(p.promotion.code):'')+'</span><span>−'+money(p.discount)+'</span></div>'+
    '<div class="price-row"><span>Room delivery</span><span>'+(p.deliveryFee?money(p.deliveryFee):'Free')+'</span></div>'+
    '<div class="price-row"><span>VAT (13%)<br><small>13% × (subtotal − discount)</small></span><span>'+money(p.vat)+'</span></div>'+
    '<div class="price-row"><span>Tip</span><span>'+money(p.tip)+'</span></div>'+
    (showTotal?'<div class="price-row total"><span>Grand total</span><span>'+money(p.total)+'</span></div>':'')+'</div>';
}
function renderCart(){
  if(!state.menu){openDialog('#drawer',dialogHead('drawer','Your cart','Room '+state.room)+'<div class="dialog-body"><div class="empty"><p>Menu is loading or unavailable.</p><button class="button secondary" data-retry-menu>Retry menu</button></div></div>');return;}
  const c=cart(),lines=resolvedCart(),p=totals(),remain=Math.max(0,FREE_DELIVERY_MIN-p.subtotal);
  if(!lines.length){
    openDialog('#drawer',dialogHead('drawer','Your cart','Room '+state.room)+'<div class="dialog-body"><div class="empty"><h3>Your cart is empty</h3><p>Find something delicious on our menu.</p><button class="button primary" data-menu>Browse menu</button></div>'+(state.cartNotice?'<div class="banner">'+e(state.cartNotice)+'</div>':'')+'</div>');return;
  }
  openDialog('#drawer',dialogHead('drawer','Your cart','Room '+state.room)+
  '<div class="dialog-body"><div class="cart-toolbar"><strong>'+c.lines.reduce((a,l)=>a+l.quantity,0)+' items</strong><button class="link-button" data-clear-cart>Clear cart</button></div>'+
    (state.cartNotice?'<div class="banner" role="status">'+e(state.cartNotice)+' <button class="link-button" data-dismiss-notice>Dismiss</button></div>':'')+
    '<div class="hint">'+(remain===0?'You’ve unlocked free delivery.':p.promotion.freeDelivery?'Delivery waived with FREEDEL.':'Add '+money(remain)+' more for free delivery.')+'</div><div class="progress"><progress aria-label="Free delivery progress" max="5000" value="'+Math.min(5000,p.subtotal)+'"></progress></div>'+
    lines.map((line,i)=>'<div class="cart-line">'+artwork(line.item,'cart-art')+'<div><div class="line-head"><span class="line-title">'+e(line.item.name)+'</span><strong>'+money(line.unitPrice*line.quantity)+'</strong></div><p class="line-note">'+e(line.item.options.find(o=>o.id===line.optionId).label)+(line.extraIds.length?' · '+e(line.item.extras.filter(o=>line.extraIds.includes(o.id)).map(o=>o.label).join(', ')):'')+'</p>'+
      (line.notes?'<p class="line-note">Notes: '+e(line.notes)+'</p>':'')+(!line.item.available?'<p class="field-error">Sold out — remove to continue.</p>':'')+
      '<div class="line-actions">'+quantityHtml(line.quantity,'cart',i)+'<button class="link-button" data-remove="'+i+'" aria-label="Remove '+e(line.item.name)+'">Remove</button></div></div></div>').join('')+
    '<div class="field"><label for="promo-input">Promo code</label><form class="promo-row" id="promo-form"><input id="promo-input" aria-describedby="promo-error" type="text" maxlength="40" value="'+e(c.promoCode)+'" placeholder="Enter code" autocomplete="off"><button type="submit" class="button secondary" id="apply-promo">Apply</button>'+(c.promoCode?'<button type="button" class="link-button" data-remove-promo>Remove</button>':'')+'</form><div class="field-error" id="promo-error" role="alert"></div><p class="promo-hint">Demo Promo Codes: VIP15 · SUITE10 · FREEDEL</p></div>'+
    '<fieldset><legend>Add a tip <span class="hint">· Optional</span></legend><div class="tip-options">'+[0,5,10,15].map(t=>'<button type="button" class="chip" data-tip="'+t+'" aria-pressed="'+(c.tip.type==='percent'&&c.tip.value===t)+'">'+t+'%</button>').join('')+'<button type="button" class="chip" data-tip="custom" aria-pressed="'+(c.tip.type==='custom')+'">Custom</button></div>'+
    (c.tip.type==='custom'?'<div class="field"><label for="custom-tip">Custom tip (€)</label><input id="custom-tip" aria-describedby="tip-error" type="number" inputmode="decimal" min="0" max="10000" step=".01" value="'+(c.tip.value/100).toFixed(2)+'"><span class="field-error" id="tip-error"></span></div>':'')+'<small class="hint">Percentage tip applies to subtotal after discount.</small></fieldset><div id="cart-pricing">'+pricingHtml(p)+'</div></div>'+
    '<div class="dialog-footer"><button class="button primary full" data-checkout '+(lines.some(l=>!l.item.available)?'disabled':'')+' id="checkout-button">Checkout — '+money(p.total)+'</button><button class="link-button full" data-menu>Continue browsing</button></div>');
  $('#promo-form').onsubmit=applyPromo;
  $('#custom-tip')?.addEventListener('input',event=>{
    const v=event.target.value;
    if(!/^\d+(?:\.\d{0,2})?$/.test(v)||Number(v)>10000){$('#tip-error').textContent='Enter a non-negative amount up to €10,000 with up to 2 decimals.';event.target.setAttribute('aria-invalid','true');$('#checkout-button').disabled=true;return;}
    const [whole,fraction='']=v.split('.');
    c.tip={type:'custom',value:Number(whole)*100+Number((fraction+'00').slice(0,2))};
    event.target.removeAttribute('aria-invalid');$('#tip-error').textContent='';saveCart();
    const p=totals();$('#cart-pricing').innerHTML=pricingHtml(p);$('#checkout-button').textContent='Checkout — '+money(p.total);$('#checkout-button').disabled=lines.some(l=>!l.item.available);
  });
}
function quotePayload(room=state.room){
  const c=cart(room);
  return {lines:c.lines.map(l=>({...l,extraIds:[...l.extraIds]})),promoCode:c.promoCode,tip:{...c.tip}};
}
async function applyPromo(event){
  event.preventDefault();
  const room=state.room, code=normalizePromo($('#promo-input').value), button=$('#apply-promo'), snapshot=JSON.stringify(quotePayload(room));
  button.disabled=true;button.textContent='Checking…';$('#promo-error').textContent='';
  try{
    await api('/quote',{...quotePayload(room),promoCode:code});
    if(state.room!==room||JSON.stringify(quotePayload(room))!==snapshot||!$('#drawer').open||state.drawerMode!=='cart')return;
    cart().promoCode=code;state.cartNotice=code?'Promo '+code+' applied.':'Promo removed.';changedCart();
  }catch(error){if(state.room===room&&$('#promo-error'))$('#promo-error').textContent=error.message;}
  finally{if(button.isConnected){button.disabled=false;button.textContent='Apply';}}
}
function openCart(){state.drawerMode='cart';state.checkout=null;renderCart();const body=$('#drawer').querySelector('.dialog-body');if(body)body.scrollTop=0;}
function renderCheckout(){
  const checkout=state.checkout,p=totals();
  openDialog('#drawer',dialogHead('drawer','Checkout','ChatGPT Grand Hotel · Room '+state.room)+
    '<form id="checkout-form" class="checkout-form" novalidate><div class="dialog-body"><button class="link-button" type="button" data-back-cart>← Back to cart</button><div id="checkout-error" role="alert"></div><div class="field"><label for="full-name">Guest full name</label><input id="full-name" aria-describedby="err-fullName" name="fullName" autocomplete="name" maxlength="100" required value="'+e(checkout.fullName||'')+'" placeholder="Full name"><span class="field-error" id="err-fullName"></span></div>'+
    '<div class="field"><label for="checkout-room">Room number</label><input id="checkout-room" aria-describedby="err-room" name="room" value="'+state.room+'" type="number" min="101" max="9999" required readonly><small>To change rooms, use the room switcher before checkout.</small><span class="field-error" id="err-room"></span></div>'+
    '<fieldset><legend>Delivery time</legend><label class="choice"><input type="radio" name="deliveryType" value="asap" '+(checkout.deliveryType==='asap'?'checked':'')+' required><span>Deliver ASAP</span><span>'+e(state.kitchen?.estimate||'As soon as possible')+'</span></label><label class="choice"><input type="radio" name="deliveryType" value="scheduled" '+(checkout.deliveryType==='scheduled'?'checked':'')+'><span>Schedule for later</span></label><span class="field-error" id="err-deliveryType"></span><div class="field" id="slot-field" '+(checkout.deliveryType!=='scheduled'?'hidden':'')+'><label for="delivery-slot">Select time slot</label><select id="delivery-slot" aria-describedby="err-slot" name="slot"><option value="">Choose a time</option>'+ (state.kitchen?.slots||[]).map(slot=>'<option value="'+e(slot)+'" '+(checkout.slot===slot?'selected':'')+'>'+e(date(slot))+'</option>').join('')+'</select><span class="field-error" id="err-slot"></span></div></fieldset>'+
    '<fieldset><legend>Payment method</legend>'+[['room','Charge to Room'],['card','Card on Delivery'],['wallet','Digital Wallet']].map(([value,label])=>'<label class="choice"><input type="radio" name="paymentMethod" value="'+value+'" '+(checkout.paymentMethod===value?'checked':'')+' required><span>'+label+'</span></label>').join('')+'<span class="field-error" id="err-paymentMethod"></span><p class="hint">Demo payment selection only. No payment is processed.</p></fieldset>'+
    '<label class="checkbox-row"><input type="checkbox" id="eco-cutlery" '+(checkout.ecoCutlery?'checked':'')+'><span><strong>Eco cutlery</strong><br><span class="hint">Skip disposable cutlery to reduce waste.</span></span></label>'+
    '<div class="field"><label for="delivery-instructions">Delivery instructions <span class="hint">· Optional</span></label><textarea id="delivery-instructions" aria-describedby="err-deliveryInstructions" maxlength="500" placeholder="Knock quietly, leave outside the door…">'+e(checkout.instructions||'')+'</textarea><span class="field-error" id="err-deliveryInstructions"></span></div>'+
    '<h3>Order summary</h3>'+resolvedCart().map(l=>'<div class="price-row"><span>'+l.quantity+' × '+e(l.item.name)+'</span><span>'+money(l.unitPrice*l.quantity)+'</span></div>').join('')+pricingHtml(p)+'</div>'+
    '<div class="dialog-footer"><button class="button primary full" id="place-order" type="submit">Place order — '+money(p.total)+'</button><p class="hint">You can cancel until the kitchen begins preparing your order.</p></div></form>');
  const form=$('#checkout-form');
  form.addEventListener('change',()=>{
    checkout.deliveryType=form.querySelector('[name="deliveryType"]:checked')?.value||'asap';
    $('#slot-field').hidden=checkout.deliveryType!=='scheduled';
  });
  form.onsubmit=placeOrder;
}
async function startCheckout(){
  if(!cart().lines.length)return;
  state.drawerMode='checkout';
  state.checkout={room:state.room,fullName:'',deliveryType:'asap',slot:'',paymentMethod:'room',ecoCutlery:true,instructions:''};
  renderCheckout();
  $('#drawer').querySelector('.dialog-body').scrollTop=0;
  // Refresh future slots without discarding in-progress form input.
  const room=state.room;
  try{
    const kitchen=await api('/kitchen');
    if(room!==state.room||state.drawerMode!=='checkout'||!$('#drawer').open)return;
    state.kitchen=kitchen;renderHeader();
    const select=$('#delivery-slot'),selected=select.value;
    select.innerHTML='<option value="">Choose a time</option>'+kitchen.slots.map(slot=>'<option value="'+e(slot)+'">'+e(date(slot))+'</option>').join('');
    select.value=selected;
  }catch{/* Existing slots remain; server validates at submission. */}
}
function checkoutErrors(fields,message){
  $('#checkout-error').innerHTML='<div class="banner error">'+e(message)+'</div>';
  for(const [key,value] of Object.entries(fields)){
    const error=$('#err-'+key);
    if(error){error.textContent=value;const input=error.parentElement.querySelector('input,select,textarea');if(input)input.setAttribute('aria-invalid','true');}
  }
  $('#checkout-error').scrollIntoView({block:'nearest'});
  const invalid=$('#checkout-form [aria-invalid="true"]');
  if(invalid)invalid.focus();
}
async function placeOrder(event){
  event.preventDefault();if(state.busy)return;
  const room=state.room,form=$('#checkout-form'),fullName=$('#full-name').value.trim(),deliveryType=form.querySelector('[name="deliveryType"]:checked')?.value,slot=$('#delivery-slot').value,paymentMethod=form.querySelector('[name="paymentMethod"]:checked')?.value;
  const fields={};$('#checkout-error').textContent='';
  form.querySelectorAll('.field-error').forEach(el=>el.textContent='');form.querySelectorAll('[aria-invalid]').forEach(el=>el.removeAttribute('aria-invalid'));
  if(fullName.length<2||fullName.length>100)fields.fullName='Enter your full name (2–100 characters).';
  if(!validRoom($('#checkout-room').value)||Number($('#checkout-room').value)!==room)fields.room='Enter the active room number.';
  if(!deliveryType)fields.deliveryType='Choose a delivery time.';
  if(deliveryType==='scheduled'&&(!slot||Date.parse(slot)<Date.now()+40*60000))fields.slot='Choose a valid future delivery slot.';
  if(!paymentMethod)fields.paymentMethod='Choose a payment method.';
  if(!cart().lines.length)fields.lines='Your cart is empty.';
  if(Object.keys(fields).length){checkoutErrors(fields,'Please correct the highlighted fields.');return;}
  const payload={...quotePayload(room),roomNumber:room,guest:{fullName},delivery:{type:deliveryType,slot:deliveryType==='scheduled'?slot:null},paymentMethod,ecoCutlery:$('#eco-cutlery').checked,deliveryInstructions:$('#delivery-instructions').value.trim()};
  const button=$('#place-order');state.busy=true;button.disabled=true;button.textContent='Placing order…';$('#drawer').querySelector('[data-close=drawer]').disabled=true;
  try{
    const {order}=await api('/rooms/'+room+'/orders',payload);
    state.cartCache.set(room,defaultCart());saveCart(room);
    if(state.room!==room)return;
    closeDialogs();state.checkout=null;state.drawerMode='cart';state.confirmation=order.id;state.selectedOrder=order.id;
    state.orderRequest++;state.orders=[order,...state.orders.filter(o=>o.id!==order.id)];state.activeCount=state.orders.filter(o=>!closed(o)).length;state.ordersLoaded=true;renderHeader();setView('orders');window.scrollTo({top:0,behavior:'auto'});toast('Order received. Thank you, '+fullName+'!');
  }catch(error){
    if($('#checkout-form')&&state.room===room)checkoutErrors(error.fields||{},error.message);
    else toast(error.message);
  }finally{state.busy=false;if(button.isConnected){$('#drawer').querySelector('[data-close=drawer]').disabled=false;button.disabled=false;button.textContent='Place order — '+money(totals().total);}}
}
function paymentLabel(value){return {room:'Charge to Room',card:'Card on Delivery',wallet:'Digital Wallet'}[value]||value;}
function receipt(order){
  return '<div class="receipt"><h3>'+e(brand)+'</h3><p class="receipt-meta order-id">Receipt #'+e(order.id)+' · Room '+order.roomNumber+'</p><p class="receipt-meta">'+e(order.guest.fullName)+' · '+e(date(order.createdAt))+'</p>'+
    order.lines.map(l=>'<div class="receipt-item"><div class="price-row"><strong>'+l.quantity+' × '+e(l.name)+'</strong><span>'+money(l.lineTotal)+'</span></div><p>'+e([l.optionLabel,...l.extraLabels].join(' · '))+'</p>'+(l.notes?'<p>Notes: '+e(l.notes)+'</p>':'')+'</div>').join('')+
    pricingHtml(order.totals)+'<p class="receipt-meta">Payment: '+e(paymentLabel(order.paymentMethod))+'</p><p class="receipt-meta">Delivery: '+e(order.delivery.type==='asap'?'ASAP':date(order.delivery.slot))+'</p><p class="receipt-meta">Eco cutlery: '+(order.ecoCutlery?'Yes — no disposable cutlery':'No')+'</p>'+(order.deliveryInstructions?'<p class="receipt-meta">Instructions: '+e(order.deliveryInstructions)+'</p>':'')+
    (order.cancelledAt?'<p class="receipt-meta">Cancelled: '+e(date(order.cancelledAt))+' · No payment processed.</p>':'')+'</div>';
}
function orderStatus(order){return '<span class="status '+(order.status==='Cancelled'?'cancelled':'')+'">'+e(order.status)+'</span>'}
function tracker(order){
  const cancellation=order.status==='Cancelled';
  const timeline=stages.map((s,i)=>{
    const event=order.timeline.find(t=>t.status===s),current=!cancellation&&order.stage===i;
    return '<li class="stage '+(event?'done ':'')+(current?'current':'')+'"><span class="stage-icon" aria-hidden="true">'+(event&&!current?'✓':i+1)+'</span><div><strong>'+e(s)+'</strong>'+(event?'<time datetime="'+e(event.at)+'">'+e(date(event.at))+'</time>':'<time>Pending</time>')+'</div></li>';
  }).join('');
  const confirmation=state.confirmation===order.id;
  return '<section class="tracker" aria-labelledby="tracker-title"><div class="tracker-head"><div><div class="eyebrow">'+(confirmation?'Thank you for your order':'Order details')+'</div><h2 id="tracker-title">'+(confirmation?'Your order is received.':closed(order)?'Your receipt':'Live order tracker')+'</h2><p class="muted">'+e(brand)+' · '+e(shortId(order.id))+' · Room '+order.roomNumber+'</p></div>'+orderStatus(order)+'</div><div class="tracker-grid"><div>'+
    (cancellation?'<div class="banner error">Cancelled on '+e(date(order.cancelledAt))+'.</div>':'<p class="muted">Updates refresh automatically every 5 seconds.</p>')+
    '<ol class="timeline" aria-label="Delivery progress">'+timeline+'</ol>'+
    '<div class="order-actions">'+(!closed(order)?'<button class="button secondary" data-order-action="advance" data-id="'+e(order.id)+'" '+(state.orderBusy?'disabled':'')+'>Simulate next stage</button>':'')+
    (order.status==='Order Received'?'<button class="button danger" data-cancel="'+e(order.id)+'" '+(state.orderBusy?'disabled':'')+'>Cancel order</button>':'')+
    '<button class="button secondary" data-reorder="'+e(order.id)+'">Reorder</button><button class="link-button" data-menu>Back to menu</button></div>'+
    (order.status!=='Order Received'&&!closed(order)?'<p class="hint">Cancellation is no longer available after preparation begins.</p>':'')+'</div>'+receipt(order)+'</div></section>';
}
function orderCard(order){
  return '<article class="order-card"><div class="meta"><span class="muted">'+e(shortId(order.id))+'</span>'+orderStatus(order)+'</div><h3>'+order.lines.reduce((sum,l)=>sum+l.quantity,0)+' items · '+money(order.totals.total)+'</h3><p>'+e(date(order.createdAt))+'</p><p>'+e(order.lines.map(l=>l.name).join(', '))+'</p><div class="order-actions"><button class="button secondary" data-track="'+e(order.id)+'">'+(closed(order)?'View receipt':'Track order')+'</button><button class="link-button" data-reorder="'+e(order.id)+'">Reorder</button></div></article>';
}
function renderOrders(){
  $('#orders-subheading').textContent='Orders and receipts for Room '+state.room+'.';
  const body=$('#orders-body');
  body.setAttribute('aria-busy',String(!state.ordersLoaded&&!state.orderError));
  if(state.orderError){body.innerHTML='<div class="banner error" role="alert">'+e(state.orderError)+' <button class="link-button" data-retry-orders>Retry</button></div>';return;}
  if(!state.ordersLoaded){body.innerHTML='<div class="loading">Loading Room '+state.room+' orders…</div>';return;}
  if(!state.orders.length){body.innerHTML='<div class="empty"><h2>No orders yet</h2><p>Discover our menu and enjoy your first in-room dining experience.</p><button class="button primary" data-menu>Browse menu</button></div>';return;}
  const active=state.orders.filter(o=>!closed(o)),history=state.orders.filter(closed);
  const selected=state.orders.find(o=>o.id===state.selectedOrder);
  body.innerHTML=(selected?tracker(selected):'')+'<h2>In progress</h2>'+(active.length?'<div class="order-grid">'+active.map(orderCard).join('')+'</div>':'<div class="empty">No active orders.</div>')+
    '<h2>Order history</h2>'+(history.length?'<div class="order-grid">'+history.map(orderCard).join('')+'</div>':'<div class="empty">Delivered and cancelled orders will appear here.</div>');
}
async function orderAction(id,action){
  if(state.orderBusy)return;
  const room=state.room;state.orderBusy=true;renderOrders();
  try{
    const {order}=await api('/rooms/'+room+'/orders/'+encodeURIComponent(id)+'/'+action,{},'POST');
    if(state.room!==room)return;
    state.orderRequest++;state.orders=state.orders.map(o=>o.id===order.id?order:o);state.activeCount=state.orders.filter(o=>!closed(o)).length;state.selectedOrder=id;state.confirmation=null;
    renderHeader();toast(action==='cancel'?'Order cancelled.':'Order updated: '+order.status);
  }catch(error){toast(error.message);if(state.room===room)await loadOrders();}
  finally{state.orderBusy=false;if(state.room===room)renderOrders();}
}
function confirmCancel(id){
  state.modalType='cancel';
  openDialog('#modal',dialogHead('modal','Cancel this order?')+'<div class="dialog-body"><p>The order will remain in your history as cancelled. Cancellation is only possible before kitchen prep begins.</p></div><div class="dialog-footer order-actions"><button class="button secondary" data-close="modal">Keep order</button><button class="button danger" data-confirm-cancel="'+e(id)+'">Cancel order</button></div>');
}
async function viewOrder(id){
  const room=state.room;
  try{
    const {order}=await api('/rooms/'+room+'/orders/'+encodeURIComponent(id));
    if(state.room!==room)return;
    state.orderRequest++;state.orders=state.orders.map(o=>o.id===id?order:o);state.activeCount=state.orders.filter(o=>!closed(o)).length;renderHeader();state.selectedOrder=id;state.confirmation=null;
    renderOrders();window.scrollTo({top:0,behavior:'auto'});$('#tracker-title')?.setAttribute('tabindex','-1');$('#tracker-title')?.focus();
  }catch(error){toast(error.message);}
}
async function reorder(id){
  const room=state.room;
  try{
    const [orderReply,menu]=await Promise.all([api('/rooms/'+room+'/orders/'+encodeURIComponent(id)),api('/menu')]);
    if(state.room!==room)return;
    state.menu=menu;repairCart();
    const skipped=[];let added=0;
    for(const l of orderReply.order.lines){
      const item=itemById(l.itemId);
      if(!item?.available||!item.options.some(o=>o.id===l.optionId)||l.extraIds.some(id=>!item.extras.some(x=>x.id===id))){
        skipped.push(l.name+' (unavailable)');continue;
      }
      if(addLine({itemId:l.itemId,optionId:l.optionId,extraIds:l.extraIds,notes:l.notes,quantity:l.quantity}))added+=l.quantity;
      else skipped.push(l.name+' (cart limit)');
    }
    state.cartNotice=(added?added+' items added.':'No items could be added.')+(skipped.length?' Skipped: '+skipped.join(', ')+'.':'');
    changedCart();renderMenu();openCart();toast(state.cartNotice);
  }catch(error){toast(error.message);}
}
function applyTheme(value=readStorage('grand.theme','light')){
  const theme=value==='dark'?'dark':'light';
  document.documentElement.dataset.theme=theme;$('#theme-button').textContent=theme==='dark'?'☀':'☾';$('#theme-button').setAttribute('aria-label','Switch to '+(theme==='dark'?'light':'dark')+' theme');
}
$('#theme-button').onclick=()=>{const theme=document.documentElement.dataset.theme==='dark'?'light':'dark';writeStorage('grand.theme',theme);applyTheme(theme);};
$('#brand').onclick=event=>{event.preventDefault();browseMenu();};
$('#nav-menu').onclick=browseMenu;
$('#nav-orders').onclick=()=>{closeDialogs();setView('orders');window.scrollTo({top:0,behavior:'auto'});};
$('#orders-menu').onclick=browseMenu;
$('#room-button').onclick=openRoom;
$('#cart-button').onclick=openCart;
$('#search').oninput=event=>{state.search=event.target.value;renderMenu();};
$('#sort').onchange=event=>{state.sort=event.target.value;renderMenu();};
$('#clear-filters').onclick=resetFilters;
document.addEventListener('click',event=>{
  const button=event.target.closest('button');
  if(!button||button.disabled)return;
  const d=button.dataset;
  if(d.close){$('#'+d.close).close();return;}
  if('menu'in d){browseMenu();return;}
  if(d.category){state.category=d.category;renderMenu();[...document.querySelectorAll('[data-category]')].find(el=>el.dataset.category===d.category)?.focus();return;}
  if(d.diet){if(state.diet.has(d.diet))state.diet.delete(d.diet);else state.diet.add(d.diet);renderMenu();[...document.querySelectorAll('[data-diet]')].find(el=>el.dataset.diet===d.diet)?.focus();return;}
  if('reset'in d){resetFilters();return;}
  if(d.add){openCustomize(d.add);return;}
  if(d.qty==='custom' && customization){customization.quantity=Math.max(1,Math.min(99,customization.quantity+Number(d.delta)));customization.update();return;}
  if(d.qty==='cart'){
    const index=Number(d.index),line=cart().lines[index];
    if(line){line.quantity=Math.max(1,Math.min(99,line.quantity+Number(d.delta)));changedCart();document.querySelector('[data-qty="cart"][data-index="'+index+'"][data-delta="'+d.delta+'"]')?.focus();}return;
  }
  if('remove'in d){cart().lines.splice(Number(d.remove),1);changedCart();return;}
  if('clearCart'in d){cart().lines=[];cart().promoCode='';cart().tip={type:'percent',value:0};state.cartNotice='Cart cleared.';changedCart();return;}
  if('dismissNotice'in d){state.cartNotice='';renderCart();return;}
  if('removePromo'in d){cart().promoCode='';state.cartNotice='Promo removed.';changedCart();return;}
  if('tip'in d){cart().tip=d.tip==='custom'?{type:'custom',value:0}:{type:'percent',value:Number(d.tip)};changedCart();if(d.tip==='custom')$('#custom-tip')?.focus();return;}
  if('checkout'in d){startCheckout();return;}
  if('backCart'in d){openCart();return;}
  if(d.track){viewOrder(d.track);return;}
  if(d.orderAction){orderAction(d.id,d.orderAction);return;}
  if(d.cancel){confirmCancel(d.cancel);return;}
  if(d.confirmCancel){$('#modal').close();orderAction(d.confirmCancel,'cancel');return;}
  if(d.reorder){reorder(d.reorder);return;}
  if('retryMenu'in d){loadMenu().then(()=>{if($('#drawer').open)renderCart();});return;}
  if('retryOrders'in d){loadOrders();return;}
});
for(const dialog of [$('#modal'),$('#drawer')]){
  dialog.addEventListener('click',event=>{if(event.target===dialog && dialog=== $('#modal'))dialog.close();});
  dialog.addEventListener('cancel',event=>{
    if(dialog=== $('#drawer')&&state.busy)event.preventDefault();
  });
}
window.addEventListener('storage',event=>{
  if(event.key==='grand.cart.'+state.room && !state.busy){
    state.cartCache.delete(state.room);repairCart();if($('#drawer').open&&state.drawerMode==='cart')renderCart();
  }
});
applyTheme();renderHeader();loadMenu();loadKitchen();loadOrders();
setInterval(()=>{loadOrders({quiet:true});loadKitchen();},5000);
