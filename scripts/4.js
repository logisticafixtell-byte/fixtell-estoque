
(function(){
  const mq=window.matchMedia('(max-width:760px)');
  const important=(el,prop,val)=>{ if(el) el.style.setProperty(prop,val,'important'); };
  function applyEmployeeMobileLayout(){
    if(!mq.matches || !document.body.classList.contains('employee-mode')) return;
    const app=document.getElementById('appRoot');
    const main=app?.querySelector('.main');
    const content=app?.querySelector('.content');
    const home=document.getElementById('employeeHome');
    const drawer=home?.querySelector(':scope > .employee-nav');
    if(!app||!main||!content||!home||!drawer) return;

    /* Reutiliza o mesmo fluxo do painel principal: sem sidebar ocupando coluna ou altura. */
    important(app,'display','block');
    important(app,'width','100%');
    important(app,'height','auto');
    important(app,'min-height','0');
    important(app,'overflow','visible');
    important(main,'display','block');
    important(main,'width','100%');
    important(main,'max-width','100%');
    important(main,'min-width','0');
    important(main,'height','auto');
    important(main,'min-height','0');
    important(main,'margin-left','0');
    important(main,'overflow','visible');
    important(content,'display','block');
    important(content,'width','100%');
    important(content,'max-width','100%');
    important(content,'height','auto');
    important(content,'min-height','0');
    important(content,'margin','0');
    important(content,'padding','12px 12px 90px');
    important(content,'overflow','visible');
    important(home,'display','block');
    important(home,'position','relative');
    important(home,'width','100%');
    important(home,'height','auto');
    important(home,'min-height','0');
    important(home,'margin','0');
    important(home,'padding','0');
    important(home,'overflow','visible');

    /* Gaveta fora do fluxo: ela nunca empurra o dashboard nem cria o vão preto. */
    important(drawer,'position','fixed');
    important(drawer,'top','0');
    important(drawer,'right','auto');
    important(drawer,'bottom','0');
    important(drawer,'left','0');
    important(drawer,'width','min(82vw, 304px)');
    important(drawer,'max-width','304px');
    important(drawer,'height','100dvh');
    important(drawer,'max-height','100dvh');
    important(drawer,'min-height','0');
    important(drawer,'margin','0');
    important(drawer,'padding','0');
    important(drawer,'display','flex');
    important(drawer,'flex-direction','column');
    important(drawer,'overflow','hidden');
    important(drawer,'box-sizing','border-box');
    important(drawer,'z-index','220');
    important(drawer,'background','var(--side, #080d13)');
    important(drawer,'transform',app.classList.contains('mobile-menu-open')?'translate3d(0,0,0)':'translate3d(-105%,0,0)');
    important(drawer,'visibility',app.classList.contains('mobile-menu-open')?'visible':'hidden');
    important(drawer,'opacity','1');
    important(drawer,'pointer-events',app.classList.contains('mobile-menu-open')?'auto':'none');

    const scroll=drawer.querySelector('.employee-nav-scroll');
    if(scroll){
      important(scroll,'display','block'); important(scroll,'flex','1 1 auto');
      important(scroll,'min-height','0'); important(scroll,'overflow-y','auto');
      important(scroll,'overflow-x','hidden'); important(scroll,'-webkit-overflow-scrolling','touch');
      important(scroll,'overscroll-behavior','contain'); important(scroll,'touch-action','pan-y');
    }
    drawer.querySelectorAll('.employee-nav-links').forEach(nav=>{
      important(nav,'display','flex'); important(nav,'flex-direction','column');
      important(nav,'flex-wrap','nowrap'); important(nav,'width','100%');
    });
    const footer=drawer.querySelector('.employee-nav-footer');
    if(footer){ important(footer,'flex','0 0 auto'); important(footer,'margin-top','auto'); }

    /* Todas as telas ficam no fluxo normal, sem recuo herdado da sidebar desktop. */
    home.querySelectorAll(':scope > div[id^="empView"]').forEach(panel=>{
      important(panel,'position','relative'); important(panel,'float','none');
      important(panel,'left','auto'); important(panel,'right','auto');
      important(panel,'top','auto'); important(panel,'width','100%');
      important(panel,'max-width','100%'); important(panel,'min-width','0');
      important(panel,'height','auto'); important(panel,'min-height','0');
      important(panel,'margin','0'); important(panel,'transform','none');
      important(panel,'overflow','visible'); important(panel,'box-sizing','border-box');
      important(panel,'padding','0 0 22px');
    });
    const backdrop=document.getElementById('mobileMenuBackdrop');
    if(backdrop){
      important(backdrop,'position','fixed'); important(backdrop,'inset','0');
      important(backdrop,'z-index','210');
      important(backdrop,'display',app.classList.contains('mobile-menu-open')?'block':'none');
      important(backdrop,'background','rgba(0,0,0,.48)');
      important(backdrop,'pointer-events',app.classList.contains('mobile-menu-open')?'auto':'none');
    }
  }
  const app=document.getElementById('appRoot');
  if(app){
    new MutationObserver(applyEmployeeMobileLayout).observe(app,{attributes:true,attributeFilter:['class']});
  }
  new MutationObserver(applyEmployeeMobileLayout).observe(document.body,{attributes:true,attributeFilter:['class']});
  window.addEventListener('resize',applyEmployeeMobileLayout,{passive:true});
  window.addEventListener('orientationchange',()=>setTimeout(applyEmployeeMobileLayout,120),{passive:true});
  document.addEventListener('DOMContentLoaded',applyEmployeeMobileLayout);
  setTimeout(applyEmployeeMobileLayout,0);
  setTimeout(applyEmployeeMobileLayout,250);
})();
