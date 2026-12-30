
const DB_KEY = 'fixtell_stock_db_v2';
const SESSION_KEY = 'fixtell_stock_session_v2';

function todayBR() {
  return new Date().toLocaleDateString('pt-BR');
}
function nowBR() {
  const d = new Date();
  return d.toLocaleDateString('pt-BR') + ' ' + d.toLocaleTimeString('pt-BR', {hour:'2-digit', minute:'2-digit'});
}

function getDefaultDB() {
  return {
    areas: {},
    products: [],
    users: [
      { id:'u_master', name:'Usuário Master', login:'master', pass:'master123', role:'Master', status:'Ativo' },
      { id:'u_admin',  name:'Usuário Administrativo', login:'admin', pass:'admin123', role:'Administrativo', status:'Ativo' }
    ],
    movements: [],
    tasks: [],
    history: []
  };
}

let db = loadDB();
let employeeRequestCache = [];
let currentUser = null;
let selectedArea = '';
let selectedAddress = '';
let empActiveTaskId = null;
let empCurrentAddress = '';
let empSessionReadings = [];
let empManualProduct = null;
let selectedHistoryProduct = null;

function loadDB() {
  try {
    const raw = localStorage.getItem(DB_KEY);
    if (!raw) return getDefaultDB();
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.products)) return getDefaultDB();
    return parsed;
  } catch (e) {
    return getDefaultDB();
  }
}

function loadSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const u = JSON.parse(raw);
    return db.users.find(x => x.id === u.id && x.status === 'Ativo') || null;
  } catch (e) {
    return null;
  }
}

function saveSession(user) { currentUser=user||null; localStorage.removeItem(SESSION_KEY); }

function saveDB() {
  try {
    updateCurrentAccuracySnapshot();
    fixtellServerRequest('POST','/api/state',{payload:JSON.stringify(db)});
  }
  catch(e){ toast('Não foi possível salvar no servidor: '+e.message); return; }
  renderAll();
}

function isMaster() { return currentUser && currentUser.role === 'Master'; }
function isAdmin()  { return currentUser && currentUser.role === 'Administrativo'; }
function isColab()  { return currentUser && currentUser.role === 'Colaborador'; }
function isEmployeeWorkspace() { return isColab() || (isMaster() && document.body.classList.contains('employee-mode')); }


const FIXTELL_THEME_KEY = 'fixtell-estq-theme';
function getSavedAppTheme(){
  try { return localStorage.getItem(FIXTELL_THEME_KEY)==='black' ? 'black' : 'orange'; }
  catch(e){ return 'orange'; }
}
function applyAppTheme(theme, persist=true){
  const chosen = theme==='black' ? 'black' : 'orange';
  document.documentElement.dataset.theme=chosen;
  document.body.dataset.theme=chosen;
  if(persist){ try { localStorage.setItem(FIXTELL_THEME_KEY,chosen); } catch(e){} }
  const orangeCard=document.getElementById('themeChoiceOrange');
  const blackCard=document.getElementById('themeChoiceBlack');
  if(orangeCard) orangeCard.classList.toggle('selected',chosen==='orange');
  if(blackCard) blackCard.classList.toggle('selected',chosen==='black');
  const orangeCheck=document.getElementById('themeOrangeCheck');
  const blackCheck=document.getElementById('themeBlackCheck');
  if(orangeCheck) orangeCheck.textContent=chosen==='orange'?'✓':'';
  if(blackCheck) blackCheck.textContent=chosen==='black'?'✓':'';
  const label=document.getElementById('themeCurrentLabel');
  if(label) label.textContent='Tema atual: '+(chosen==='orange'?'Orange Neon':'Blue Neon');
}
function ensureThemePickerPortal(){
  const popover=document.getElementById('themePickerPopover');
  if(popover && popover.parentElement!==document.body) document.body.appendChild(popover);
  return popover;
}
function openThemePicker(){
  const popover=ensureThemePickerPortal();
  const trigger=document.getElementById('themeTrigger');
  if(!popover || !trigger) return;
  applyAppTheme(getSavedAppTheme(),false);
  // O seletor é movido para o body para escapar de overflow/stacking contexts.
  // Posicionamento fixed ancorado no botão evita que ele abra fora da tela.
  const rect=trigger.getBoundingClientRect();
  const width=Math.min(340,window.innerWidth-28);
  const left=Math.max(14,Math.min(rect.right-width,window.innerWidth-width-14));
  popover.style.position='fixed';
  popover.style.left=left+'px';
  popover.style.right='auto';
  popover.style.top=Math.min(rect.bottom+10,window.innerHeight-220)+'px';
  popover.style.zIndex='20000';
  popover.classList.add('show');
  popover.setAttribute('aria-hidden','false');
  trigger.setAttribute('aria-expanded','true');
}
function toggleThemePicker(event){
  if(event) event.stopPropagation();
  const popover=document.getElementById('themePickerPopover');
  if(popover && popover.classList.contains('show')) closeThemePicker();
  else openThemePicker();
}
function closeThemePicker(){
  const popover=document.getElementById('themePickerPopover');
  const trigger=document.getElementById('themeTrigger');
  if(!popover) return;
  popover.classList.remove('show');
  popover.setAttribute('aria-hidden','true');
  if(trigger) trigger.setAttribute('aria-expanded','false');
}
function selectAppTheme(theme){
  applyAppTheme(theme,true);
  closeThemePicker();
  toast('Tema '+(theme==='orange'?'Orange Neon':'Blue Neon')+' aplicado com sucesso.');
}
document.addEventListener('click',function(event){
  const wrap=document.getElementById('themeMenuWrap');
  const mobileThemeButton=document.getElementById('mobileThemeToggle');
  const popover=document.getElementById('themePickerPopover');
  const insidePicker=popover && popover.contains(event.target);
  const onMobileTrigger=mobileThemeButton && mobileThemeButton.contains(event.target);
  if(wrap && !wrap.contains(event.target) && !onMobileTrigger && !insidePicker) closeThemePicker();
});
document.addEventListener('keydown',function(event){if(event.key==='Escape') closeThemePicker();});

function restoreServerSession() {
  try {
    const result = fixtellServerRequest('GET','/api/session');
    const parsed = JSON.parse(result.payload);
    if (!parsed || !Array.isArray(parsed.users) || !Array.isArray(parsed.products)) throw new Error('Base central inválida.');
    db = parsed;
    const user = db.users.find(u => String(u.id) === String(result.user.id) && u.status === 'Ativo');
    if (!user) throw new Error('Usuário não encontrado ou inativo.');
    saveSession(user);
    applyAuthUI();
    return true;
  } catch (e) {
    saveSession(null);
    applyAuthUI();
    return false;
  }
}

function handleLogin(e) {
  e.preventDefault();
  const login=document.getElementById('loginUser').value.trim().toLowerCase();
  const pass=document.getElementById('loginPass').value;
  const err=document.getElementById('loginError');
  try {
    const result=fixtellServerRequest('POST','/api/login',{login,pass});
    const parsed=JSON.parse(result.payload);
    if(!parsed||!Array.isArray(parsed.users)||!Array.isArray(parsed.products)) throw new Error('Base central inválida.');
    db=parsed;
    const user=db.users.find(u=>String(u.id)===String(result.user.id));
    if(!user) throw new Error('Usuário não encontrado na base central.');
    err.style.display='none'; saveSession(user); applyAuthUI(); window.scrollTo({top:0,left:0,behavior:'auto'});
  } catch(ex) { err.textContent=ex.message||'Usuário ou senha inválidos.'; err.style.display='block'; }
}

function logout() {
  try { fixtellServerRequest('POST','/api/logout',{}); } catch(e) {}
  saveSession(null);
  document.body.classList.remove('employee-mode');
  applyAppTheme('orange', false);
  document.getElementById('appRoot').style.display = 'none';
  document.getElementById('loginScreen').style.display = 'flex';
  document.getElementById('loginUser').value = '';
  document.getElementById('loginPass').value = '';
  document.getElementById('loginError').style.display = 'none';
}


let pendingProfilePhoto='';
function inferAvatarType(name){
 const first=(String(name||'').trim().split(/\s+/)[0]||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
 const female=new Set('maria mariana marina rosangela rosa ana paula fernanda julia juliana camila carolina beatriz leticia luana isabela gabriela patricia renata amanda bruna larissa sabrina aline daniela debora tatiane eduarda monica claudia raquel viviane vanessa simone eliane luciana fatima andreia priscila kelly jaqueline tais thais alice helena laura clara manuella manuela bianca yasmin yasmim evelyn solange solange'.split(' '));
 const male=new Set('felipe joao jose carlos pedro paulo marcos lucas gabriel rafael mateus matheus bruno andre anderson rodrigo ricardo thiago tiago diego leonardo vinicius keven marcio antonio eduardo gustavo henrique daniel sergio luiz francisco fabio alex alexandre jorge roberto marcelo wellington william everton wesley igor samuel davi arthur murilo otavio miguel theo theo enzo heitor caio luan'.split(' '));
 if(female.has(first))return 'female'; if(male.has(first))return 'male';
 if(first.endsWith('a')&&!['luca','nicolas','josua'].includes(first))return 'female';
 if(first.endsWith('o')||first.endsWith('s')||first.endsWith('r'))return 'male';
 return 'female';
}
function avatarGlyph(type){
 const gender = type==='female' ? 'female' : (type==='male' ? 'male' : 'neutral');
 const hair = gender==='female'
   ? '<path class="avatar-hair" d="M19 29c0-13 8-21 17-21s17 8 17 21v12c0 5-2 9-5 12l-2-13-2-10c-5 4-15 5-23 2l-1 21c-4-4-6-9-6-15V29z"/>'
   : '<path class="avatar-hair" d="M20 29c0-13 7-21 16-21 10 0 17 8 17 21l-4 3-2-9c-7 4-15 4-23 1l-1 8-3-3z"/>';
 return `<svg class="avatar-silhouette avatar-${gender}" viewBox="0 0 72 72" role="img" aria-label="Avatar ${gender==='female'?'feminino':gender==='male'?'masculino':'neutro'}" xmlns="http://www.w3.org/2000/svg">
   <circle class="avatar-head" cx="36" cy="29" r="15"/>
   ${gender==='neutral'?'':hair}
   <path class="avatar-shoulders" d="M9 69c1-15 11-23 27-23s26 8 27 23H9z"/>
 </svg>`;
}
function renderProfileAvatar(){
 if(!currentUser)return;
 const type=currentUser.avatarType&&currentUser.avatarType!=='auto'?currentUser.avatarType:inferAvatarType(currentUser.name);
 const markup=currentUser.avatarData?`<img alt="Foto do usuário" src="${currentUser.avatarData}">`:avatarGlyph(type);
 const main=document.getElementById('mainSidebarAvatar'); if(main){main.innerHTML=markup;main.title=currentUser.name+' — editar perfil';}
 const emp=document.getElementById('empSidebarAvatar'); if(emp){emp.innerHTML=markup;emp.title=currentUser.name+' — editar perfil';}
 const sideName=document.getElementById('empSidebarName'); if(sideName)sideName.textContent=currentUser.name;
 const mainName=document.getElementById('mainSidebarName'); if(mainName)mainName.textContent=currentUser.name;
 const mainRole=document.getElementById('mainSidebarRole'); if(mainRole)mainRole.textContent=currentUser.role==='Master'?'Perfil Master':(currentUser.role==='Administrativo'?'Perfil administrativo':'Perfil de operação');
 // Atualiza o avatar móvel diretamente do usuário autenticado; não depende
 // de o drawer lateral estar aberto para que a foto seja renderizada.
 const mobileAvatar=document.getElementById('mobileProfileAvatar');
 if(mobileAvatar) mobileAvatar.innerHTML=markup;
 const mobileButton=document.getElementById('mobileHeroModeToggle');
 if(mobileButton){
   const master=currentUser.role==='Master';
   mobileButton.style.setProperty('display',master && !document.body.classList.contains('employee-mode') && window.matchMedia('(max-width:760px)').matches?'flex':'none','important');
   mobileButton.innerHTML='<span class="mobile-mode-icon">⇄</span><span>Visão colaborador</span>';
   mobileButton.onclick=function(){toggleMode();};
 }
}
function openProfileEditor(){
 if(!currentUser)return; pendingProfilePhoto=currentUser.avatarData||'';
 document.getElementById('profileAvatarType').value=currentUser.avatarType||'auto';
 document.getElementById('profilePhotoInput').value='';
 document.getElementById('profilePreview').innerHTML=pendingProfilePhoto?`<img src="${pendingProfilePhoto}" alt="Prévia">`:avatarGlyph(currentUser.avatarType&&currentUser.avatarType!=='auto'?currentUser.avatarType:inferAvatarType(currentUser.name));
 document.getElementById('profileModal').classList.add('show');
}
function closeProfileEditor(){document.getElementById('profileModal').classList.remove('show');}
function previewProfilePhoto(event){
 const file=event.target.files&&event.target.files[0];if(!file)return;
 if(!file.type.startsWith('image/')){toast('Selecione uma imagem.');return;}
 const reader=new FileReader();reader.onload=()=>{const img=new Image();img.onload=()=>{
 const c=document.createElement('canvas'),max=320,scale=Math.min(1,max/Math.max(img.width,img.height));
 c.width=Math.max(1,Math.round(img.width*scale));c.height=Math.max(1,Math.round(img.height*scale));
 c.getContext('2d').drawImage(img,0,0,c.width,c.height);pendingProfilePhoto=c.toDataURL('image/jpeg',.78);
 document.getElementById('profilePreview').innerHTML=`<img src="${pendingProfilePhoto}" alt="Prévia">`;
 };img.src=reader.result;};reader.readAsDataURL(file);
}
function saveProfileEditor(){
 if(!currentUser)return;
 currentUser.avatarType=document.getElementById('profileAvatarType').value;currentUser.avatarData=pendingProfilePhoto;
 const i=db.users.findIndex(u=>String(u.id)===String(currentUser.id));
 if(i>=0)db.users[i]={...db.users[i],avatarType:currentUser.avatarType,avatarData:currentUser.avatarData};
 saveDB();renderProfileAvatar();closeProfileEditor();toast('Perfil atualizado.');
}

function applyAuthUI() {
  if (!currentUser) {
    applyAppTheme('orange', false);
    document.getElementById('loginScreen').style.display = 'flex';
    document.getElementById('appRoot').style.display = 'none';
    return;
  }
  applyAppTheme(getSavedAppTheme(), false);
  document.getElementById('loginScreen').style.display = 'none';
  document.getElementById('appRoot').style.display = 'flex';

  document.getElementById('loggedUserBadge').textContent = `${currentUser.name} (${currentUser.role})`;
  renderProfileAvatar();
  document.getElementById('empLoggedLabel').textContent = `${currentUser.name} · ${currentUser.role}`;
  const sideName=document.getElementById('empSidebarName'); if(sideName) sideName.textContent=currentUser.name;

  // Permissões visuais
  document.getElementById('masterResetBtn').style.display = isMaster() ? 'block' : 'none';
  document.getElementById('panelMasterResetWrap').style.display = isMaster() ? 'block' : 'none';
  document.getElementById('btnNewUser').style.display = isMaster() ? 'inline-block' : 'none';
  document.getElementById('userPermNotice').style.display = isMaster() ? 'none' : 'block';
  document.getElementById('modeToggle').style.display = isMaster() ? 'inline-block' : 'none';

  if (isColab()) {
    document.body.classList.add('employee-mode');
    document.querySelector('.app').classList.add('sidebar-collapsed');
    document.querySelectorAll('.section').forEach(x => x.classList.remove('active'));
    document.getElementById('employeeHome').classList.add('active');
    showEmployeeView('dashboard');
  } else {
    document.body.classList.remove('employee-mode');
    document.querySelector('.app').classList.remove('sidebar-collapsed');
    document.getElementById('modeToggle').textContent = 'Visualizar colaborador';
    go('dashboard');
  }
  renderAll();
  // Evita restaurar a posição anterior do navegador após autenticar.
  requestAnimationFrame(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
    const mainScroll = document.querySelector('.main');
    if (mainScroll) mainScroll.scrollTop = 0;
    setTimeout(() => {
      window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
      if (mainScroll) mainScroll.scrollTop = 0;
    }, 120);
  });
}

function resetDatabase() {
  if (!isMaster()) { toast('Apenas o usuário Master pode resetar o sistema.'); return; }
  db = getDefaultDB();
  saveDB();
  closeModal('resetModal');
  toast('Sistema zerado! Apenas Master e Admin permanecem.');
}

