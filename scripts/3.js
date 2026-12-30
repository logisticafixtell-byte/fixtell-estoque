

/* FIXTELL MOBILE V2 — navegação e câmera isoladas por breakpoint */
(function(){
 const mq=window.matchMedia('(max-width:760px)');
 let stream=null, detector=null, scanLoop=0, scanTarget=null, scanning=false, scannerAudioContext=null, lastAcceptedCode='', lastAcceptedAt=0;
 const app=()=>document.querySelector('.app');
 const employee=()=>document.body.classList.contains('employee-mode');
 const mobile=()=>mq.matches;
 function setMenu(open){
   const a=app(); if(!a)return;
   a.classList.toggle('mobile-menu-open',!!open);
   document.body.classList.toggle('mobile-menu-open',!!open);
   const b=document.getElementById('sidebarToggle');
   if(b)b.setAttribute('aria-expanded',open?'true':'false');
 }
 function menuOpen(){ return !!app()?.classList.contains('mobile-menu-open'); }
 window.toggleSidebar=function(){
   if(!mobile()){ app()?.classList.toggle('sidebar-collapsed'); return; }
   setMenu(!menuOpen());
 };
 function closeMenu(){setMenu(false);}
 document.getElementById('mobileMenuBackdrop')?.addEventListener('click',closeMenu);
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeMenu();closeScanner();}});
 function route(action){
   closeMenu();
   if(action==='scan'){openScanner();return;}
   if(employee()){
     const ev={products:'lookup',moves:'movements'};
     if(ev[action] && typeof window.showEmployeeView==='function') window.showEmployeeView(ev[action]);
     else setMenu(true);
   }else{
     const av={products:'consulta',moves:'movimentacoes'};
     if(av[action] && typeof window.go==='function') window.go(av[action]);
     else setMenu(true);
   }
   updateActive();
 }
 function updateActive(){
   let key='home';
   if(employee()){
     const ids=['empViewDashboard','empViewHome','empViewLookup','empViewMovements','empViewWork','empViewDone'];
     const visible=ids.find(id=>{const e=document.getElementById(id);return e&&getComputedStyle(e).display!=='none';});
     key=visible==='empViewLookup'?'products':visible==='empViewMovements'?'moves':'products';
   }else{
     const id=document.querySelector('.section.active')?.id;
     key=id==='produtos'||id==='consulta'?'products':id==='movimentacoes'?'moves':'products';
   }
   document.querySelectorAll('.mobile-bottom-nav [data-mobile-action]').forEach(b=>b.classList.toggle('active',b.dataset.mobileAction===key));
 }
 document.querySelectorAll('.mobile-bottom-nav [data-mobile-action]').forEach(b=>b.addEventListener('click',()=>route(b.dataset.mobileAction)));
 document.getElementById('mobileHeroModeToggle')?.addEventListener('click',()=>setTimeout(sync,80));
 document.getElementById('mobileEmployeeModeToggle')?.addEventListener('click',()=>setTimeout(sync,80));
 document.addEventListener('click',e=>{if(mobile()&&e.target.closest('#sidebar [data-page],.employee-nav [data-employee-view]'))setTimeout(closeMenu,80);});
 document.addEventListener('click',e=>{if(mobile()&&e.target.closest('.employee-nav [data-emp-nav]'))setTimeout(closeMenu,80);});
 const origGo=window.go;
 if(typeof origGo==='function'){
   window.go=function(p){const r=origGo.apply(this,arguments);closeMenu();setTimeout(updateActive,40);return r;};
 }
 const origEmp=window.showEmployeeView;
 if(typeof origEmp==='function'){
   window.showEmployeeView=function(v){const r=origEmp.apply(this,arguments);closeMenu();setTimeout(updateActive,40);return r;};
 }

 function installDrawerCloseButtons(){
   [['sidebar',document.getElementById('sidebar')],['employee',document.querySelector('#employeeHome .employee-nav')]].forEach(([key,drawer])=>{
     if(!drawer||drawer.querySelector('.mobile-drawer-close'))return;
     const close=document.createElement('button');close.type='button';close.className='mobile-drawer-close';
     close.textContent='×';close.setAttribute('aria-label','Fechar menu');close.addEventListener('click',closeMenu);
     drawer.insertBefore(close,drawer.firstChild);
   });
 }

 function sync(){
   if(!mobile())closeMenu();
   const nav=document.getElementById('mobileBottomNav');
   if(nav)nav.style.display=mobile()?'grid':'none';
   const isMasterUser=typeof window.isMaster==='function' && window.isMaster();
   const heroModeBtn=document.getElementById('mobileHeroModeToggle');
   if(heroModeBtn){
     heroModeBtn.style.display=(mobile() && isMasterUser && !employee())?'flex':'none';
     const label=heroModeBtn.querySelector('span:last-child');
     if(label)label.textContent='Visão colaborador';
   }
   const employeeModeBtn=document.getElementById('mobileEmployeeModeToggle');
   if(employeeModeBtn)employeeModeBtn.classList.toggle('is-visible',mobile() && isMasterUser && employee());
   const profileAvatar=document.getElementById('mobileProfileAvatar');
   const sourceAvatar=document.getElementById(employee()?'empSidebarAvatar':'mainSidebarAvatar');
   const sourceName=document.getElementById(employee()?'empSidebarName':'mainSidebarName');
   if(profileAvatar && sourceAvatar)profileAvatar.innerHTML=sourceAvatar.innerHTML;
   updateActive();
 }
 if(mq.addEventListener)mq.addEventListener('change',sync);else mq.addListener(sync);
 document.addEventListener('DOMContentLoaded',sync);
 window.addEventListener('resize',sync);
 function openScanner(target){
   scanTarget=target||null;
   lastAcceptedCode=''; lastAcceptedAt=0;
   try{ if(!scannerAudioContext) scannerAudioContext=new (window.AudioContext||window.webkitAudioContext)(); if(scannerAudioContext.state==='suspended') scannerAudioContext.resume(); }catch(e){}
   const modal=document.getElementById('mobileScannerDialog');
   if(!modal)return;
   modal.classList.add('open');
   document.getElementById('mobileManualCode').value='';
   startCamera();
 }
 async function startCamera(){
   const status=document.getElementById('mobileScannerStatus');
   const video=document.getElementById('mobileCameraVideo');
   stopCamera();
   if(!window.isSecureContext || !navigator.mediaDevices?.getUserMedia){
     status.textContent='Para liberar a câmera, abra o FIXTELL por um endereço HTTPS seguro. Em HTTP pela rede local (ex.: 192.168.x.x), o navegador bloqueia a solicitação de permissão. Você ainda pode digitar o código.';
     return;
   }
   status.textContent='Solicitando acesso à câmera… Autorize quando o navegador perguntar.';
   try{
     // getUserMedia solicita a permissão do navegador na primeira utilização.
     // Quando já autorizada, abre a câmera diretamente nas próximas utilizações.
     stream=await navigator.mediaDevices.getUserMedia({
       audio:false,
       video:{facingMode:{ideal:'environment'},width:{ideal:1280},height:{ideal:720}}
     });
     video.srcObject=stream;
     await video.play();
     // Solicita foco contínuo quando a câmera do aparelho disponibiliza esse controle.
     try{
       const track=stream.getVideoTracks()[0];
       const caps=track?.getCapabilities?.()||{};
       const advanced={};
       if(caps.focusMode?.includes('continuous')) advanced.focusMode='continuous';
       if(caps.exposureMode?.includes('continuous')) advanced.exposureMode='continuous';
       if(caps.whiteBalanceMode?.includes('continuous')) advanced.whiteBalanceMode='continuous';
       if(Object.keys(advanced).length) await track.applyConstraints({advanced:[advanced]});
     }catch(e){ /* foco automático não suportado: mantém o comportamento padrão da câmera */ }
     if(!('BarcodeDetector' in window)){
       status.textContent='Câmera autorizada, mas este navegador não oferece leitura automática. Use Chrome atualizado ou digite o código.';
       return;
     }
     const supported=await BarcodeDetector.getSupportedFormats();
     const formats=['qr_code','ean_13','ean_8','code_128','code_39','upc_a','upc_e','itf','codabar'].filter(f=>supported.includes(f));
     if(!formats.length){
       status.textContent='Câmera ativa, mas não há formatos de código compatíveis. Digite o código manualmente.';
       return;
     }
     detector=new BarcodeDetector({formats});
     scanning=true;
     status.textContent='Câmera ativa. Aponte para o código de barras ou QR Code.';
     detectFrame();
   }catch(e){
     stopCamera();
     if(e && (e.name==='NotAllowedError'||e.name==='PermissionDeniedError')){
       status.textContent='Permissão da câmera negada. Autorize a câmera nas permissões do site no navegador e toque novamente em Ler código.';
     }else if(e && e.name==='NotFoundError'){
       status.textContent='Nenhuma câmera foi encontrada neste dispositivo.';
     }else if(e && e.name==='NotReadableError'){
       status.textContent='A câmera está sendo usada por outro aplicativo. Feche-o e tente novamente.';
     }else if(e && e.name==='OverconstrainedError'){
       status.textContent='Não foi possível iniciar a câmera traseira. Verifique a câmera do aparelho e tente novamente.';
     }else{
       status.textContent='Não foi possível abrir a câmera. Verifique a permissão do site e tente novamente. Você também pode digitar o código.';
     }
   }
 }
 async function detectFrame(){
   if(!scanning||!detector)return;
   const v=document.getElementById('mobileCameraVideo');
   if(v?.readyState>=2){try{const found=await detector.detect(v);if(found?.length){useCode(found[0].rawValue);return;}}catch(e){}}
   scanLoop=requestAnimationFrame(detectFrame);
 }
 function stopCamera(){
   scanning=false;if(scanLoop)cancelAnimationFrame(scanLoop);scanLoop=0;
   if(stream){stream.getTracks().forEach(t=>t.stop());stream=null;}
   const v=document.getElementById('mobileCameraVideo');if(v)v.srcObject=null;
 }
 function closeScanner(){stopCamera();document.getElementById('mobileScannerDialog')?.classList.remove('open');}
 function playScannerBeep(){
   try{
     if(!scannerAudioContext) scannerAudioContext=new (window.AudioContext||window.webkitAudioContext)();
     if(scannerAudioContext.state==='suspended') scannerAudioContext.resume();
     const osc=scannerAudioContext.createOscillator(), gain=scannerAudioContext.createGain();
     osc.type='sine'; osc.frequency.value=880; gain.gain.value=0.12;
     osc.connect(gain); gain.connect(scannerAudioContext.destination);
     osc.start(); osc.stop(scannerAudioContext.currentTime+0.12);
   }catch(e){}
 }
 function useCode(raw){
   const code=String(raw??'').trim();if(!code)return;
   // Evita disparos repetidos do mesmo código em quadros consecutivos, sem atrasar a primeira leitura.
   const now=Date.now(); if(code===lastAcceptedCode && now-lastAcceptedAt<1800)return;
   lastAcceptedCode=code; lastAcceptedAt=now;
   playScannerBeep();
   const target=scanTarget;stopCamera();
   if(target){
     const input=document.getElementById(target);
     if(input){input.value=code;input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));}
   }else if(employee()){
     if(typeof window.showEmployeeView==='function')window.showEmployeeView('lookup');
     const query=document.getElementById('empProductQuery');
     if(query){query.value=code;query.dispatchEvent(new Event('input',{bubbles:true}));}
     const exact=(db?.products||[]).find(p=>String(p.id??'').trim()===code);
     if(exact && typeof window.openEmployeeProductDetail==='function') window.openEmployeeProductDetail(exact.id);
     else if(typeof window.employeeProductSearch==='function') window.employeeProductSearch();
   }else{
     if(typeof window.go==='function')window.go('consulta');
     const q=document.getElementById('productSearch');
     if(q){q.value=code;searchProduct();}
   }
   const status=document.getElementById('mobileScannerStatus'); if(status)status.textContent='Código identificado: '+code;
   setTimeout(closeScanner,700);
 }
 window.openMobileScanner=openScanner;
 window.closeMobileScanner=closeScanner;
 document.getElementById('mobileScannerClose')?.addEventListener('click',closeScanner);
 document.getElementById('mobileScannerStop')?.addEventListener('click',closeScanner);
 document.getElementById('mobileUseCode')?.addEventListener('click',()=>useCode(document.getElementById('mobileManualCode').value));
 // Não substitui handlers originais de navegação; só adiciona acesso à câmera aos campos de código.
 function addCameraTriggers(){
   ['empBarcode','pmBarcode'].forEach(id=>{
     const input=document.getElementById(id);
     if(!input||input.dataset.mobileCameraReady)return;
     input.dataset.mobileCameraReady='1';
     const wrapper=document.createElement('div');wrapper.style.cssText='display:flex;gap:7px;align-items:center;min-width:0';
     input.parentNode.insertBefore(wrapper,input);wrapper.appendChild(input);
     const btn=document.createElement('button');btn.type='button';btn.textContent='▥';btn.title='Ler com a câmera';btn.setAttribute('aria-label','Ler com a câmera');
     btn.style.cssText='flex:0 0 44px;min-width:44px;padding:6px';
     btn.addEventListener('click',()=>openScanner(id));wrapper.appendChild(btn);
   });
 }
 document.addEventListener('DOMContentLoaded',()=>{
   sync();installDrawerCloseButtons();addCameraTriggers();
   new MutationObserver(()=>{addCameraTriggers();installDrawerCloseButtons();}).observe(document.body,{childList:true,subtree:true});
 });
})();