function normalizeAreaCode(value) {
  return String(value || '').trim().toLocaleUpperCase('pt-BR').replace(/\s+/g, '');
}
function getAddressAreaCode(address) {
  const code = String(address || '').trim().toLocaleUpperCase('pt-BR');
  // The alphabetic prefix defines the area: A1, B3, AA1, AB2...
  return code.match(/^[A-Z]+/)?.[0] || '';
}
function addressNaturalSort(a,b) {
  return String(a).localeCompare(String(b), 'pt-BR', {numeric:true, sensitivity:'base'});
}
function ensureAddressExists(addr) {
  const clean = String(addr || '').trim().toLocaleUpperCase('pt-BR').replace(/\s+/g, '');
  if (!clean || !/^[A-Z]{1,2}\d+$/.test(clean)) return null;
  const area = getAddressAreaCode(clean) || clean.match(/^[A-Z]+/)[0];
  if (!db.areas[area]) db.areas[area] = [];
  if (!db.areas[area].includes(clean)) {
    db.areas[area].push(clean);
    db.areas[area].sort(addressNaturalSort);
  }
  return clean;
}
function getAllAddresses() {
  return Object.keys(db.areas || {}).sort(addressNaturalSort)
    .flatMap(area => (db.areas[area] || []).slice().sort(addressNaturalSort));
}
function renderAreaOptions(selected = '', includeBlank = false, blankLabel = 'Selecione uma área') {
  const areas = Object.keys(db.areas || {}).filter(a => (db.areas[a] || []).length).sort(addressNaturalSort);
  let html = includeBlank ? `<option value="">${escapeHtml(blankLabel)}</option>` : '';
  html += areas.map(a => `<option value="${escapeHtml(a)}" ${a===selected?'selected':''}>Área ${escapeHtml(a)}</option>`).join('');
  return html || `<option value="">${escapeHtml(includeBlank ? blankLabel : 'Nenhuma área cadastrada')}</option>`;
}
function renderChildAddressOptions(area, selected = '', includeBlank = false) {
  const list = (db.areas && db.areas[area] || []).slice().sort(addressNaturalSort);
  let html = includeBlank ? '<option value="">Selecione um endereço</option>' : '';
  html += list.map(a => `<option value="${escapeHtml(a)}" ${a===selected?'selected':''}>${escapeHtml(a)}</option>`).join('');
  return html || '<option value="">Nenhum endereço nesta área</option>';
}
function updateAddressChild(areaSelectId, childSelectId, preferred = '') {
  const areaSel = document.getElementById(areaSelectId), child = document.getElementById(childSelectId);
  if (!areaSel || !child) return;
  const prev = preferred || child.value;
  child.innerHTML = renderChildAddressOptions(areaSel.value, prev, false);
  if (prev && [...child.options].some(o => o.value === prev)) child.value = prev;
  if (childSelectId === 'empCurrentAddressSelect') empCurrentAddress = child.value || '';
}
function setupHierarchicalAddressPicker(areaId, childId, selected = '') {
  const area = getAddressAreaCode(selected) || Object.keys(db.areas || {}).filter(a => (db.areas[a] || []).length).sort(addressNaturalSort)[0] || '';
  const a = document.getElementById(areaId), c = document.getElementById(childId);
  if (!a || !c) return;
  a.innerHTML = renderAreaOptions(area, false);
  if (area) a.value = area;
  c.innerHTML = renderChildAddressOptions(area, selected, false);
  if (selected && [...c.options].some(o => o.value === selected)) c.value = selected;
}
function renderAddressOptions(selected = '', includeBlank = false, blankLabel = 'Selecione um endereço') {
  const groups = Object.keys(db.areas || {}).sort(addressNaturalSort);
  let html = includeBlank ? `<option value="">${escapeHtml(blankLabel)}</option>` : '';
  groups.forEach(area => {
    const addresses = (db.areas[area] || []).slice().sort(addressNaturalSort);
    if (!addresses.length) return;
    html += `<optgroup label="Área ${escapeHtml(area)}">` + addresses.map(addr =>
      `<option value="${escapeHtml(addr)}" ${String(addr)===String(selected)?'selected':''}>${escapeHtml(addr)}</option>`
    ).join('') + '</optgroup>';
  });
  return html || (includeBlank ? html : '<option value="">Nenhum endereço cadastrado</option>');
}

function getPhysicalTotal(product) {
  const located = (product.loc || []).reduce((sum, l) => sum + (Number(l.qty) || 0), 0);
  return located + Math.max(0, Number(product.unassignedPhysicalQty) || 0);
}

function getProductStatus(product) {
  if (product.physicalCounted !== true) {
    return { label:'Não conferido', cls:'muted', diff:null };
  }
  const phys = getPhysicalTotal(product);
  const diff = phys - Number(product.ixcBalance || 0);
  if (diff === 0) return { label:'Conferido', cls:'ok', diff };
  return { label:'Divergente', cls:'warn', diff };
}

function getAddressProducts(addr) {
  const list = [];
  db.products.forEach(p => {
    const entry = (p.loc || []).find(l => l.address === addr && l.qty > 0);
    if (entry) list.push({ product:p, qty:entry.qty, date:entry.date, by:entry.by });
  });
  return list;
}

function setProductAddressQty(product, addr, qty, mode, byUser) {
  if (!product.loc) product.loc = [];
  const idx = product.loc.findIndex(l => l.address === addr);
  product.physicalCounted = true;
  const numQty = Math.max(0, Number(qty) || 0);
  if (idx >= 0) {
    if (mode === 'add') product.loc[idx].qty = Math.max(0, product.loc[idx].qty + numQty);
    else if (mode === 'sub') product.loc[idx].qty = Math.max(0, product.loc[idx].qty - numQty);
    else product.loc[idx].qty = numQty;
    product.loc[idx].date = todayBR();
    product.loc[idx].by = byUser || 'Sistema';
    if (product.loc[idx].qty <= 0) product.loc.splice(idx, 1);
  } else if (numQty > 0 && mode !== 'sub') {
    product.loc.push({ address: addr, qty: numQty, date: todayBR(), by: byUser || 'Sistema' });
  }
}

/* ============ UI Helpers ============ */
function toast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.style.display = 'block';
  clearTimeout(window._toastTimer);
  window._toastTimer = setTimeout(() => { t.style.display = 'none'; }, 3200);
}
function openModal(id) { document.getElementById(id).classList.add('show'); }
function closeModal(id) { document.getElementById(id).classList.remove('show'); }
function openResetModal() { openModal('resetModal'); }
function openNewAreaModal() { document.getElementById('amLetter').value = ''; openModal('areaModal'); }

function filterProductsList(query) {
  const raw = String(query ?? '').trim();
  FIxtellFilterState.ptSearch = raw;
  filterTableRows('pt');
}
function clearProductsListSearch() {
  const input = document.getElementById('productsFilter');
  if (input) input.value = '';
  FIxtellFilterState.ptSearch = '';
  filterTableRows('pt');
}

function filterTable(query, tableId) {
  const raw = String(query || '').trim();
  const table = document.getElementById(tableId);
  if (!table) return;
  const numeric = /^\d+$/.test(raw);
  const normalized = normalizeProductName(raw);
  const rows = [...table.querySelectorAll('tbody tr')];

  // Para a tabela principal de produtos, filtra diretamente os dados da linha.
  // Evita recalcular distância de edição para todos os produtos a cada tecla,
  // o que causava lentidão/travamento em bases maiores.
  if (tableId === 'pt') {
    let directMatches = 0;
    rows.forEach(row => {
      const id = String(row.dataset.productId || row.cells[0]?.textContent || '').trim();
      const name = normalizeProductName(row.dataset.productName || row.cells[1]?.textContent || '');
      let visible = !raw;
      if (raw && numeric) visible = productIdMatches(id, raw);
      else if (raw) {
        visible = name.includes(normalized) || name.split(' ').some(token => token.startsWith(normalized));
        if (visible) directMatches++;
      }
      row.style.display = visible ? '' : 'none';
    });

    // Só usa tolerância a erros quando não houve correspondência direta.
    // Limita a busca aproximada a termos com pelo menos 4 caracteres.
    if (raw && !numeric && directMatches === 0 && normalized.length >= 4) {
      const fuzzyIds = new Set(searchProductsByName(raw).map(p => String(p.id)));
      rows.forEach(row => {
        const id = String(row.dataset.productId || row.cells[0]?.textContent || '').trim();
        row.style.display = fuzzyIds.has(id) ? '' : 'none';
      });
    }
    applyColumnFilters(tableId);
    return;
  }

  const matchedIds = (!raw || numeric) ? new Set() : new Set(searchProductsByName(raw).map(p => String(p.id)));
  rows.forEach(row => {
    if (!raw) { row.style.display = ''; return; }
    const cells = [...row.cells];
    const idIndex = tableId === 'mv' ? 2 : 0;
    const idCell = cells[idIndex];
    const rowId = idCell ? (idCell.textContent.match(/\(([^)]+)\)/)?.[1] || idCell.textContent.trim()) : '';
    let visible;
    if (numeric) visible = productIdMatches(rowId, raw);
    else {
      const productCell = tableId === 'mv' ? cells[2] : cells[1];
      const productText = normalizeProductName(productCell?.textContent || '');
      visible = productText.includes(normalized) || matchedIds.has(String(rowId));
      if (!visible) visible = normalizeProductName(row.innerText).includes(normalized);
    }
    row.style.display = visible ? '' : 'none';
  });
  applyColumnFilters(tableId);
}

const FIxtellFilterState = {};
function filterTextNorm(value) {
  return normalizeProductName(String(value ?? '')).replace(/\s+/g,' ').trim();
}
function filterTableRows(tableId) {
  const table=document.getElementById(tableId);
  if(!table) return;
  const panel=document.querySelector(`[data-filter-panel="${tableId}"]`);
  const rules=panel ? [...panel.querySelectorAll('.fx-filter-rule')].map(row=>({
    col:Number(row.querySelector('[data-fx-field]').value),
    op:row.querySelector('[data-fx-op]').value,
    value:row.querySelector('[data-fx-value]').value.trim()
  })).filter(rule=>rule.value!=='') : [];
  const searchRaw = tableId === 'pt'
    ? String(FIxtellFilterState.ptSearch ?? document.getElementById('productsFilter')?.value ?? '').trim()
    : '';
  const searchNumeric = /^\d+$/.test(searchRaw);
  const searchNorm = filterTextNorm(searchRaw);
  // Calcula correspondências uma única vez por digitação, não uma vez por linha.
  const matchedProductIds = (tableId === 'pt' && searchRaw)
    ? new Set(searchProducts(searchRaw).map(p => String(p.id))) : null;
  const productAddressIndex = tableId === 'pt'
    ? new Map((db.products || []).map(p => [String(p.id), filterTextNorm((p.loc || []).map(l => l.address).join(' '))])) : null;

  table.querySelectorAll('tbody tr').forEach(row=>{
    if(row.querySelector('td[colspan]')) return;
    const cells=[...row.cells];
    let searchMatch = true;

    if (tableId === 'pt' && searchRaw) {
      const id = String(row.dataset.productId || cells[0]?.textContent || '').trim();
      const name = filterTextNorm(row.dataset.productName || cells[1]?.textContent || '');
      const addressText = productAddressIndex.get(id) || '';
      searchMatch = matchedProductIds.has(id) ||
        (!searchNumeric && (name.includes(searchNorm) || addressText.includes(searchNorm)));
    }

    const rulesMatch=rules.every(rule=>{
      const cell=cells[rule.col]; if(!cell) return false;
      const actual=cell.textContent.trim(), expected=rule.value;
      const aNum=Number(actual.replace(/[^0-9,.-]/g,'').replace(',','.'));
      const bNum=Number(expected.replace(',','.'));
      if(['eq','gt','gte','lt','lte'].includes(rule.op) && Number.isFinite(aNum) && Number.isFinite(bNum)) {
        if(rule.op==='eq') return aNum===bNum;
        if(rule.op==='gt') return aNum>bNum;
        if(rule.op==='gte') return aNum>=bNum;
        if(rule.op==='lt') return aNum<bNum;
        if(rule.op==='lte') return aNum<=bNum;
      }
      const a=filterTextNorm(actual), b=filterTextNorm(expected);
      if(rule.op==='eq') return a===b;
      if(rule.op==='starts') return a.startsWith(b);
      if(rule.op==='not') return !a.includes(b);
      return a.includes(b);
    });
    row.style.display=(searchMatch && rulesMatch)?'':'none';
  });

  if (tableId === 'pt') {
    const visible=[...table.querySelectorAll('tbody tr')].filter(row =>
      !row.querySelector('td[colspan]') && row.style.display !== 'none').length;
    const total=[...table.querySelectorAll('tbody tr')].filter(row => !row.querySelector('td[colspan]')).length;
    const tag=document.getElementById('productsCountTag');
    if(tag) tag.textContent = searchRaw || rules.length ? `${visible} de ${total} produtos` : `${total} produtos`;
  }
}
function addFilterRule(tableId) {
  const panel=document.querySelector(`[data-filter-panel="${tableId}"]`), table=document.getElementById(tableId);
  if(!panel||!table) return;
  const headers=[...table.querySelectorAll('thead th')].map((th,i)=>({i,label:th.textContent.trim()||`Coluna ${i+1}`}));
  const rule=document.createElement('div'); rule.className='fx-filter-rule';
  rule.innerHTML=`<select data-fx-field aria-label="Campo">${headers.map(h=>`<option value="${h.i}">${h.label.replace(/[<>]/g,'')}</option>`).join('')}</select>
    <select data-fx-op aria-label="Condição"><option value="contains">contém</option><option value="eq">é igual a</option><option value="starts">começa com</option><option value="not">não contém</option><option value="gt">maior que</option><option value="gte">maior ou igual</option><option value="lt">menor que</option><option value="lte">menor ou igual</option></select>
    <input data-fx-value type="search" placeholder="Digite o valor do filtro" aria-label="Valor do filtro">
    <button type="button" class="sm danger" aria-label="Remover filtro">Remover</button>`;
  rule.querySelector('button').addEventListener('click',()=>{rule.remove();filterTableRows(tableId)});
  rule.querySelectorAll('select,input').forEach(el=>el.addEventListener('input',()=>filterTableRows(tableId)));
  panel.querySelector('.fx-filter-rules').appendChild(rule);
}
function clearColumnFilters(tableId) {
  const panel=document.querySelector(`[data-filter-panel="${tableId}"]`);
  if(panel) panel.querySelector('.fx-filter-rules').innerHTML='';
  const table=document.getElementById(tableId);
  if(table) table.querySelectorAll('tbody tr').forEach(row=>row.style.display='');
}
function applyColumnFilters(tableId) { filterTableRows(tableId); }
function initColumnFilters() {
  document.querySelectorAll('table').forEach((table,index)=>{
    if(!table.querySelector('thead th') || !table.querySelector('tbody')) return;
    if(!table.id) table.id=`fxTable${index+1}`;
    const tableId=table.id;
    if(document.querySelector(`[data-filter-panel="${tableId}"]`)) return;
    const panel=document.createElement('div');
    panel.className='fx-filter-panel'; panel.dataset.filterPanel=tableId; panel.style.display='none';
    panel.innerHTML=`<div class="fx-filter-head"><b>Filtros personalizados</b><button type="button" class="sm" onclick="clearColumnFilters('${tableId}')">Limpar filtros</button></div><div class="fx-filter-rules"></div><button type="button" class="sm primary" onclick="addFilterRule('${tableId}')">＋ Adicionar filtro</button>`;
    const toolbar=document.createElement('div'); toolbar.className='fx-filter-toolbar';
    const toggle=document.createElement('button'); toggle.type='button'; toggle.className='sm'; toggle.innerHTML='⚙ Filtros';
    toggle.addEventListener('click',()=>{panel.style.display=panel.style.display==='none'?'block':'none';});
    toolbar.appendChild(toggle);
    const wrap=table.closest('.panel') || table.parentElement;
    wrap.insertBefore(toolbar,table.parentElement);
    wrap.insertBefore(panel,table.parentElement);
  });
}
function toggleInlineProductFilter(inputId){
  const id=inputId+'Filters', panel=document.getElementById(id); if(!panel) return;
  panel.style.display=panel.style.display==='none'?'block':'none';
  const result=document.getElementById(inputId==='empProductQuery'?'empProductSearchResult':'productResult');
  const table=result?.querySelector('table');
  if(table){ if(!table.id) table.id=inputId+'ResultsTable'; initColumnFilters(); }
}

function toggleSidebar() {
  document.querySelector('.app').classList.toggle('sidebar-collapsed');
}

function go(p) {
  setTimeout(initColumnFilters, 0);
  document.querySelectorAll('.section').forEach(x => x.classList.remove('active'));
  const target = document.getElementById(p);
  if (!target) return;
  target.classList.add('active');
  document.querySelector('.app').classList.toggle('dashboard-home', p === 'dashboard');
  document.querySelectorAll('[data-page]').forEach(x => x.classList.toggle('active', x.dataset.page === p));
  const names = {
    dashboard:'Dashboard', consulta:'Consultar produtos', produtos:'Produtos',
    programacao:'Programação de contagens', contagem:'Contagem rápida', enderecos:'Endereçamento',
    addressDetail:'Produtos do endereço', movimentacoes:'Movimentações', inventario:'Inventário IXC',
    divergencias:'Análise de divergências', usuarios:'Usuários e ajustes', employeeHome:'Modo Colaborador'
  };
  document.getElementById('crumb').textContent = names[p] || p;

  if (p !== 'dashboard' && p !== 'employeeHome' && !target.querySelector('[data-dashboard-back]')) {
    const back = document.createElement('button');
    back.type = 'button'; back.dataset.dashboardBack = '1'; back.className = 'back-dashboard';
    back.textContent = '← Voltar ao Dashboard'; back.onclick = () => go('dashboard');
    target.insertBefore(back, target.firstChild);
  }
  if (p === 'enderecos') { showAddressAreas(); renderAddressAreas(); }
  setTimeout(initColumnFilters, 50);
}

document.querySelectorAll('[data-page]').forEach(btn => {
  btn.addEventListener('click', () => go(btn.dataset.page));
});

function toggleMode() {
  if (!isMaster()) { toast('Acesso restrito ao usuário Master.'); return; }

  const body = document.body;
  const appEl = document.querySelector('.app');
  const btn = document.getElementById('modeToggle');
  const employeeScreen = document.getElementById('employeeHome');
  const returningToMaster = body.classList.contains('employee-mode');

  if (appEl) appEl.classList.remove('mobile-menu-open');
  body.classList.remove('mobile-menu-open');

  // Fecha os dois drawers antes de trocar o painel.
  const employeeDrawer = document.querySelector('#employeeHome .employee-nav');
  if (employeeDrawer) {
    // O estado de drawer é controlado pelo CSS responsivo. Não persistir
    // transform/visibility inline entre a troca Master <-> Colaborador.
    employeeDrawer.style.removeProperty('transform');
    employeeDrawer.style.removeProperty('visibility');
    employeeDrawer.style.removeProperty('pointer-events');
  }
  const masterDrawer = document.getElementById('sidebar');
  if (masterDrawer) {
    masterDrawer.style.removeProperty('transform');
    masterDrawer.style.removeProperty('visibility');
    masterDrawer.style.removeProperty('pointer-events');
  }

  if (!returningToMaster) {
    // Entrada no modo colaborador: somente esta seção pode ficar visível.
    document.querySelectorAll('.section').forEach(section => {
      section.classList.remove('active');
      if (section !== employeeScreen) section.style.setProperty('display', 'none', 'important');
    });
    body.classList.add('employee-mode');
    // A gaveta mobile inicia fechada pelo CSS responsivo. No desktop,
    // a navegação do colaborador deve iniciar aberta, como no Master.
    if (appEl) appEl.classList.remove('sidebar-collapsed');
    if (employeeScreen) {
      employeeScreen.classList.add('active');
      employeeScreen.style.setProperty('display', 'block', 'important');
    }
    if (btn) btn.textContent = 'Sair da visão do colaborador';
    showEmployeeView('dashboard');
  } else {
    // Saída do modo colaborador: oculta a seção inteira e limpa seu estado.
    body.classList.remove('employee-mode');
    if (employeeScreen) {
      employeeScreen.classList.remove('active');
      employeeScreen.style.setProperty('display', 'none', 'important');
    }
    if (appEl) appEl.classList.remove('sidebar-collapsed');

    // Remove estilos inline deixados pelas telas internas do colaborador.
    ['empViewDashboard','empViewHome','empViewLookup','empViewMovements','empViewWork','empViewDone'].forEach(id => {
      const view = document.getElementById(id);
      if (view) view.style.removeProperty('display');
    });

    // Garante que somente o dashboard Master esteja ativo e visível.
    document.querySelectorAll('.section').forEach(section => {
      section.classList.remove('active');
      if (section !== employeeScreen) section.style.removeProperty('display');
    });
    if (btn) btn.textContent = 'Visualizar colaborador';
    go('dashboard');
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }

  // Recalcula navegação móvel após a troca de contexto.
  if (typeof window.syncMobileNavigation === 'function') window.syncMobileNavigation();
}

/* ============ Renderização Global ============ */
function renderAll() {
  renderDashboard();
  renderProductsTable();
  renderInventoryTables();
  renderUsersTable();
  renderMovementsTable();
  renderRequests();
  renderTasksTable();
  renderAssignDropdowns();
  renderQuickCountDropdowns();
  renderAddressAreas();
  if (document.body.classList.contains('employee-mode')) {
    renderEmployeeHome();
    if(document.getElementById('empViewDashboard')?.style.display !== 'none') renderEmployeeDashboard();
  }
}


const ACCURACY_CHART_SELECTION_KEY = 'fixtell-accuracy-month-selection-v1';
function currentAccuracyMonthKey(){
 const d=new Date(); return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0');
}
function accuracyMonthLabel(key){
 const parts=String(key||'').split('-').map(Number);
 if(parts.length!==2||!parts[0]||!parts[1]) return key;
 return new Date(parts[0],parts[1]-1,1).toLocaleDateString('pt-BR',{month:'short',year:'numeric'}).replace('.','');
}
function calculateAccuracySnapshot(){
 let ok=0,div=0,uncounted=0;
 (db.products||[]).forEach(p=>{
  const st=getProductStatus(p);
  if(st.diff===null) uncounted++;
  else if(st.diff===0) ok++;
  else div++;
 });
 const analyzed=ok+div;
 return {accuracy:analyzed?(ok/analyzed)*100:null,ok,div,uncounted,analyzed,total:(db.products||[]).length,updatedAt:new Date().toISOString()};
}
function updateCurrentAccuracySnapshot(){
 if(!db.accuracyMonthlySnapshots||typeof db.accuracyMonthlySnapshots!=='object') db.accuracyMonthlySnapshots={};
 const key=currentAccuracyMonthKey();
 db.accuracyMonthlySnapshots[key]=calculateAccuracySnapshot();
}
function getAccuracyChartSelection(){
 const current=currentAccuracyMonthKey();
 try{
  const saved=JSON.parse(localStorage.getItem(ACCURACY_CHART_SELECTION_KEY)||'[]');
  const valid=Array.isArray(saved)?saved.filter(x=>/^\d{4}-\d{2}$/.test(x)):[];
  return [...new Set(valid.length?valid:[current])].sort();
 }catch(e){return [current];}
}
let accuracyChartMonths=getAccuracyChartSelection();
function persistAccuracyChartSelection(){
 try{localStorage.setItem(ACCURACY_CHART_SELECTION_KEY,JSON.stringify(accuracyChartMonths));}catch(e){}
}
function addAccuracyChartMonth(){
 const input=document.getElementById('accuracyMonthPicker');
 const key=input&&input.value;
 if(!key||!/^\d{4}-\d{2}$/.test(key)){toast('Selecione um mês válido.');return;}
 if(!accuracyChartMonths.includes(key)) accuracyChartMonths.push(key);
 accuracyChartMonths.sort();
 persistAccuracyChartSelection();
 renderAccuracyHistoryChart();
}
function removeAccuracyChartMonth(key){
 if(accuracyChartMonths.length<=1){toast('Mantenha pelo menos um mês no gráfico.');return;}
 accuracyChartMonths=accuracyChartMonths.filter(x=>x!==key);
 persistAccuracyChartSelection();
 renderAccuracyHistoryChart();
}
function renderAccuracyHistoryChart(){
 const canvas=document.getElementById('accuracyChartCanvas');
 const chips=document.getElementById('accuracyMonthChips');
 const subtitle=document.getElementById('accuracyChartSubtitle');
 const picker=document.getElementById('accuracyMonthPicker');
 if(!canvas||!chips) return;
 const current=currentAccuracyMonthKey();
 if(!accuracyChartMonths.length) accuracyChartMonths=[current];
 if(!accuracyChartMonths.includes(current) && accuracyChartMonths.length===0) accuracyChartMonths=[current];
 accuracyChartMonths=[...new Set(accuracyChartMonths)].sort();
 if(picker) picker.value=current;
 chips.innerHTML=accuracyChartMonths.map(k=>`<span class="accuracy-month-chip">${escapeHtml(accuracyMonthLabel(k))}<button type="button" aria-label="Remover ${escapeHtml(accuracyMonthLabel(k))}" onclick="removeAccuracyChartMonth('${k}')">×</button></span>`).join('');
 const snapshots=db.accuracyMonthlySnapshots||{};
 const live=calculateAccuracySnapshot();
 const rows=accuracyChartMonths.map(k=>({key:k,label:accuracyMonthLabel(k),data:k===current?live:(snapshots[k]||null)}));
 const available=rows.filter(r=>r.data&&r.data.accuracy!==null);
 const currentRow=rows.find(r=>r.key===current);
 const pill=document.getElementById('chartAccuracyPill');
 if(pill) pill.textContent=currentRow&&currentRow.data&&currentRow.data.accuracy!==null?currentRow.data.accuracy.toFixed(1).replace('.',',')+'%':'—';
 if(subtitle) subtitle.textContent='Dados reais registrados por mês · '+available.length+' de '+rows.length+' mês(es) com conferência';
 if(!available.length){
  canvas.innerHTML='<div class="accuracy-chart-empty">Ainda não há conferências suficientes para gerar o gráfico.<br>Quando os produtos forem conferidos, a acuracidade aparecerá aqui.</div>';
  return;
 }
 const W=620,H=220,left=45,right=600,top=25,bottom=166;
 const vals=available.map(r=>r.data.accuracy);
 const min=Math.max(0,Math.min(0,...vals)-5),max=Math.min(100,Math.max(100,...vals)+2);
 const y=v=>bottom-((v-min)/(max-min||1))*(bottom-top);
 const x=i=>available.length===1?(left+right)/2:left+i*(right-left)/(available.length-1);
 const pts=available.map((r,i)=>[x(i),y(r.data.accuracy)]);
 const line=pts.map(p=>p[0].toFixed(1)+','+p[1].toFixed(1)).join(' ');
 const area='M '+pts[0][0]+' '+bottom+' L '+pts.map(p=>p[0]+' '+p[1]).join(' L ')+' L '+pts[pts.length-1][0]+' '+bottom+' Z';
 const grid=[0,1,2,3].map(i=>{const gy=top+i*(bottom-top)/3;const val=max-i*(max-min)/3;return `<line x1="${left}" y1="${gy}" x2="${right}" y2="${gy}" stroke="var(--line)" stroke-dasharray="3 5"/><text x="8" y="${gy+4}" fill="var(--muted)" font-size="10">${Math.round(val)}%</text>`}).join('');
 const labels=available.map((r,i)=>`<text x="${x(i)}" y="202" text-anchor="middle" fill="var(--muted)" font-size="11">${escapeHtml(r.label)}</text>`).join('');
 const dots=available.map((r,i)=>`<circle cx="${x(i)}" cy="${y(r.data.accuracy)}" r="5" fill="#F09A62" stroke="var(--panel)" stroke-width="3"><title>${escapeHtml(r.label)}: ${r.data.accuracy.toFixed(1).replace('.',',')}% (${r.data.ok}/${r.data.analyzed} conferidos sem divergência)</title></circle>`).join('');
 const single=available.length===1?`<text x="${x(0)}" y="${Math.max(14,y(vals[0])-14)}" text-anchor="middle" fill="var(--txt)" font-size="12" font-weight="700">${vals[0].toFixed(1).replace('.',',')}%</text>`:'';
 canvas.innerHTML=`<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Acuracidade mensal real"><defs><linearGradient id="accuracyAreaFill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="#6E9AB8" stop-opacity=".3"/><stop offset="100%" stop-color="#6E9AB8" stop-opacity="0"/></linearGradient></defs>${grid}<path d="${area}" fill="url(#accuracyAreaFill)"/><polyline points="${line}" fill="none" stroke="#83AFCB" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${dots}${labels}${single}</svg>`;
}

function renderDashboard() {
  renderAccuracyHistoryChart();
  const totalProducts = db.products.length;
  let okCount = 0, divCount = 0, uncountedCount = 0;
  db.products.forEach(p => {
    const st = getProductStatus(p);
    if (st.diff === null) uncountedCount++;
    else if (st.diff === 0) okCount++;
    else divCount++;
  });
  const analyzedCount = okCount + divCount;
  const acc = analyzedCount ? ((okCount / analyzedCount) * 100) : 0;
  document.getElementById('kpiAccuracy').textContent = totalProducts ? (acc.toFixed(1).replace('.', ',') + '%') : '—';
  document.getElementById('kpiAccuracySub').textContent = analyzedCount ? (okCount + ' de ' + analyzedCount + ' itens conferidos sem divergência') : 'Nenhum produto conferido';
  document.getElementById('kpiAccuracyBar').style.width = acc + '%';
  document.getElementById('chartAccuracyPill').textContent = totalProducts ? (acc.toFixed(1).replace('.', ',') + '%') : '—';

  document.getElementById('kpiDivergent').textContent = divCount;
  document.getElementById('kpiDivergentSub').textContent = totalProducts ? (uncountedCount + ' não conferidos · ' + divCount + ' divergentes') : 'Nenhum produto cadastrado';

  const allAddrs = getAllAddresses();
  const occupiedAddrs = allAddrs.filter(a => getAddressProducts(a).length > 0);
  const occPct = allAddrs.length ? Math.round((occupiedAddrs.length / allAddrs.length) * 100) : 0;
  document.getElementById('kpiAddresses').innerHTML = occupiedAddrs.length + ' <small>/ ' + allAddrs.length + '</small>';
  document.getElementById('kpiAddressesBar').style.width = occPct + '%';
  document.getElementById('kpiAddressesPct').textContent = occPct + '% dos endereços com saldo';
  document.getElementById('chartAreasPill').textContent = occupiedAddrs.length + ' / ' + allAddrs.length;

  document.getElementById('kpiMovements').textContent = db.movements.length;

  // Bars por área
  const areaBars = document.getElementById('dashboardAreaBars');
  const areaKeys = Object.keys(db.areas).sort(addressNaturalSort);
  areaBars.innerHTML = areaKeys.length ? areaKeys.map(area => {
    const list = db.areas[area];
    const occ = list.filter(a => getAddressProducts(a).length > 0).length;
    const pct = list.length ? Math.round((occ / list.length) * 100) : 0;
    return `<div class="bar-row"><span>${area}</span><div class="bar-track"><i style="width:${pct}%"></i></div><b>${pct}%</b></div>`;
  }).join('') : '<div class="muted" style="font-size:12px;text-align:center;padding:18px 0">Nenhuma área cadastrada ainda.</div>';
  document.getElementById('dashboardAreaTotalLabel').textContent = 'Total: ' + allAddrs.length + ' endereços';

  // Resumo
  document.getElementById('dashTotalProducts').textContent = totalProducts;
  document.getElementById('dashPendingTasks').textContent = db.tasks.filter(t => t.status !== 'Concluída').length;
  document.getElementById('dashDoneTasks').textContent = db.tasks.filter(t => t.status === 'Concluída').length;
  document.getElementById('dashActiveUsers').textContent = db.users.filter(u => u.status === 'Ativo').length;

  // Top endereços
  const topBox = document.getElementById('dashboardTopAddresses');
  topBox.innerHTML = allAddrs.length ? allAddrs.slice(0, 4).map(a => {
    const items = getAddressProducts(a);
    return `<button class="dash-address" onclick="openAddressDetail('${a}')"><b>${a}</b><small>${items.length} produto(s) · ${items.length ? 'Com saldo' : 'Vazio'}</small></button>`;
  }).join('') : '<div class="muted" style="grid-column:1/-1;font-size:12px;padding:12px 0">Nenhum endereço cadastrado. Cadastre em Endereçamento ou durante a conferência do colaborador.</div>';
}

function renderProductsTable() {
  const tbody = document.getElementById('productsTableBody');
  document.getElementById('productsCountTag').textContent = db.products.length + ' produtos';
  if (!db.products.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center;color:var(--muted);padding:20px">Nenhum produto cadastrado. Importe a planilha IXC em Movimentações ou cadastre um produto autorizado.</td></tr>';
    return;
  }
  tbody.innerHTML = db.products.map(p => {
    const phys = getPhysicalTotal(p);
    const st = getProductStatus(p);
    const diffClass = st.diff === null ? '' : (st.diff === 0 ? 'green' : (st.diff < 0 ? 'red' : 'orange'));
    const diffText = st.diff === null ? '—' : `${st.diff > 0 ? '+' : ''}${st.diff.toLocaleString('pt-BR')}`;
    return `<tr data-product-id="${String(p.id).replace(/"/g,'&quot;')}" data-product-name="${String(p.name).replace(/"/g,'&quot;')}">
      <td><b>${p.id}</b></td>
      <td>${p.name}</td>
      <td>${p.unit}</td>
      <td>${Number(p.ixcBalance || 0).toLocaleString('pt-BR')}</td>
      <td><b>${phys.toLocaleString('pt-BR')}</b></td>
      <td class="${diffClass}">${diffText}</td>
      <td><span class="tag ${st.cls}">${st.label}</span></td>
      <td><button class="sm" onclick="quickConsult('${p.id}')">Locais</button></td>
    </tr>`;
  }).join('');
  const searchInput = document.getElementById('productsFilter');
  if (searchInput) FIxtellFilterState.ptSearch = searchInput.value.trim();
  filterTableRows('pt');
}

function quickConsult(id) {
  go('consulta');
  document.getElementById('productSearch').value = id;
  searchProduct();
}

function renderInventoryTables() {
  let ok = 0, div = 0;
  const invBody = document.getElementById('inventoryTableBody');
  const divBody = document.getElementById('divergentTableBody');
  const invRows = [];
  const divRows = [];

  db.products.forEach(p => {
    const phys = getPhysicalTotal(p);
    const st = getProductStatus(p);
    const addrs = (p.loc || []).map(l => `${l.address}(${l.qty})`).join(', ') || '—';
    const diffClass = st.diff === null ? '' : (st.diff === 0 ? 'green' : (st.diff < 0 ? 'red' : 'orange'));
    const diffText = st.diff === null ? '—' : `${st.diff > 0 ? '+' : ''}${st.diff.toLocaleString('pt-BR')}`;
    if (st.diff === 0) ok++; else if (st.diff !== null) div++;

    invRows.push(`<tr>
      <td><b>${p.id}</b></td><td>${p.name}</td><td>${p.unit}</td>
      <td>${Number(p.ixcBalance || 0).toLocaleString('pt-BR')}</td>
      <td><b>${phys.toLocaleString('pt-BR')}</b></td>
      <td class="${diffClass}">${diffText}</td>
      <td style="font-size:11px;color:var(--muted)">${addrs}</td>
      <td><span class="tag ${st.cls}">${st.label}</span></td>
    </tr>`);

    if (st.diff !== null && st.diff !== 0) {
      divRows.push(`<tr>
        <td><b>${p.id}</b></td><td>${p.name}</td>
        <td>${Number(p.ixcBalance || 0).toLocaleString('pt-BR')}</td>
        <td><b>${phys.toLocaleString('pt-BR')}</b></td>
        <td class="${diffClass}">${diffText}</td>
        <td style="font-size:11px;color:var(--muted)">${addrs}</td>
        <td><span class="tag warn">Divergente</span></td>
      </tr>`);
    }
  });

  document.getElementById('invTotal').textContent = db.products.length;
  document.getElementById('invOk').textContent = ok;
  document.getElementById('invDiff').textContent = div;
  invBody.innerHTML = invRows.join('');
  divBody.innerHTML = divRows.length ? divRows.join('') : '<tr><td colspan="7" style="text-align:center;color:var(--green)">Nenhuma divergência encontrada!</td></tr>';
}

/* ============ Busca centralizada: ID exato e descrição tolerante ============ */
function canonicalNumericId(value) {
  // Mantém o ID como identificador literal: 26 é diferente de 0026, 126 e 526.
  // A função existe para validar duplicidades dentro da planilha sem alterar o ID.
  const id = String(value ?? '').trim().replace(/\s+/g, '').replace(/\.0+$/, '').toUpperCase();
  return id || null;
}
function normalizeProductId(value) {
  // ID é literal: não remove zeros à esquerda nem aceita correspondência parcial.
  return String(value ?? '').trim().replace(/\s+/g, '').replace(/\.0+$/, '').toUpperCase();
}
function productIdMatches(productId, query) {
  const stored = normalizeProductId(productId);
  const searched = normalizeProductId(query);
  return !!stored && !!searched && stored === searched;
}
function normalizeProductName(value) {
  return String(value ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLocaleLowerCase('pt-BR').replace(/[^a-z0-9]+/g, ' ').trim().replace(/\s+/g, ' ');
}
function nameEditDistance(a, b) {
  if (a === b) return 0;
  if (!a) return b.length;
  if (!b) return a.length;
  const rows = Array.from({length:a.length+1}, () => Array(b.length+1).fill(0));
  for (let i=0;i<=a.length;i++) rows[i][0]=i;
  for (let j=0;j<=b.length;j++) rows[0][j]=j;
  for (let i=1;i<=a.length;i++) for (let j=1;j<=b.length;j++) {
    const cost = a[i-1]===b[j-1] ? 0 : 1;
    rows[i][j]=Math.min(rows[i-1][j]+1, rows[i][j-1]+1, rows[i-1][j-1]+cost);
    if (i>1 && j>1 && a[i-1]===b[j-2] && a[i-2]===b[j-1]) rows[i][j]=Math.min(rows[i][j],rows[i-2][j-2]+1);
  }
  return rows[a.length][b.length];
}
function productNameScore(productName, query) {
  const name=normalizeProductName(productName), q=normalizeProductName(query);
  if (!name || !q) return 0;
  if (name===q) return 1200;
  // Termo em qualquer posição: bobina encontra bobina drop, drop bobina etc.
  if (name.includes(q)) return 1000 + Math.min(q.length,100);
  const queryTokens=q.split(' ').filter(Boolean), nameTokens=name.split(' ').filter(Boolean);
  if (!queryTokens.length) return 0;
  let total=0;
  for (const qt of queryTokens) {
    let best=0;
    for (const nt of nameTokens) {
      if (nt===qt) best=Math.max(best,120);
      else if (nt.startsWith(qt)) best=Math.max(best,100);
      else if (qt.startsWith(nt) && nt.length>=3) best=Math.max(best,85);
      else {
        const maxLen=Math.max(nt.length,qt.length);
        const allowed=maxLen>=9?2:maxLen>=5?1:0;
        const distance=nameEditDistance(nt,qt);
        if (allowed && distance<=allowed) best=Math.max(best,75-distance*15);
      }
    }
    // Para busca de mais de uma palavra, todas precisam combinar.
    if (!best) return 0;
    total+=best;
  }
  return total/queryTokens.length;
}
function searchProductsByName(query) {
  const q=normalizeProductName(query);
  if (!q) return [];
  return db.products.map(product=>({product,score:productNameScore(product.name,q)}))
    .filter(x=>x.score>0)
    .sort((a,b)=>b.score-a.score || String(a.product.name).localeCompare(String(b.product.name),'pt-BR'))
    .map(x=>x.product);
}
function normalizeScannedCode(value) {
  return String(value ?? '').trim().replace(/[\\s-]/g,'').toUpperCase();
}
function productBarcodeValues(product) {
  const values = [product?.barcode, product?.barCode, product?.codigoBarras,
    product?.codigo_barras, product?.ean, product?.gtin,
    ...(Array.isArray(product?.barcodes) ? product.barcodes : [])];
  return [...new Set(values.map(normalizeScannedCode).filter(Boolean))];
}
function productBarcodeMatches(product, query) {
  const code = normalizeScannedCode(query);
  return !!code && productBarcodeValues(product).includes(code);
}
function searchProducts(query) {
  const raw=String(query ?? '').trim();
  if (!raw) return [];
  // No Fixtell, o ID importado do IXC é a referência principal e corresponde ao código lido.
  // Prioriza sempre o ID exato para evitar que um campo barcode antigo cause falso positivo.
  const exactId=db.products.filter(p=>productIdMatches(p.id,raw));
  if (exactId.length) return exactId;
  const barcodeMatches=db.products.filter(p=>productBarcodeMatches(p,raw));
  if (barcodeMatches.length) return barcodeMatches;
  if (/^\d+$/.test(raw)) return [];
  return searchProductsByName(raw);
}
function findProductByInput(query) {
  const matches=searchProducts(query);
  return matches.length===1 ? matches[0] : null;
}
function updateProductPicker(inputId, selectId, suggestionsId) {
  const input=document.getElementById(inputId), select=document.getElementById(selectId), box=document.getElementById(suggestionsId);
  const q=input.value.trim();
  if (!q) { box.style.display='none'; return; }
  const matches=searchProducts(q);
  if (!matches.length) { box.innerHTML='<div class="empty-readings">Nenhum produto encontrado.</div>'; box.style.display='block'; return; }
  box.innerHTML=matches.slice(0,80).map(p=>`<button type="button" class="manual-suggestion" onclick="chooseProductPicker('${selectId}','${suggestionsId}','${inputId}','${String(p.id)}')"><span><b>${p.name}</b><br><small class="muted">ID ${p.id} · ${p.unit}</small></span><strong>Selecionar</strong></button>`).join('');
  box.style.display='block';
}
function chooseProductPicker(selectId, suggestionsId, inputId, productId) {
  const select=document.getElementById(selectId), box=document.getElementById(suggestionsId), input=document.getElementById(inputId);
  select.value=productId;
  const p=db.products.find(x=>String(x.id)===String(productId));
  if (p) input.value=`${p.id} — ${p.name}`;
  box.style.display='none';
}
function movementProductKeydown(event) {
  if (event.key !== 'Enter') return;
  event.preventDefault();
  const q = event.currentTarget.value.trim();
  const matches = searchProducts(q);
  if (/^\d+$/.test(q)) {
    const p = findProductByInput(q);
    if (p) chooseProductPicker('mmProduct','mmProductSuggestions','mmProductSearch',String(p.id));
    else toast('ID/código de barras não encontrado.');
  } else if (matches.length === 1) {
    chooseProductPicker('mmProduct','mmProductSuggestions','mmProductSearch',String(matches[0].id));
  } else if (matches.length > 1) {
    document.getElementById('mmProductSuggestions').style.display = 'block';
  }
}
function renderSearchResultList(container, matches, onChooseName) {
  if (!matches.length) { container.style.display='none'; container.innerHTML=''; return; }
  container.innerHTML='<h3 style="margin:0 0 8px">Produtos encontrados — selecione o correto</h3>'+matches.slice(0,100).map(p=>`<button type="button" class="manual-suggestion" onclick="${onChooseName}('${String(p.id)}')"><span><b>${p.name}</b><br><small class="muted">ID ${p.id} · ${p.unit}</small></span><strong>Ver produto</strong></button>`).join('');
  container.style.display='block';
}

function normalizeIXCHeader(value) {
  return String(value ?? '').trim().toLocaleLowerCase('pt-BR')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

/* ============ Consulta de Produtos ============ */
function searchProduct() {
  const q=document.getElementById('productSearch').value.trim();
  const result=document.getElementById('productResult'), empty=document.getElementById('productEmpty');
  const list=document.getElementById('productSearchMatches');
  if (!q) { result.style.display='none'; list.style.display='none'; empty.style.display='block'; empty.textContent='Digite um ID ou nome para consultar.'; return; }
  const matches=searchProducts(q);
  if (!matches.length) { result.style.display='none'; list.style.display='none'; empty.style.display='block'; empty.textContent='Produto não encontrado no banco local.'; return; }
  empty.style.display='none';
  if (matches.length>1) {
    result.style.display='none';
    renderSearchResultList(list,matches,'showProductById');
    return;
  }
  list.style.display='none';
  showProductDetails(matches[0]);
}
function showProductById(id) {
  const p=db.products.find(x=>String(x.id)===String(id));
  if (p) { document.getElementById('productSearchMatches').style.display='none'; showProductDetails(p); }
}
function showProductDetails(p) {
  const result=document.getElementById('productResult'), empty=document.getElementById('productEmpty');
  const phys=getPhysicalTotal(p), st=getProductStatus(p);
  document.getElementById('resName').textContent=p.name;
  document.getElementById('resId').textContent='ID IXC: '+p.id;
  document.getElementById('resTotal').textContent=phys.toLocaleString('pt-BR');
  document.getElementById('resUnit').textContent='Unidade: '+p.unit;
  document.getElementById('resIxc').textContent=Number(p.ixcBalance).toLocaleString('pt-BR');
  document.getElementById('resDiff').textContent=st.diff===null?'Status: Não conferido':'Diferença: '+(st.diff>0?'+':'')+st.diff.toLocaleString('pt-BR');
  document.getElementById('resLocations').textContent=(p.loc||[]).length;
  const lastLoc=(p.loc||[])[0];
  document.getElementById('resDate').textContent=lastLoc?lastLoc.date:'Sem conferência';
  document.getElementById('locationRows').innerHTML=(p.loc&&p.loc.length)?p.loc.map(l=>`<tr><td><b>${l.address}</b></td><td>${Number(l.qty).toLocaleString('pt-BR')} ${p.unit}</td><td>${l.date}</td><td>${l.by}</td><td><span class="tag ok">Com saldo</span></td></tr>`).join(''):'<tr><td colspan="5" style="text-align:center;color:var(--muted)">Nenhum saldo físico alocado em endereços.</td></tr>';
  result.style.display='block'; empty.style.display='none';
}

function clearProductSearch() {
  document.getElementById('productSearch').value = '';
  searchProduct();
  document.getElementById('productSearch').focus();
}

/* ============ Cadastro de Produtos ============ */
function openProductModal() {
  if (isColab()) { toast('Cadastro de produtos restrito ao supervisor ou administrador.'); return; }
  openModal('productHubModal');
}

function importProductsFromHub() {
  if (!isMaster() && !isAdmin()) { toast('Somente Master ou Administrativo autorizado pode importar a planilha IXC.'); return; }
  closeModal('productHubModal');
  const input = document.getElementById('excelFileInput');
  if (input) input.click();
  else toast('Seletor de planilha IXC não encontrado.');
}

function openManualProductModal() {
  if (isColab()) { toast('Cadastro de produtos restrito ao supervisor ou administrador.'); return; }
  closeModal('productHubModal');
  document.getElementById('pmId').value = '';
  document.getElementById('pmName').value = '';
  document.getElementById('pmBarcode').value = '';
  document.getElementById('pmUnit').value = 'UN';
  document.getElementById('pmIxc').value = '0';
  document.getElementById('pmQty').value = '0';
  const addrSel = document.getElementById('pmAddr');
  addrSel.innerHTML = '<option value="">Nenhum</option>' + getAllAddresses().map(a => `<option value="${a}">${a}</option>`).join('');
  openModal('productModal');
}

function saveNewProduct() {
  if (isColab()) { toast('Cadastro de produtos não permitido. Solicite ao supervisor ou administrador a importação da planilha IXC.'); return; }
  const id = document.getElementById('pmId').value.trim();
  const name = document.getElementById('pmName').value.trim();
  const unit = document.getElementById('pmUnit').value;
  const ixc = Number(document.getElementById('pmIxc').value) || 0;
  const addr = document.getElementById('pmAddr').value;
  const qty = Number(document.getElementById('pmQty').value) || 0;
  const barcode = normalizeScannedCode(document.getElementById('pmBarcode').value || '');

  if (!id || !name) { toast('Informe ID IXC e Descrição.'); return; }
  if (db.products.some(p => productIdMatches(p.id, id))) {
    toast('Já existe um produto com o ID ' + id + '.'); return;
  }

  const newProd = { id, name, unit, ixcBalance: ixc, loc: [] };
  if (barcode) newProd.barcode = barcode;
  if (addr && qty > 0) {
    newProd.loc.push({ address: addr, qty, date: todayBR(), by: 'Cadastro' });
  }
  db.products.push(newProd);
  saveDB();
  closeModal('productModal');
  toast('Produto ' + name + ' cadastrado com sucesso!');
}

/* ============ Importação e Exportação Excel (.xlsx) ============ */
function exportExcel(type) {
  if (typeof XLSX === 'undefined') {
    toast('Biblioteca SheetJS não carregou. Verifique sua conexão com a internet.');
    return;
  }
  const rows = db.products.map(p => {
    const phys = getPhysicalTotal(p);
    const st = getProductStatus(p);
    const addrs = (p.loc || []).map(l => `${l.address}:${l.qty}`).join('; ');
    return {
      'ID IXC': p.id,
      'Descrição': p.name,
      'Código de barras': p.barcode || '',
      'Unidade': p.unit,
      'Saldo IXC': Number(p.ixcBalance) || 0,
      'Saldo Físico': phys,
      'Diferença': st.diff === null ? '' : st.diff,
      'Status': st.label,
      'Endereços': addrs
    };
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, type === 'inventario' ? 'Inventario IXC' : 'Produtos');
  const fileName = type === 'inventario' ? 'fixtell_stock_inventario.xlsx' : 'fixtell_stock_produtos.xlsx';
  XLSX.writeFile(wb, fileName);
  toast('Planilha "' + fileName + '" exportada com sucesso!');
}

function handleExcelImport(event) {
  if (!isMaster() && !isAdmin()) { toast('Somente Master ou Administrativo autorizado pode importar a planilha IXC.'); event.target.value=''; return; }
  const file = event.target.files[0];
  if (!file) return;
  if (typeof XLSX === 'undefined') {
    toast('Biblioteca SheetJS não carregou.');
    event.target.value = '';
    return;
  }
  const reader = new FileReader();
  reader.onload = function(e) {
    try {
      const data = new Uint8Array(e.target.result);
      const workbook = XLSX.read(data, { type: 'array', cellText: true, cellDates: false });
      const sheetName = workbook.SheetNames[0];
      // raw:false respeita o texto exibido no Excel (inclusive IDs formatados com zeros à esquerda).
      const json = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName], { defval: '', raw: false });
      if (!json.length) { toast('A planilha selecionada está vazia.'); return; }
      const firstHeaders = Object.keys(json[0]).map(normalizeIXCHeader);
      if (!firstHeaders.some(h => ['id','idixc','codigo'].includes(h)) ||
          !firstHeaders.some(h => ['descricao','nome','produto','descricaoproduto'].includes(h))) {
        toast('Planilha não reconhecida: confira se contém as colunas ID e Produto/Descrição. Nenhum dado foi alterado.');
        return;
      }

      let added = 0, updated = 0, skipped = 0;
      const importedIds = new Set();
      json.forEach(row => {
        const fields = {};
        Object.keys(row).forEach(k => { fields[normalizeIXCHeader(k)] = row[k]; });

        const id = normalizeProductId(fields.id ?? fields.idixc ?? fields.codigo ?? '');
        const name = String(fields.descricao ?? fields.nome ?? fields.produto ?? fields.descricaoproduto ?? '').trim();
        const unit = String(fields.unidade ?? fields.und ?? fields.un ?? 'UN').trim().toUpperCase() || 'UN';
        const barcode = normalizeScannedCode(fields.codigobarras ?? fields.codigodebarras ?? fields.ean ?? fields.gtin ?? '');
        // O relatório oficial do IXC usa a coluna "Estoque".
        const rawBal = fields.saldoixc ?? fields.saldo ?? fields.estoque ?? 0;
        const balanceText = String(rawBal ?? '0').trim().replace(/\.(?=\d{3}(?:\D|$))/g, '').replace(',', '.');
        const parsedBalance = Number(balanceText);
        const ixcBalance = Number.isFinite(parsedBalance) ? parsedBalance : 0;

        if (!id || !name) { skipped++; return; }
        const canonical = canonicalNumericId(id) ?? id;
        if (importedIds.has(canonical)) { skipped++; return; }
        importedIds.add(canonical);

        const existing = db.products.find(p => productIdMatches(p.id, id));
        if (existing) {
          // A planilha de atualização altera exclusivamente o saldo IXC.
          // Cadastro, unidade, endereços, saldo físico, conferência e históricos são preservados.
          existing.ixcBalance = ixcBalance;
          updated++;
        } else {
          db.products.push({ id, name, unit, ixcBalance, ...(barcode ? {barcode} : {}), loc: [], createdByImport: true });
          added++;
        }
      });

      saveDB();
      toast(`Entrada IXC concluída: ${added} produto(s) novo(s), ${updated} atualizado(s), ${skipped} ignorado(s). Saldos físicos, endereços e contagens foram preservados.`);
    } catch (err) {
      console.error('Falha na importação IXC:', err); toast('Não foi possível concluir a importação. Nenhum saldo físico ou endereço deve ser alterado. Detalhe: ' + (err && err.message ? err.message : 'erro desconhecido'));
    } finally {
      event.target.value = '';
    }
  };
  reader.readAsArrayBuffer(file);
}

/* ============ Usuários ============ */
function renderUsersTable() {
  const tbody = document.getElementById('usersTableBody');
  const master = isMaster();
  tbody.innerHTML = db.users.map(u => {
    const isActive = u.status === 'Ativo';
    const isSelfMaster = u.role === 'Master';
    const actions = master
      ? `<button class="sm" onclick="openEditUserModal('${u.id}')">Editar</button>
         ${isSelfMaster ? '' : `<button class="sm" onclick="toggleUserStatus('${u.id}')">${isActive ? 'Desativar' : 'Ativar'}</button>
         <button class="sm danger" onclick="deleteUser('${u.id}')">Excluir</button>`}`
      : `<span class="muted" style="font-size:11px">Restrito</span>`;
    return `<tr>
      <td><b>${u.name}</b></td>
      <td style="color:var(--muted)">${u.login}</td>
      <td>${u.role}</td>
      <td><span class="tag ${isActive ? 'ok' : 'bad'}">${u.status}</span></td>
      <td style="display:flex;gap:6px;flex-wrap:wrap">${actions}</td>
    </tr>`;
  }).join('');
}

function openUserModal() {
  if (!isMaster()) { toast('Apenas o usuário Master pode cadastrar usuários.'); return; }
  document.getElementById('userModalTitle').textContent = 'Novo usuário';
  document.getElementById('umId').value = '';
  document.getElementById('umName').value = '';
  document.getElementById('umEmail').value = '';
  document.getElementById('umPass').value = '';
  document.getElementById('umRole').value = 'Colaborador';
  document.getElementById('umStatus').value = 'Ativo';
  openModal('userModal');
}

function openEditUserModal(id) {
  if (!isMaster()) { toast('Apenas o usuário Master pode editar usuários.'); return; }
  const u = db.users.find(x => x.id === id);
  if (!u) return;
  document.getElementById('userModalTitle').textContent = 'Editar usuário';
  document.getElementById('umId').value = u.id;
  document.getElementById('umName').value = u.name;
  document.getElementById('umEmail').value = u.login;
  document.getElementById('umPass').value = u.pass;
  document.getElementById('umRole').value = u.role === 'Master' ? 'Administrativo' : u.role;
  document.getElementById('umStatus').value = u.status;
  openModal('userModal');
}

function saveNewUser() {
  if (!isMaster()) { toast('Apenas o usuário Master pode salvar usuários.'); return; }
  const id = document.getElementById('umId').value;
  const name = document.getElementById('umName').value.trim();
  const login = document.getElementById('umEmail').value.trim().toLowerCase();
  const pass = document.getElementById('umPass').value.trim();
  const role = document.getElementById('umRole').value;
  const status = document.getElementById('umStatus').value;
  if (!name || !login || !pass) { toast('Preencha Nome, Login e Senha.'); return; }

  if (id) {
    const u = db.users.find(x => x.id === id);
    if (u) {
      if (db.users.some(x => x.id !== id && x.login.toLowerCase() === login)) {
        toast('Já existe outro usuário com este login.'); return;
      }
      u.name = name; u.login = login; u.pass = pass;
      if (u.role !== 'Master') { u.role = role; u.status = status; }
      saveDB();
      closeModal('userModal');
      toast('Usuário ' + name + ' atualizado!');
    }
    return;
  }

  if (db.users.some(x => x.login.toLowerCase() === login)) {
    toast('Já existe um usuário com o login "' + login + '".'); return;
  }
  db.users.push({ id: 'u' + Date.now(), name, login, pass, role, status });
  saveDB();
  closeModal('userModal');
  toast('Usuário ' + name + ' cadastrado com sucesso!');
}

function toggleUserStatus(id) {
  if (!isMaster()) { toast('Apenas o usuário Master pode ativar/desativar usuários.'); return; }
  const u = db.users.find(x => x.id === id);
  if (!u || u.role === 'Master') return;
  u.status = u.status === 'Ativo' ? 'Inativo' : 'Ativo';
  saveDB();
  toast(`Status de ${u.name} alterado para ${u.status}.`);
}

function deleteUser(id) {
  if (!isMaster()) { toast('Apenas o usuário Master pode excluir usuários.'); return; }
  const idx = db.users.findIndex(x => x.id === id);
  if (idx < 0 || db.users[idx].role === 'Master') return;
  const name = db.users[idx].name;
  db.users.splice(idx, 1);
  saveDB();
  toast(`Usuário ${name} removido.`);
}

/* ============ Endereçamento ============ */
function renderAddressAreas() {
  const box = document.getElementById('addressAreas');
  if (!box) return;
  const keys = Object.keys(db.areas).sort(addressNaturalSort);
  if (!keys.length) {
    box.innerHTML = '<div class="notice" style="grid-column:1/-1;margin:0">Nenhuma área cadastrada ainda. Clique em <b>＋ Nova área</b> ou cadastre o endereço diretamente na conferência do colaborador.</div>';
    return;
  }
  box.innerHTML = keys.map(area => {
    const count = db.areas[area].length;
    return `<div class="area-card" style="position:relative;cursor:pointer" onclick="openAddressArea('${area}')">
      <button type="button" class="address-delete-btn" title="Excluir área ${area}" aria-label="Excluir área ${area}" onclick="event.stopPropagation();deleteStockArea('${area}')">×</button>
      <span class="area-letter">${area}</span>
      <b>Área ${area}</b>
      <small class="muted">${count} endereço(s) cadastrado(s)</small>
      <span class="tag ok">Acessar →</span>
    </div>`;
  }).join('');
}

function openAddressArea(area) {
  selectedArea = area;
  document.getElementById('selectedAreaTitle').textContent = 'Área ' + area;
  document.getElementById('addressAreaView').style.display = 'none';
  document.getElementById('addressSubView').style.display = 'block';
  renderAddressGrid();
}

function showAddressAreas() {
  document.getElementById('addressSubView').style.display = 'none';
  document.getElementById('addressAreaView').style.display = 'block';
}

function renderAddressGrid() {
  const grid = document.getElementById('addressGrid');
  if (!grid) return;
  const addresses = (db.areas[selectedArea] || []).slice().sort(addressNaturalSort);
  grid.innerHTML = addresses.length ? addresses.map(addr => {
    const items = getAddressProducts(addr);
    return `<div class="sub-address-card" style="cursor:pointer" onclick="openAddressDetail('${addr}')">
      <button type="button" class="address-delete-btn" title="Excluir endereço ${addr}" aria-label="Excluir endereço ${addr}" onclick="event.stopPropagation();deleteStockAddress('${addr}')">×</button>
      <b>${addr}</b>
      <small class="muted">${items.length} produto(s)</small>
      <span class="tag ${items.length ? 'ok' : 'warn'}">${items.length ? 'Ver produtos →' : 'Vazio'}</span>
    </div>`;
  }).join('') : '<div class="notice" style="grid-column:1/-1">Esta área ainda não possui endereços. Clique em <b>＋ Novo endereço</b> para criar o primeiro.</div>';
  document.querySelectorAll('.address-unassigned-note').forEach(el=>el.remove());
  const unassignedProducts = db.products.filter(p=>(Number(p.unassignedPhysicalQty)||0)>0).length;
  if(unassignedProducts>0) grid.insertAdjacentHTML('afterend', `<div class="address-unassigned-note"><b>${unassignedProducts}</b> produto(s) possuem saldo físico preservado sem endereço após exclusões. Essas quantidades continuam no total físico, mas não estão vinculadas a uma posição.</div>`);
}

function deleteStockArea(area) {
  if (!isMaster()) { toast('Somente o Master pode excluir áreas.'); return; }
  const addresses=Array.isArray(db.areas[area])?db.areas[area].slice():[];
  if(!Object.prototype.hasOwnProperty.call(db.areas,area)){toast('Área não encontrada.');return;}
  const totalLinks=db.products.reduce((n,p)=>n+(p.loc||[]).filter(l=>addresses.includes(String(l.address))&&Number(l.qty)>0).length,0);
  if(!confirm(`Excluir a área ${area} e seus ${addresses.length} endereço(s)? ${totalLinks} vínculo(s) de produto serão removidos. As quantidades físicas serão preservadas sem endereço.`))return;
  db.products.forEach(product=>{
    const removed=(product.loc||[]).filter(l=>addresses.includes(String(l.address))).reduce((sum,l)=>sum+Math.max(0,Number(l.qty)||0),0);
    if(removed>0)product.unassignedPhysicalQty=Math.max(0,Number(product.unassignedPhysicalQty)||0)+removed;
    product.loc=(product.loc||[]).filter(l=>!addresses.includes(String(l.address)));
  });
  delete db.areas[area];
  if(selectedArea===area){selectedArea=null;showAddressAreas();}
  saveDB();renderAddressAreas();renderProductsTable();
  toast(`Área ${area} excluída. Os saldos físicos foram preservados sem endereço.`);
}

function deleteStockAddress(addr) {
  if (!isMaster()) { toast('Somente o Master pode excluir endereços.'); return; }
  const area = getAddressAreaCode(addr) || selectedArea;
  if (!area || !Array.isArray(db.areas[area]) || !db.areas[area].includes(addr)) { toast('Endereço não encontrado.'); return; }
  const affected = db.products.reduce((n,p)=>n+(p.loc||[]).filter(l=>String(l.address)===String(addr)&&Number(l.qty)>0).length,0);
  if (!confirm(`Excluir o endereço ${addr}? ${affected} vínculo(s) de produto serão removidos. As quantidades físicas serão preservadas como saldo físico sem endereço.`)) return;
  db.products.forEach(product=>{
    const removed=(product.loc||[]).filter(l=>String(l.address)===String(addr)).reduce((sum,l)=>sum+Math.max(0,Number(l.qty)||0),0);
    if(removed>0) product.unassignedPhysicalQty=Math.max(0,Number(product.unassignedPhysicalQty)||0)+removed;
    product.loc=(product.loc||[]).filter(l=>String(l.address)!==String(addr));
  });
  db.areas[area]=db.areas[area].filter(x=>String(x)!==String(addr));
  saveDB(); renderAddressGrid(); renderProductsTable();
  toast(`Endereço ${addr} excluído. As quantidades físicas foram preservadas sem endereço.`);
}

function saveNewArea() {
  const letter = normalizeAreaCode(document.getElementById('amLetter').value);
  if (!/^[A-Z]{1,2}$/.test(letter)) { toast('Informe uma área com uma ou duas letras (A a Z, AA, AB...).'); return; }
  if (db.areas[letter]) { toast('A área ' + letter + ' já existe.'); return; }
  db.areas[letter] = [];
  saveDB();
  closeModal('areaModal');
  toast('Área ' + letter + ' criada com sucesso!');
}

function addSubAddress() {
  const list = db.areas[selectedArea] || (db.areas[selectedArea] = []);
  const prefix = selectedArea;
  const next = list.reduce((max, a) => Math.max(max, Number(String(a).slice(prefix.length)) || 0), 0) + 1;
  const addr = selectedArea + next;
  list.push(addr);
  saveDB();
  renderAddressGrid();
  toast('Endereço ' + addr + ' adicionado.');
}

function openAddressDetail(addr) {
  selectedAddress = addr;
  selectedArea = getAddressAreaCode(addr) || addr.charAt(0);
  document.getElementById('selectedAddressTitle').textContent = 'Endereço ' + addr;
  const items = getAddressProducts(addr);
  document.getElementById('selectedAddressCount').textContent = items.length + ' produto(s)';
  document.getElementById('selectedAddressRows').innerHTML = items.length
    ? items.map(i => `<tr><td><b>${i.product.id}</b></td><td>${i.product.name}</td><td>${Number(i.qty).toLocaleString('pt-BR')} ${i.product.unit}</td><td>${i.date}</td><td>${i.by}</td></tr>`).join('')
    : '<tr><td colspan="5" style="text-align:center;color:var(--muted)">Nenhum produto armazenado neste endereço.</td></tr>';
  go('addressDetail');
}

/* ============ Movimentações ============ */
function renderMovementsTable() {
  const tbody = document.getElementById('movementsTableBody');
  let ins = 0, outs = 0, trs = 0;
  db.movements.forEach(m => {
    if (m.type === 'Entrada') ins++;
    else if (m.type === 'Saída') outs++;
    else trs++;
  });
  document.getElementById('movInCount').textContent = ins;
  document.getElementById('movOutCount').textContent = outs;
  document.getElementById('movTransferCount').textContent = trs;
  document.getElementById('movTotalCount').textContent = db.movements.length;

  tbody.innerHTML = db.movements.map(m => {
    const cls = m.type === 'Entrada' ? 'ok' : (m.type === 'Saída' ? 'warn' : '');
    return `<tr>
      <td>${m.date}</td>
      <td><span class="tag ${cls}">${m.type}</span></td>
      <td>${m.productName} <small class="muted">(${m.productId})</small></td>
      <td><b>${Number(m.qty).toLocaleString('pt-BR')} ${m.unit}</b></td>
      <td>${m.route}</td>
      <td>${m.user}</td>
    </tr>`;
  }).join('');
}

function openTransferModal() {
  openMovementModal(false);
  document.getElementById('mmType').value = 'Transferência';
  updateMovementFields();
}

function openMovementModal(fromEmployee = false) {
  if (isColab() && !fromEmployee) { toast('Colaborador pode registrar somente saída ou transferência.'); return; }
  const addrs = getAllAddresses();
  document.getElementById('mmProduct').value = '';
  document.getElementById('mmProductSearch').value = '';
  document.getElementById('mmProductSuggestions').style.display = 'none';
  document.getElementById('mmProductSearch').value = '';
  setupHierarchicalAddressPicker('mmOriginArea','mmOrigin');
  setupHierarchicalAddressPicker('mmDestArea','mmDest');
  document.getElementById('mmUser').innerHTML = isColab()
    ? `<option value="${escapeHtml(currentUser.name)}">${escapeHtml(currentUser.name)}</option>`
    : db.users.filter(u => u.status === 'Ativo').map(u => `<option value="${u.name}">${u.name}</option>`).join('');
  document.getElementById('mmUser').disabled = isColab();
  document.getElementById('mmQty').value = '1';
  document.getElementById('mmType').value = 'Saída';
  updateMovementFields();
  openModal('movementModal');
}

function updateMovementFields() {
  const typeSelect = document.getElementById('mmType');
  if (typeSelect && isColab()) {
    [...typeSelect.options].forEach(o => { o.hidden = o.value === 'Entrada'; });
    if (typeSelect.value === 'Entrada') typeSelect.value = 'Saída';
  } else if (typeSelect) {
    [...typeSelect.options].forEach(o => { o.hidden = false; });
  }
  const t = document.getElementById('mmType').value;
  if (isColab() && t === 'Entrada') document.getElementById('mmType').value = 'Saída';
  document.getElementById('mmOriginWrap').style.display = (t === 'Entrada') ? 'none' : 'block';
  document.getElementById('mmDestWrap').style.display = (t === 'Saída') ? 'none' : 'block';
}

function openEmployeeMovementModal() {
  if (!isEmployeeWorkspace()) { toast('Abra a visão do colaborador para registrar esta transferência.'); return; }
  openMovementModal(true);
  document.getElementById('mmType').value = 'Transferência';
  updateMovementFields();
}
function showEmployeeMovementTab(tab) {
  const tabs = ['requests','transfer','history'];
  tabs.forEach(key => {
    const pane = document.getElementById('empMovTab' + key.charAt(0).toUpperCase() + key.slice(1));
    const button = document.querySelector(`[data-emp-mov-tab="${key}"]`);
    if (pane) pane.style.display = key === tab ? 'block' : 'none';
    if (button) button.classList.toggle('active', key === tab);
  });
  if (tab === 'history') renderEmployeeMovements();
  if (tab === 'requests') renderRequests();
}
function renderEmployeeMovements() {
  const body = document.getElementById('empMovementsRows');
  if (!body) return;
  const rows = (db.movements || []).filter(m => (isMaster() || m.user === currentUser.name) && m.type === 'Transferência');
  const count = document.getElementById('empHistoryCount');
  if (count) count.textContent = `${rows.length} registro${rows.length === 1 ? '' : 's'}`;
  body.innerHTML = rows.length ? rows.map(m => {
    const route = String(m.route || '').split('→').map(x => x.trim());
    return `<tr><td>${escapeHtml(m.date || '')}</td>
      <td>${escapeHtml(m.productName || '')} <small class="muted">(${escapeHtml(m.productId || '')})</small></td>
      <td><b>${Number(m.qty || 0).toLocaleString('pt-BR')} ${escapeHtml(m.unit || '')}</b></td>
      <td><span class="tag">${escapeHtml(route[0] || '—')}</span></td>
      <td><span class="tag ok">${escapeHtml(route[1] || '—')}</span></td>
      <td>${escapeHtml(m.user || '')}</td></tr>`;
  }).join('') : '<tr><td colspan="6" class="muted" style="text-align:center;padding:24px">Nenhuma transferência registrada por você.</td></tr>';
}

function saveMovement() {
  if (document.getElementById('mmType').value === 'Saída' && !isColab()) { toast('Para registrar uma saída, crie uma requisição e atribua a separação.'); return; }
  if (document.getElementById('mmType').value === 'Entrada') {
    toast('Entradas de produtos são realizadas exclusivamente pela importação da planilha IXC em Movimentações.'); return;
  }
  const type = document.getElementById('mmType').value;
  const qty = Number(document.getElementById('mmQty').value) || 0;
  const prodId = document.getElementById('mmProduct').value;
  const origin = document.getElementById('mmOrigin').value;
  const dest = document.getElementById('mmDest').value;
  const user = document.getElementById('mmUser').value || 'Sistema';

  const product = db.products.find(p => String(p.id) === String(prodId));
  if (!product || qty <= 0 || !Number.isInteger(qty)) { toast('Selecione um produto e informe quantidade inteira válida.'); return; }
  if (isEmployeeWorkspace()) {
    if (type !== 'Transferência') { toast('O colaborador pode registrar somente transferências entre endereços.'); return; }
    if (product.physicalCounted !== true) { toast('Só é possível transferir produtos já conferidos fisicamente.'); return; }
    const originQty = (product.loc || []).filter(l => String(l.address) === String(origin)).reduce((sum,l) => sum + Math.max(0, Number(l.qty)||0), 0);
    if (originQty < qty) { toast(`Saldo insuficiente no endereço ${origin}. Disponível: ${originQty}.`); return; }
  }

  let route = '';
  if (type === 'Entrada') {
    setProductAddressQty(product, dest, qty, 'add', user);
    route = 'Recebimento → ' + dest;
  } else if (type === 'Saída') {
    setProductAddressQty(product, origin, qty, 'sub', user);
    route = origin + ' → Saída';
  } else {
    if (origin === dest) { toast('Origem e destino devem ser diferentes.'); return; }
    setProductAddressQty(product, origin, qty, 'sub', user);
    setProductAddressQty(product, dest, qty, 'add', user);
    route = origin + ' → ' + dest;
  }

  db.movements.unshift({
    id: 'm' + Date.now(), date: nowBR(), type,
    productId: product.id, productName: product.name, unit: product.unit,
    qty, route, user
  });
  saveDB();
  closeModal('movementModal');
  toast(`Movimentação (${type}) registrada e saldos atualizados!`);
}

/* ============ Requisições de saída ============ */
function requestApi(path, method='GET', body){
  const result=fixtellServerRequest(method,path,body);
  if(result.payload){ db=JSON.parse(result.payload); renderAll(); }
  return result;
}
function openRequestModal(){
  if(!isMaster()&&!isAdmin()){toast('Somente Master ou Administrativo pode criar requisições.');return;}
  document.getElementById('rqRequester').value='';
  document.getElementById('rqProduct').value=''; document.getElementById('rqProductSearch').value='';
  document.getElementById('rqQty').value='1'; document.getElementById('rqProductSuggestions').style.display='none';
  document.getElementById('rqAssigned').innerHTML=db.users.filter(u=>u.status==='Ativo'&&u.role==='Colaborador').map(u=>`<option value="${escapeHtml(u.id)}">${escapeHtml(u.name)}</option>`).join('');
  openModal('requestModal');
}
function createStockRequest(){
  const productId=document.getElementById('rqProduct').value;
  const qty=Number(document.getElementById('rqQty').value);
  try{
    requestApi('/api/requests','POST',{requester:document.getElementById('rqRequester').value.trim(),productId,qty,assignedUserId:document.getElementById('rqAssigned').value});
    closeModal('requestModal'); renderAll(); toast('Requisição criada e encaminhada ao colaborador.');
  }catch(e){toast(e.message);}
}
function runRequestAction(id,action){
  try{requestApi('/api/requests/'+encodeURIComponent(id)+'/action','POST',{action}); renderAll(); toast(action==='start'?'Separação iniciada.':action==='complete'?'Requisição concluída. Os saldos IXC e físico foram atualizados automaticamente.':'Requisição cancelada.');}
  catch(e){toast(e.message);}
}
function getIxcAdjustedBalance(product){return Math.max(0,Number(product.ixcBalance||0));}

function updateEmployeeNotificationBadges(requestRows = employeeRequestCache) {
  const activeTasks = (db.tasks || []).filter(t =>
    (isMaster() || String(t.user || '') === String(currentUser?.name || '')) &&
    t.status !== 'Concluída'
  ).length;
  const rows = Array.isArray(requestRows) ? requestRows : [];
  const myRequests = isMaster() ? rows : rows.filter(r =>
    String(r.assignedUserId || '') === String(currentUser?.id || '') ||
    String(r.assignedUser || '') === String(currentUser?.name || '')
  );
  const activeRequests = myRequests.filter(r =>
    r.status === 'Pendente' || r.status === 'Em separação'
  ).length;

  const setBadge = (id, count) => {
    const el = document.getElementById(id);
    if (!el) return;
    el.textContent = count.toLocaleString('pt-BR');
    el.classList.toggle('is-visible', count > 0);
    el.setAttribute('aria-hidden', count > 0 ? 'false' : 'true');
  };
  ['empTaskNavBadge','empTaskDashBadge','empTaskShortcutBadge'].forEach(id => setBadge(id, activeTasks));
  ['empRequestBadge','empRequestDashBadge','empRequestShortcutBadge'].forEach(id => setBadge(id, activeRequests));
}

function renderRequests(){
  let rows=[]; try{rows=requestApi('/api/requests').requests||[];}catch(e){console.warn(e);} employeeRequestCache=rows;
  updateEmployeeNotificationBadges(rows);
  const adminBody=document.getElementById('adminRequestsRows');
  if(adminBody){adminBody.innerHTML=rows.length?rows.map(r=>`<tr><td>${escapeHtml(r.requester||'')}</td><td>${escapeHtml(r.productName||'')} <small class="muted">(${escapeHtml(r.productId||'')})</small></td><td>${Number(r.qty||0)} ${escapeHtml(r.unit||'')}</td><td>${escapeHtml(r.assignedUser||'')}</td><td>${escapeHtml(r.status||'')}<small class="muted">${escapeHtml(r.fulfillmentSource||'')}</small></td><td>${escapeHtml(r.createdAt||'')}</td><td>${r.status!=='Concluída'&&r.status!=='Cancelada'?`<button class="sm danger" onclick="runRequestAction('${r.id}','cancel')">Cancelar</button>`:''}</td></tr>`).join(''):'<tr><td colspan="7" class="muted" style="text-align:center;padding:18px">Nenhuma requisição cadastrada.</td></tr>';}
  const empBody=document.getElementById('empRequestsRows');
  if(empBody){empBody.innerHTML=rows.length?rows.map(r=>`<tr><td>${escapeHtml(r.requester||'')}</td><td>${escapeHtml(r.productName||'')} <small class="muted">(${escapeHtml(r.productId||'')})</small></td><td>${Number(r.qty||0)} ${escapeHtml(r.unit||'')}</td><td>${escapeHtml(r.status||'')}<small class="muted">${escapeHtml(r.fulfillmentSource||'')}</small></td><td>${r.status==='Pendente'?`<button class="sm primary" onclick="runRequestAction('${r.id}','start')">Iniciar separação</button>`:r.status==='Em separação'?`<button class="sm primary" onclick="runRequestAction('${r.id}','complete')">Concluir</button>`:'—'}</td></tr>`).join(''):'<tr><td colspan="5" class="muted" style="text-align:center;padding:18px">Nenhuma requisição atribuída a você.</td></tr>';}  const cards=document.getElementById('empRequestsCards');
  const tabCount=document.getElementById('empReqTabCount');
  const mine=rows;
  if(tabCount)tabCount.textContent=mine.filter(r=>r.status==='Pendente'||r.status==='Em separação').length;
  if(cards){cards.innerHTML=mine.length?mine.map(r=>{
    const action=r.status==='Pendente'?`<button class="sm primary" onclick="runRequestAction('${r.id}','start')">Iniciar separação</button>`:r.status==='Em separação'?`<button class="sm primary" onclick="runRequestAction('${r.id}','complete')">Concluir separação</button>`:'';
    const statusClass=r.status==='Concluída'?'ok':r.status==='Cancelada'?'bad':'warn';
    return `<article class="employee-request-card"><div><small class="eyebrow">REQUISIÇÃO · ${escapeHtml(r.createdAt||'')}</small><h3>${escapeHtml(r.productName||'Produto')}</h3><p>ID ${escapeHtml(r.productId||'—')} · Solicitante: ${escapeHtml(r.requester||'—')}</p><div class="employee-request-meta"><span class="tag ${statusClass}">${escapeHtml(r.status||'')}</span><span class="tag">${Number(r.qty||0).toLocaleString('pt-BR')} ${escapeHtml(r.unit||'UN')}</span>${r.fulfillmentSource?`<span class="tag">${escapeHtml(r.fulfillmentSource)}</span>`:''}</div></div><div class="employee-request-actions">${action||'<span class="muted">Sem ação pendente</span>'}</div></article>`;
  }).join(''):'<div class="empty-readings">Nenhuma requisição atribuída a você.</div>';}
}

/* ============ Programação de Contagens ============ */
function renderAssignDropdowns() {
  const opUsers = db.users.filter(u => u.status === 'Ativo' && u.role === 'Colaborador');
  const userSel = document.getElementById('assignUser');
  if (userSel) {
    userSel.innerHTML = opUsers.length
      ? opUsers.map(u => `<option value="${u.name}">${u.name}</option>`).join('')
      : '<option value="">Nenhum colaborador ativo (cadastre em Usuários)</option>';
  }
  const areaSel = document.getElementById('assignArea');
  if (areaSel) {
    const prev = areaSel.value;
    const keys = Object.keys(db.areas).sort(addressNaturalSort);
    areaSel.innerHTML = keys.length
      ? keys.map(a => `<option value="${a}">Área ${a}</option>`).join('')
      : '<option value="">Nenhuma área cadastrada</option>';
    if (keys.includes(prev)) areaSel.value = prev;
  }
  renderAssignAddressOptions();
}

function renderAssignAddressOptions() {
  const area = document.getElementById('assignArea')?.value;
  const box = document.getElementById('assignAddressOptions');
  if (!box) return;
  if (!area || !db.areas[area] || !db.areas[area].length) {
    box.innerHTML = '<div class="muted" style="grid-column:1/-1;font-size:12px">Nenhum endereço disponível nesta área.</div>';
    updateAssignSelectedCount();
    return;
  }
  const addrs = db.areas[area] || [];
  box.innerHTML = addrs.map(a => `<label class="assign-address-option">
    <input type="checkbox" value="${a}" onchange="updateAssignSelectedCount()">
    <span class="assign-address-check">✓</span><span>${a}</span>
  </label>`).join('');
  updateAssignSelectedCount();
}

function updateAssignSelectedCount() {
  const n = document.querySelectorAll('#assignAddressOptions input:checked').length;
  const lbl = document.getElementById('assignSelectedCount');
  if (lbl) lbl.textContent = n + ' selecionado' + (n === 1 ? '' : 's');
}

function assignTask() {
  const user = document.getElementById('assignUser').value;
  const dateRaw = document.getElementById('assignDate').value;
  const addresses = [...document.querySelectorAll('#assignAddressOptions input:checked')].map(el => el.value);
  if (!user) { toast('Cadastre e ative um usuário com perfil Colaborador primeiro.'); return; }
  if (!addresses.length) { toast('Selecione pelo menos um endereço.'); return; }
  const date = dateRaw ? dateRaw.split('-').reverse().join('/') : todayBR();
  db.tasks.unshift({ id: 't' + Date.now(), user, addresses, date, status: 'Aguardando início' });
  saveDB();
  toast(`Contagem atribuída para ${user}: ${addresses.join(', ')}.`);
}

function renderTasksTable() {
  const tbody = document.getElementById('assignRows');
  tbody.innerHTML = db.tasks.map(t => {
    const cls = t.status === 'Concluída' ? 'ok' : (t.status === 'Aguardando início' ? 'warn' : '');
    return `<tr>
      <td><b>${t.user}</b></td>
      <td>${t.addresses.join(', ')}</td>
      <td>${t.date}</td>
      <td><span class="tag ${cls}">${t.status}</span></td>
      <td><button class="sm danger" onclick="deleteTask('${t.id}')">Remover</button></td>
    </tr>`;
  }).join('');
}

function deleteTask(id) {
  db.tasks = db.tasks.filter(t => t.id !== id);
  saveDB();
  toast('Tarefa removida.');
}

/* ============ Contagem Rápida (Gestor) ============ */
let quickCountFilters = [];
function renderQuickCountDropdowns() {
  const aSel = document.getElementById('quickCountAddr');
  if (aSel) { const prev=aSel.value; setupHierarchicalAddressPicker('quickCountArea','quickCountAddr',prev); }
  const hiddenProduct = document.getElementById('quickCountProduct');
  if (hiddenProduct && !db.products.some(p => String(p.id) === String(hiddenProduct.value))) hiddenProduct.value = '';
}
function escapeHtml(value) { return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }
function quickCountProductFieldValue(p, field) {
  const phys=getPhysicalTotal(p), diff=phys-(Number(p.ixcBalance)||0), status=getProductStatus(p).label;
  const addresses=(p.loc||[]).filter(l=>Number(l.qty)>0).map(l=>l.address).join(' ');
  return ({id:p.id, name:p.name, unit:p.unit, ixc:Number(p.ixcBalance)||0, physical:phys, diff, address:addresses, status})[field];
}
function quickCountApplyFilters(products) {
  return products.filter(p=>quickCountFilters.every(f=>{
    const actual=quickCountProductFieldValue(p,f.field), expected=String(f.value||'').trim();
    if(!expected) return true;
    const numeric=['ixc','physical','diff'].includes(f.field);
    if(numeric){const a=Number(actual)||0,b=Number(expected.replace(',','.')); if(f.op==='eq')return a===b;if(f.op==='gt')return a>b;if(f.op==='gte')return a>=b;if(f.op==='lt')return a<b;if(f.op==='lte')return a<=b;}
    const a=normalizeProductName(actual),b=normalizeProductName(expected);
    if(f.op==='eq')return a===b;if(f.op==='starts')return a.startsWith(b);if(f.op==='not')return !a.includes(b);return a.includes(b);
  }));
}
function toggleQuickCountFilters(){const p=document.getElementById('quickCountFilters');p.style.display=p.style.display==='none'?'block':'none';}
function addQuickCountFilter(){
  const host=document.getElementById('quickCountFilterRules');
  const row=document.createElement('div');row.className='fx-filter-rule';
  row.innerHTML=`<select aria-label="Campo"><option value="id">ID IXC</option><option value="name">Produto</option><option value="unit">Unidade</option><option value="ixc">Saldo IXC</option><option value="physical">Saldo físico</option><option value="diff">Diferença</option><option value="address">Endereço</option><option value="status">Status</option></select><select aria-label="Condição"><option value="contains">contém</option><option value="eq">é igual a</option><option value="starts">começa com</option><option value="not">não contém</option><option value="gt">maior que</option><option value="gte">maior ou igual</option><option value="lt">menor que</option><option value="lte">menor ou igual</option></select><input type="search" placeholder="Valor do filtro" aria-label="Valor"><button type="button" class="sm danger">Remover</button>`;
  row.querySelector('button').onclick=()=>{row.remove();updateQuickCountProductPicker()};
  row.querySelectorAll('select,input').forEach(el=>el.addEventListener('input',updateQuickCountProductPicker));host.appendChild(row);updateQuickCountProductPicker();
}
function readQuickCountFilters(){quickCountFilters=[...document.querySelectorAll('#quickCountFilterRules .fx-filter-rule')].map(r=>({field:r.children[0].value,op:r.children[1].value,value:r.children[2].value})).filter(f=>f.value.trim());}
function clearQuickCountFilters(){document.getElementById('quickCountFilterRules').innerHTML='';quickCountFilters=[];updateQuickCountProductPicker();}
function clearQuickCountProductSearch(){document.getElementById('quickCountProductSearch').value='';document.getElementById('quickCountProduct').value='';document.getElementById('quickCountProductSuggestions').style.display='none';document.getElementById('quickCountSelectedProduct').style.display='none';document.getElementById('quickCountProductStatus').textContent='Digite o ID ou use o leitor de código de barras. O ID é o próprio código de barras.';document.getElementById('quickCountProductSearch').focus();}
function showQuickCountSelected(p){
  const box=document.getElementById('quickCountSelectedProduct');box.style.display='block';
  box.innerHTML=`<div class="emp-producttop"><div><small class="muted">PRODUTO SELECIONADO</small><h3>${escapeHtml(p.name)}</h3><small class="muted">ID ${escapeHtml(p.id)} · ${escapeHtml(p.unit||'')}</small></div><button type="button" class="sm" onclick="clearQuickCountProductSearch()">Trocar</button></div>`;
  document.getElementById('quickCountProductStatus').textContent='Produto localizado. Informe a quantidade e registre no endereço.';
}
function selectQuickCountProduct(id){const p=db.products.find(x=>String(x.id)===String(id));if(!p)return;document.getElementById('quickCountProduct').value=String(p.id);document.getElementById('quickCountProductSearch').value=String(p.id)+' — '+p.name;document.getElementById('quickCountProductSuggestions').style.display='none';showQuickCountSelected(p);}
function updateQuickCountProductPicker(){
  const input=document.getElementById('quickCountProductSearch'),box=document.getElementById('quickCountProductSuggestions');if(!input||!box)return;
  const raw=input.value.trim();readQuickCountFilters();
  document.getElementById('quickCountProduct').value='';document.getElementById('quickCountSelectedProduct').style.display='none';
  if(!raw){box.style.display='none';document.getElementById('quickCountProductStatus').textContent='Digite o ID ou use o leitor de código de barras. O ID é o próprio código de barras.';return;}
  let matches=searchProducts(raw);
  // A leitura numérica/código de barras é sempre exclusiva: não aplicar filtros para trocar o ID encontrado.
  if(/^\d+$/.test(raw)){
    // Não selecionar enquanto o leitor ainda está enviando dígitos; aguardar Enter evita selecionar, por exemplo, ID 2 ao ler 26.
    box.style.display='none';
    document.getElementById('quickCountProductStatus').textContent='Código numérico recebido. Pressione Enter ou aguarde o leitor finalizar para validar o ID exato.';
    return;
  }
  matches=quickCountApplyFilters(matches);
  if(!matches.length){box.innerHTML='<div class="empty-readings">Nenhum produto encontrado com essa descrição e filtros.</div>';box.style.display='block';return;}
  box.innerHTML=matches.slice(0,80).map(p=>`<button type="button" class="manual-suggestion" onclick="selectQuickCountProduct('${String(p.id)}')"><span><b>${escapeHtml(p.name)}</b><br><small class="muted">ID ${escapeHtml(p.id)} · ${escapeHtml(p.unit)} · Físico ${getPhysicalTotal(p)}</small></span><strong>Selecionar</strong></button>`).join('');box.style.display='block';
  document.getElementById('quickCountProductStatus').textContent=`${matches.length} produto(s) encontrado(s). Selecione o correto.`;
}
function quickCountSearchKeydown(event){
  if(event.key!=='Enter')return;event.preventDefault();
  const raw=event.currentTarget.value.trim();
  if(/^\d+$/.test(raw)){const p=findProductByInput(raw);if(p){selectQuickCountProduct(p.id);document.getElementById('quickCountQty').focus();}else toast('ID/código de barras não encontrado.');return;}
  const matches=quickCountApplyFilters(searchProducts(raw));
  if(matches.length===1){selectQuickCountProduct(matches[0].id);document.getElementById('quickCountQty').focus();}
  else if(matches.length>1){document.getElementById('quickCountProductSuggestions').style.display='block';}
}
function registerQuickCount(exact = false) {
  const addr = document.getElementById('quickCountAddr').value;
  const prodId = document.getElementById('quickCountProduct').value;
  const qty = Number(document.getElementById('quickCountQty').value);
  const p = db.products.find(x => String(x.id) === String(prodId));
  if (!addr) { toast('Selecione um endereço.'); return; }
  if (!p) { toast('Pesquise e selecione um produto antes de registrar.'); document.getElementById('quickCountProductSearch').focus(); return; }
  if (!Number.isFinite(qty) || qty < 0 || (!exact && qty < 1)) { toast('Informe uma quantidade válida.'); return; }
  setProductAddressQty(p, addr, qty, exact ? 'set' : 'add', 'Gestor');
  saveDB();
  const log = document.getElementById('quickCountLog');
  if (log.querySelector('.empty-readings')) log.innerHTML = '';
  const div = document.createElement('div');div.className = 'reading-item';
  div.innerHTML = `<span class="reading-number">✓</span><div><b>${escapeHtml(p.name)}</b><small>${escapeHtml(addr)} · ${exact ? 'Saldo definido' : 'Somado'}</small></div><span class="reading-qty">${exact ? '=' : '+'}${qty} ${escapeHtml(p.unit)}</span>`;
  log.prepend(div);toast(`Endereço ${addr} atualizado para ${p.name}.`);
  clearQuickCountProductSearch();document.getElementById('quickCountQty').value='1';
}
function setQuickCountExact() { registerQuickCount(true); }



/* ============ Modo Colaborador ============ */
function ensureEmployeeDashboardBackButtons() {
  const views = ['empViewHome','empViewLookup','empViewMovements','empViewWork','empViewDone'];
  views.forEach(id => {
    const panel = document.getElementById(id);
    if (!panel || panel.querySelector(':scope > .employee-dashboard-back')) return;
    const back = document.createElement('button');
    back.type = 'button';
    back.className = 'employee-dashboard-back';
    back.innerHTML = '<span aria-hidden="true">←</span> Voltar ao Dashboard';
    back.setAttribute('aria-label', 'Voltar à dashboard principal do colaborador');
    back.addEventListener('click', () => showEmployeeView('dashboard'));
    panel.insertBefore(back, panel.firstChild);
  });
}

function showEmployeeView(view) {
  if (view === 'history') view = 'lookup';
  ensureEmployeeDashboardBackButtons();
  if (view === 'dashboard') { document.getElementById('empViewDashboard').style.display = 'block'; renderEmployeeDashboard(); }
  ['empViewDashboard','empViewHome','empViewLookup','empViewMovements','empViewWork','empViewDone'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  if (view === 'dashboard') { document.getElementById('empViewDashboard').style.display = 'block'; renderEmployeeDashboard(); }
  document.querySelectorAll('[data-emp-nav]').forEach(b => b.classList.toggle('active', b.dataset.empNav === view));
  if (view === 'home') { document.getElementById('empViewHome').style.display = 'block'; renderEmployeeHome(); }
  if (view === 'lookup') { document.getElementById('empViewLookup').style.display = 'block'; showEmployeeLookupSection('menu'); }
  if (view === 'movements') { document.getElementById('empViewMovements').style.display = 'block'; showEmployeeMovementTab('requests'); renderEmployeeMovements(); }
  if (view === 'work') { document.getElementById('empViewWork').style.display = 'block'; }
  if (view === 'done') { document.getElementById('empViewDone').style.display = 'block'; }
}

function openEmployeeDashboardTarget(target) {
  if(target==='requests') { showEmployeeView('movements'); showEmployeeMovementTab('requests'); return; }
  if(target==='transfers') { showEmployeeView('movements'); showEmployeeMovementTab('history'); return; }
  if(target==='tasks') { showEmployeeView('home'); return; }
  if(target==='addresses') { showEmployeeView('lookup'); showEmployeeLookupSection('history'); return; }
  if(target==='activity') { showEmployeeView('movements'); showEmployeeMovementTab('history'); return; }
}

function renderEmployeeDashboard() {
  if(!currentUser) return;
  const name=currentUser.name||'Colaborador';
  const set=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value;};
  set('empDashName',escapeHtml(name));
  set('empDashToday',new Date().toLocaleDateString('pt-BR',{weekday:'long',day:'2-digit',month:'long',year:'numeric'}));
  const mineRequests=isMaster()?employeeRequestCache:employeeRequestCache.filter(r=>String(r.assignedUser||'')===String(name));
  const completed=mineRequests.filter(r=>r.status==='Concluída');
  const transfers=(db.movements||[]).filter(m=>m.type==='Transferência'&&(isMaster()||String(m.user||'')===String(name))); 
  const tasks=(db.tasks||[]).filter(t=>isMaster()||String(t.user||'')===String(name));
  const activeTasks=tasks.filter(t=>t.status!=='Concluída');
  updateEmployeeNotificationBadges(employeeRequestCache);
  const completedAddresses=tasks.filter(t=>t.status==='Concluída').reduce((n,t)=>n+(Array.isArray(t.addresses)?t.addresses.length:0),0);
  set('empDashRequests',completed.length.toLocaleString('pt-BR'));
  set('empDashTransfers',transfers.length.toLocaleString('pt-BR'));
  set('empDashTasks',activeTasks.length.toLocaleString('pt-BR'));
  set('empDashAddresses',completedAddresses.toLocaleString('pt-BR'));
  const activities=[];
  completed.forEach(r=>activities.push({target:'requests',date:r.completedAt||r.updatedAt||r.createdAt||'',icon:'✓',title:'Requisição concluída',detail:`${r.productName||'Produto'} · ${Number(r.qty||0).toLocaleString('pt-BR')} ${r.unit||'UN'}`}));
  transfers.forEach(m=>activities.push({target:'transfers',date:m.date||'',icon:'⇄',title:'Transferência realizada',detail:`${m.productName||'Produto'} · ${m.route||'Endereços não informados'} · ${Number(m.qty||0).toLocaleString('pt-BR')} ${m.unit||'UN'}`}));
  tasks.filter(t=>t.status==='Concluída').forEach(t=>activities.push({target:'addresses',date:t.completedAt||t.date||'',icon:'▦',title:'Contagem concluída',detail:`${(t.addresses||[]).length} endereço(s) finalizado(s)`}));
  activities.sort((a,b)=>String(b.date).localeCompare(String(a.date),'pt-BR'));
  const box=document.getElementById('empDashActivity');
  if(box) box.innerHTML=activities.length?activities.slice(0,8).map(a=>`<button type="button" class="employee-activity-item" style="width:100%;text-align:left;cursor:pointer" onclick="openEmployeeDashboardTarget('${a.target||'activity'}')"><span class="employee-activity-icon">${a.icon}</span><span><b>${escapeHtml(a.title)}</b><small>${escapeHtml(a.detail)}</small></span><time>${escapeHtml(a.date||'Registrado')}</time></button>`).join(''):'<div class="employee-activity-empty">Ainda não há atividades concluídas para exibir. Suas requisições e transferências aparecerão aqui conforme você utilizar o sistema.</div>';
}

function renderEmployeeHome() {
  const op = currentUser ? currentUser.name : 'Colaborador';
  const allMyTasks = isMaster() ? db.tasks : db.tasks.filter(t => t.user === op);
  const myTasks = allMyTasks.filter(t => t.status !== 'Concluída');
  updateEmployeeNotificationBadges(employeeRequestCache);
  const inProgress = myTasks.filter(t => t.status === 'Em andamento').length;
  const waiting = myTasks.length - inProgress;

  document.getElementById('empStatTotal').textContent = myTasks.length;
  document.getElementById('empStatDone').textContent = inProgress;
  document.getElementById('empStatPending').textContent = waiting;

  const box = document.getElementById('empTasksContainer');
  if (!myTasks.length) {
    box.innerHTML = '<div class="notice">Nenhuma tarefa aguardando execução no momento. Quando a administração atribuir uma nova conferência, ela aparecerá aqui. As conferências concluídas ficam na aba <b>Consultar</b>.</div>';
    return;
  }
  box.innerHTML = myTasks.map(t => {
    const inWork = t.status === 'Em andamento';
    const addresses = Array.isArray(t.addresses) ? t.addresses : [];
    return `<div class="employee-task-card">
      <div class="task-card-left">
        <div class="task-icon">▦</div>
        <div><small>TAREFA · ${escapeHtml(t.date || '')}</small><h2>Conferência de estoque</h2><p>Colaborador: ${escapeHtml(t.user || op)}</p></div>
      </div>
      <div class="task-addresses">${addresses.map(a => `<div class="address-task-chip"><b>${escapeHtml(a)}</b><small>${inWork ? 'Em andamento' : 'Aguardando início'}</small></div>`).join('')}</div>
      <div class="task-card-bottom">
        <span><i></i> ${inWork ? 'Em andamento' : 'Aguardando início'}</span>
        <button type="button" class="primary" onclick="startEmployeeTask('${String(t.id).replace(/'/g, '')}')">${inWork ? '▶ Continuar conferência' : '▶ Iniciar conferência'}</button>
      </div>
    </div>`;
  }).join('');
}

function startFreeCount() {
  empActiveTaskId = null;
  empSessionReadings = [];
  const allAddrs = getAllAddresses();
  const sel = document.getElementById('empCurrentAddressSelect');
  setupHierarchicalAddressPicker('empCurrentAreaSelect','empCurrentAddressSelect'); 
  empCurrentAddress = sel.value || '';
  document.getElementById('empCustomAddressInput').value = '';
  document.getElementById('empTaskAddrsLabel').textContent = 'Modo livre (cria endereço se não existir)';
  document.getElementById('unknownProductNotice').style.display = 'none';
  renderEmpSessionReadings();
  showEmployeeView('work');
  setTimeout(() => document.getElementById('empBarcode').focus(), 120);
}

function applyCustomAddress() {
  const inp = document.getElementById('empCustomAddressInput');
  const val = inp.value.trim().toUpperCase();
  if (!val) return;
  const created = ensureAddressExists(val);
  if (!created) { toast('Use um endereço no formato A1, B2, AA1...'); return; }
  empCurrentAddress = created;
  const sel = document.getElementById('empCurrentAddressSelect');
  if (![...sel.options].some(o => o.value === created)) {
    const opt = document.createElement('option');
    opt.value = created; opt.textContent = created;
    sel.appendChild(opt);
  }
  const areaSel = document.getElementById('empCurrentAreaSelect');
  areaSel.innerHTML = renderAreaOptions(getAddressAreaCode(created), false);
  areaSel.value = getAddressAreaCode(created);
  sel.innerHTML = renderChildAddressOptions(areaSel.value, created, false);
  sel.value = created;
  inp.value = '';
  toast(`Endereço ${created} selecionado para conferência!`);
}

function startEmployeeTask(taskId) {
  const task = db.tasks.find(t => t.id === taskId);
  if (!task) return;
  if (task.status !== 'Concluída') {
    task.status = 'Em andamento';
    saveDB();
  }
  empActiveTaskId = task.id;
  empSessionReadings = [];
  empCurrentAddress = task.addresses[0];
  const sel = document.getElementById('empCurrentAddressSelect');
  const taskArea = getAddressAreaCode(task.addresses[0]) || '';
  document.getElementById('empCurrentAreaSelect').innerHTML = `<option value="${taskArea}">Área ${taskArea}</option>`;
  sel.innerHTML = task.addresses.map(a => `<option value="${a}">${a}</option>`).join('');
  document.getElementById('empCustomAddressInput').value = '';
  document.getElementById('empTaskAddrsLabel').textContent = 'Endereços da tarefa: ' + task.addresses.join(', ');
  document.getElementById('unknownProductNotice').style.display = 'none';
  renderEmpSessionReadings();
  showEmployeeView('work');
  setTimeout(() => document.getElementById('empBarcode').focus(), 120);
}

function employeeAutoScan() {
  const inp = document.getElementById('empBarcode');
  const q = inp.value.trim();
  if (!q) return;
  const p = findProductByInput(q);
  if (!p) {
    document.getElementById('unknownProductNotice').style.display = 'block';
    document.getElementById('empScanFeedback').textContent = 'Código não cadastrado.';
    inp.value = '';
    return;
  }
  document.getElementById('unknownProductNotice').style.display = 'none';
  empSessionReadings.push({ product: p, qty: 1, method: 'Bipagem', address: empCurrentAddress });
  document.getElementById('empScanFeedback').textContent = `✓ +1 ${p.name} registrado em ${empCurrentAddress}`;
  inp.value = '';
  renderEmpSessionReadings();
}

function employeeManualSuggestions() {
  const q=document.getElementById('empManualSearch').value.trim();
  const box=document.getElementById('empManualSuggestions');
  if (!q) { box.style.display='none'; return; }
  const matches=searchProducts(q);
  if (!matches.length) { box.innerHTML='<div class="empty-readings">Nenhum produto encontrado.</div>'; box.style.display='block'; return; }
  box.innerHTML=matches.slice(0,100).map(p=>`<button type="button" class="manual-suggestion" onclick="selectManualProduct('${String(p.id)}')"><span><b>${p.name}</b><br><small class="muted">ID ${p.id} · ${p.unit}</small></span><strong>Selecionar</strong></button>`).join('');
  box.style.display='block';
}

function employeeManualLookup() {
  const p = findProductByInput(document.getElementById('empManualSearch').value);
  if (!p) { toast('Produto não encontrado.'); return; }
  selectManualProduct(p.id);
}

function selectManualProduct(id) {
  const p = db.products.find(x => x.id === id);
  if (!p) return;
  empManualProduct = p;
  document.getElementById('empManualSuggestions').style.display = 'none';
  document.getElementById('empManualName').textContent = p.name;
  document.getElementById('empManualId').textContent = 'ID ' + p.id;
  document.getElementById('empManualUnit').textContent = p.unit;
  document.getElementById('empManualQtyInput').value = '1';
  document.getElementById('empManualCard').style.display = 'block';
}

function changeManualQty(delta) {
  const inp = document.getElementById('empManualQtyInput');
  inp.value = Math.max(1, (Number(inp.value) || 1) + delta);
}

function addManualProduct() {
  if (!empManualProduct) return;
  const qty = Math.max(1, Number(document.getElementById('empManualQtyInput').value) || 1);
  empSessionReadings.push({ product: empManualProduct, qty, method: 'Manual', address: empCurrentAddress });
  document.getElementById('empManualCard').style.display = 'none';
  document.getElementById('empManualSearch').value = '';
  empManualProduct = null;
  renderEmpSessionReadings();
  toast('Quantidade manual adicionada.');
}

function renderEmpSessionReadings() {
  const scans = empSessionReadings.filter(r => r.method === 'Bipagem').reduce((s, r) => s + r.qty, 0);
  const manual = empSessionReadings.filter(r => r.method === 'Manual').reduce((s, r) => s + r.qty, 0);
  document.getElementById('empScanTotal').textContent = scans;
  document.getElementById('empManualTotal').textContent = manual;
  document.getElementById('empTotalQty').textContent = (scans + manual).toLocaleString('pt-BR');

  const list = document.getElementById('empReadings');
  if (!empSessionReadings.length) {
    list.innerHTML = '<div class="empty-readings">Nenhuma leitura registrada ainda.</div>';
    return;
  }
  list.innerHTML = empSessionReadings.slice().reverse().map((r, i) => `
    <div class="reading-item">
      <span class="reading-number">${empSessionReadings.length - i}</span>
      <div><b>${r.product.name}</b><small>${r.address} • ${r.method}</small></div>
      <span class="reading-qty">+${r.qty} ${r.product.unit}</span>
    </div>`).join('');
}

function finishEmployeeTask() {
  if (!empSessionReadings.length) {
    toast('Registre pelo menos um produto antes de finalizar.');
    return;
  }
  const op = currentUser ? currentUser.name : 'Colaborador';
  const task = db.tasks.find(t => t.id === empActiveTaskId);

  // Agrupa por produto + endereço, cria endereço automaticamente se novo e salva saldo real
  const grouped = {};
  empSessionReadings.forEach(r => {
    const validAddr = ensureAddressExists(r.address) || r.address;
    const key = r.product.id + '|' + validAddr;
    if (!grouped[key]) grouped[key] = { productId: r.product.id, productName: r.product.name, unit: r.product.unit, address: validAddr, qty: 0 };
    grouped[key].qty += r.qty;
  });

  Object.values(grouped).forEach(item => {
    const p = db.products.find(x => x.id === item.productId);
    if (p) setProductAddressQty(p, item.address, item.qty, 'set', op);
  });

  // Salvar uma etapa não encerra a tarefa inteira. Ela permanece em andamento
  // até o colaborador escolher explicitamente "Concluir tarefa definitivamente".
  if (task) {
    task.status = 'Em andamento';
    task.lastAddress = empCurrentAddress || task.addresses?.[0] || '';
  }

  const totalQty = empSessionReadings.reduce((s, r) => s + r.qty, 0);
  const addrs = [...new Set(Object.values(grouped).map(g => g.address))];
  db.history.unshift({
    id: 'H' + Date.now(), taskId: task ? task.id : null, date: nowBR(), operator: op, addresses: addrs,
    records: Object.values(grouped), totalQty
  });

  saveDB();
  document.getElementById('empDoneSummary').textContent = `${op} registrou ${totalQty} unidade(s) em ${addrs.join(', ')}. Os saldos físicos, endereços e histórico foram atualizados.`;
  const hasTask = !!task;
  const continueBtn = document.getElementById('empDoneContinueTask');
  const closeBtn = document.getElementById('empDoneCloseTask');
  const hint = document.getElementById('empTaskContinueHint');
  if (continueBtn) continueBtn.style.display = hasTask ? 'inline-flex' : 'none';
  if (closeBtn) closeBtn.style.display = hasTask ? 'inline-flex' : 'none';
  if (hint) hint.style.display = hasTask ? 'flex' : 'none';
  showEmployeeView('done');
  toast('Conferência concluída e salva no estoque real!');
}

function continueEmployeeTaskAfterSave() {
  const task = db.tasks.find(t => String(t.id) === String(empActiveTaskId));
  if (!task) { toast('Não foi possível localizar a tarefa.'); showEmployeeView('home'); return; }
  task.status = 'Em andamento';
  saveDB();
  empSessionReadings = [];
  const addresses = Array.isArray(task.addresses) ? task.addresses : [];
  const preferred = task.lastAddress && addresses.includes(task.lastAddress) ? task.lastAddress : (addresses[0] || '');
  const areaCode = getAddressAreaCode(preferred) || '';
  const areaSel = document.getElementById('empCurrentAreaSelect');
  const addressSel = document.getElementById('empCurrentAddressSelect');
  if (areaSel) areaSel.innerHTML = `<option value="${areaCode}">Área ${areaCode}</option>`;
  if (addressSel) {
    addressSel.innerHTML = addresses.map(a => `<option value="${escapeHtml(a)}">${escapeHtml(a)}</option>`).join('');
    addressSel.value = preferred;
  }
  empCurrentAddress = preferred;
  const custom = document.getElementById('empCustomAddressInput');
  if (custom) custom.value = '';
  const label = document.getElementById('empTaskAddrsLabel');
  if (label) label.textContent = 'Endereços da tarefa: ' + addresses.join(', ') + ' · Continuando em ' + preferred;
  const notice = document.getElementById('unknownProductNotice');
  if (notice) notice.style.display = 'none';
  renderEmpSessionReadings();
  showEmployeeView('work');
  setTimeout(() => document.getElementById('empBarcode')?.focus(), 120);
  toast(`Tarefa retomada. Você pode adicionar mais produtos em ${preferred}.`);
}

function completeEmployeeTask() {
  const task = db.tasks.find(t => String(t.id) === String(empActiveTaskId));
  if (!task) { toast('Tarefa não encontrada.'); showEmployeeView('home'); return; }
  if (!confirm('Confirma a conclusão definitiva desta tarefa? Depois disso ela sairá da lista de tarefas ativas.')) return;
  task.status = 'Concluída';
  task.completedAt = nowBR();
  task.completedBy = currentUser?.name || 'Colaborador';
  saveDB();
  updateEmployeeNotificationBadges(employeeRequestCache);
  toast('Tarefa concluída definitivamente!');
  empActiveTaskId = null;
  showEmployeeView('home');
}

function clearEmployeeProductSearch() {
  const input=document.getElementById('empProductQuery');
  const out=document.getElementById('empProductSearchResult');
  const filters=document.getElementById('empProductQueryFilters');
  if (input) input.value='';
  if (out) out.innerHTML='<div class="empty-readings">Informe um produto para consultar.</div>';
  if (filters) filters.style.display='none';
  if (input) input.focus();
}

function employeeProductSearch() {
  const q=document.getElementById('empProductQuery').value.trim();
  const out=document.getElementById('empProductSearchResult');
  if (!q) { out.innerHTML='<div class="empty-readings">Informe um produto para consultar.</div>'; return; }
  const matches=searchProducts(q);
  if (!matches.length) { out.innerHTML='<div class="unknown-product-notice"><b>Produto não encontrado</b></div>'; return; }
  out.innerHTML=matches.map(p=>{
    const locs=(p.loc||[]).filter(l=>Number(l.qty)>0).slice().sort((a,b)=>String(a.address).localeCompare(String(b.address),'pt-BR',{numeric:true}));
    const addresses=locs.map(l=>String(l.address||'').trim()).filter(Boolean);
    const addressLabel=addresses.length===0?'Sem endereço físico':addresses.length===1?addresses[0]:`${addresses[0]} +${addresses.length-1}`;
    const addressTitle=addresses.length?`Endereços: ${addresses.join(', ')}`:'Sem endereço físico cadastrado';
    return `<button type="button" class="emp-product-card" onclick="openEmployeeProductDetail('${escapeHtml(p.id)}')" title="${escapeHtml(addressTitle)}">
      <span class="emp-product-id-wrap"><small class="emp-product-description-label">ID</small><b class="emp-product-id">${escapeHtml(p.id)}</b></span>
      <span class="emp-product-name-wrap"><small class="emp-product-description-label">Descrição</small><b class="emp-product-name">${escapeHtml(p.name)}</b><small class="emp-product-address">⌖ ${escapeHtml(addressLabel)}</small></span>
      <span class="emp-physical-total"><small class="emp-product-description-label">Saldo físico</small>${getPhysicalTotal(p).toLocaleString('pt-BR')} ${escapeHtml(p.unit||'UN')} <span class="emp-product-arrow">›</span></span>
    </button>`;
  }).join('');
}

function openEmployeeProductDetail(productId) {
  const p=db.products.find(x=>String(x.id)===String(productId));
  const out=document.getElementById('empProductSearchResult');
  if (!p || !out) return;
  const locations=(p.loc||[]).filter(l=>Number(l.qty)>0).slice().sort((a,b)=>String(a.address).localeCompare(String(b.address),'pt-BR',{numeric:true}));
  const related=(db.history||[]).flatMap(h=>(h.records||[]).filter(r=>String(r.productId)===String(p.id)||(String(r.productName||'').toLowerCase()===String(p.name||'').toLowerCase())).map(r=>({date:h.date,operator:h.operator,address:r.address,qty:r.qty,unit:r.unit||p.unit}))).slice(0,30);
  out.innerHTML=`<div class="emp-product-detail">
    <button type="button" class="emp-product-detail emp-detail-back" onclick="employeeProductSearch()">← Voltar aos resultados</button>
    <div class="emp-detail-meta">DETALHES DO PRODUTO · ID ${escapeHtml(p.id)}</div>
    <div class="emp-detail-title">${escapeHtml(p.name)}</div>
    <div class="emp-detail-meta">Unidade: ${escapeHtml(p.unit||'UN')}${productBarcodeValues(p).length ? ` · Código de barras: ${escapeHtml(productBarcodeValues(p).join(', '))}` : ''}</div>
    <div class="emp-detail-section"><h3>Estoque físico atual</h3>
      <div class="emp-detail-row"><span>Total físico</span><strong>${getPhysicalTotal(p).toLocaleString('pt-BR')} ${escapeHtml(p.unit||'UN')}</strong></div>
      ${locations.map(l=>`<div class="emp-detail-row"><span>Endereço ${escapeHtml(l.address)}</span><strong>${Number(l.qty).toLocaleString('pt-BR')} ${escapeHtml(p.unit||'UN')}</strong></div>`).join('')||'<div class="emp-product-empty">Sem endereço físico cadastrado.</div>'}
    </div>
    <div class="emp-detail-section"><h3>Conferências registradas</h3>
      ${related.length?related.map(r=>`<div class="emp-detail-row"><span>${escapeHtml(r.date||'Data não informada')} · ${escapeHtml(r.operator||'Colaborador')}<br><small>Endereço ${escapeHtml(r.address||'Não informado')}</small></span><strong>${Number(r.qty||0).toLocaleString('pt-BR')} ${escapeHtml(r.unit||p.unit||'UN')}</strong></div>`).join(''):'<div class="emp-product-empty">Não há registros de conferência individual disponíveis no histórico.</div>'}
    </div>
  </div>`;
}

function showEmployeeLookupSection(section) {
  const menu = document.getElementById('empLookupMenu');
  const history = document.getElementById('empLookupHistory');
  const products = document.getElementById('empLookupProducts');
  if (menu) menu.style.display = section === 'menu' ? 'block' : 'none';
  if (history) history.style.display = section === 'history' ? 'block' : 'none';
  if (products) products.style.display = section === 'products' ? 'block' : 'none';
  if (section === 'history') {
    const detail = document.getElementById('historyProductDetail');
    if (detail) detail.style.display = 'none';
    const list = document.getElementById('historyList');
    if (list) list.style.display = 'block';
    selectedHistoryProduct = null;
    renderEmployeeHistory();
  }
  if (section === 'products') {
    const input = document.getElementById('empProductQuery');
    if (input) input.focus();
  }
}

function renderEmployeeHistory() {
  const op = currentUser ? currentUser.name : 'Colaborador';
  const records = (db.history || []).filter(h => isMaster() || h.operator === op);
  const allRecs = records.flatMap(h => h.records || []);
  document.getElementById('histCount').textContent = records.length;
  document.getElementById('histAddrs').textContent = new Set(allRecs.map(r => r.address)).size;
  document.getElementById('histProds').textContent = new Set(allRecs.map(r => r.productId)).size;
  document.getElementById('histTotal').textContent = allRecs.reduce((sum, r) => sum + Number(r.qty || 0), 0).toLocaleString('pt-BR');

  const box = document.getElementById('historyList');
  if (!records.length) {
    box.innerHTML = '<div class="empty-readings">Nenhuma conferência finalizada encontrada.</div>';
    return;
  }
  box.innerHTML = records.map(h => {
    const addrs = Array.isArray(h.addresses) ? h.addresses : [];
    const items = Array.isArray(h.records) ? h.records : [];
    const safeId = String(h.id || '').replace(/[^a-zA-Z0-9_-]/g, '');
    const grouped = new Map();
    items.forEach((r, index) => {
      const key = String(r.productId || r.productName || ('item-' + index));
      if (!grouped.has(key)) grouped.set(key, { productId: r.productId, productName: r.productName || 'Produto', unit: r.unit || 'UN', rows: [], total: 0 });
      const g = grouped.get(key);
      g.rows.push(r);
      g.total += Number(r.qty || 0);
    });
    const productButtons = [...grouped.values()].map((g, i) => {
      const payload = encodeURIComponent(JSON.stringify({historyId: h.id, productId: g.productId, productName: g.productName}));
      return `<button type="button" class="history-product-button" onclick="openHistoryProductDetail('${payload}')"><span><b>${escapeHtml(g.productName)}</b><br><small>${g.rows.length} endereço(s) conferido(s)</small></span><span style="display:flex;align-items:center;gap:10px"><small>${g.total.toLocaleString('pt-BR')} ${escapeHtml(g.unit)}</small><span class="arrow">›</span></span></button>`;
    }).join('');
    return `<div class="panel" style="margin-bottom:10px;padding:14px">
      <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:10px;flex-wrap:wrap;margin-bottom:8px">
        <div><b>${escapeHtml(h.date || '')} — ${escapeHtml(h.operator || '')}</b><div class="muted" style="font-size:12px;margin-top:4px">${items.length} registro(s) de produto · ${Number(h.totalQty || items.reduce((sum,r)=>sum+Number(r.qty||0),0)).toLocaleString('pt-BR')} unidade(s)</div></div>
        <span class="tag ok">${addrs.map(escapeHtml).join(', ')}</span>
      </div>
      <div class="history-product-list">${productButtons}</div>
      <div style="display:flex;justify-content:flex-end">
        <button type="button" class="primary" onclick="startHistoryRecount('${safeId}')">↻ Recontar estes endereços</button>
      </div>
    </div>`;
  }).join('');
}

function openHistoryProductDetail(encodedPayload) {
  let payload;
  try { payload = JSON.parse(decodeURIComponent(encodedPayload)); } catch (_) { toast('Não foi possível abrir os detalhes deste produto.'); return; }
  const h = (db.history || []).find(item => String(item.id) === String(payload.historyId));
  if (!h || (!isMaster() && h.operator !== (currentUser ? currentUser.name : ''))) { toast('Esta conferência não está disponível para seu usuário.'); return; }
  const rows = (h.records || []).filter(r => String(r.productId || '') === String(payload.productId || '') && String(r.productName || '') === String(payload.productName || ''));
  if (!rows.length) { toast('Não foram encontrados detalhes deste produto.'); return; }
  const product = db.products.find(p => String(p.id) === String(payload.productId)) || {};
  const productId = payload.productId ?? product.id ?? '—';
  const productName = payload.productName || product.name || 'Produto';
  const unit = rows[0].unit || product.unit || 'UN';
  const total = rows.reduce((sum, r) => sum + Number(r.qty || 0), 0);
  const detail = document.getElementById('historyProductDetail');
  detail.innerHTML = `<div class="history-detail-head"><div><div class="eyebrow">DETALHES DO PRODUTO CONFERIDO</div><h2 style="margin:4px 0">${escapeHtml(productName)}</h2><p class="muted">Conferência de ${escapeHtml(h.date || '')} · ${escapeHtml(h.operator || '')}</p></div><button type="button" onclick="closeHistoryProductDetail()">← Voltar à conferência</button></div>
    <div class="history-detail-product"><small class="muted">IDENTIFICAÇÃO DO PRODUTO</small><h3>${escapeHtml(productName)}</h3><div class="muted">ID: <b>${escapeHtml(productId)}</b> · Total conferido: <b>${total.toLocaleString('pt-BR')} ${escapeHtml(unit)}</b></div></div>
    <h3 style="margin:14px 0 8px">Quantidade por endereço</h3>
    ${rows.map(r => `<div class="history-detail-address"><div><small class="muted">ENDEREÇAMENTO</small><br><b>${escapeHtml(r.address || 'Sem endereço')}</b></div><strong>${Number(r.qty || 0).toLocaleString('pt-BR')} ${escapeHtml(r.unit || unit)}</strong></div>`).join('')}`;
  document.getElementById('historyList').style.display = 'none';
  detail.style.display = 'block';
  selectedHistoryProduct = payload;
}

function closeHistoryProductDetail() {
  const detail = document.getElementById('historyProductDetail');
  if (detail) detail.style.display = 'none';
  const list = document.getElementById('historyList');
  if (list) list.style.display = 'block';
  selectedHistoryProduct = null;
}

function startHistoryRecount(historyId) {
  const op = currentUser ? currentUser.name : 'Colaborador';
  const h = (db.history || []).find(item => String(item.id) === String(historyId));
  if (!h || (!isMaster() && h.operator !== op)) {
    toast('Esta conferência não está disponível para seu usuário.');
    return;
  }
  let task = h.taskId ? db.tasks.find(t => t.id === h.taskId) : null;
  if (!task || task.status === 'Concluída') {
    task = {
      id: 'rt' + Date.now(),
      user: h.operator || op,
      addresses: Array.isArray(h.addresses) ? [...h.addresses] : [],
      date: todayBR(),
      status: 'Aguardando início',
      recountOf: h.id
    };
    db.tasks.unshift(task);
    saveDB();
  }
  startEmployeeTask(task.id);
}

/* ============ Inicialização ============ */
document.addEventListener('DOMContentLoaded', () => {
  const dateInput = document.getElementById('assignDate');
  if (dateInput) dateInput.value = new Date().toISOString().split('T')[0];
  restoreServerSession();
  initColumnFilters();
});
