
(function(){
  function syncRoleActions(){
    const mobile=window.matchMedia('(max-width:760px)').matches;
    const employeeMode=document.body.classList.contains('employee-mode');
    let master=!!(typeof currentUser!=='undefined' && currentUser && currentUser.role==='Master'), admin=!!(typeof currentUser!=='undefined' && currentUser && currentUser.role==='Administrativo');
    try{master=master || (typeof isMaster==='function' && isMaster());admin=admin || (typeof isAdmin==='function' && isAdmin());}catch(e){}
    const mobileAvatar=document.getElementById('mobileProfileAvatar');
    if(mobileAvatar && typeof currentUser!=='undefined' && currentUser){
      const avatarMarkup=currentUser.avatarData
        ? `<img alt="Foto do usuário" src="${currentUser.avatarData}">`
        : (typeof avatarGlyph==='function' ? avatarGlyph(currentUser.avatarType && currentUser.avatarType!=='auto' ? currentUser.avatarType : inferAvatarType(currentUser.name)) : '👤');
      mobileAvatar.innerHTML=avatarMarkup;
    }
    const empBtn=document.getElementById('mobileEmployeeModeToggle');
    const empGrid=document.querySelector('#empViewDashboard .employee-dash-actions');
    if(empBtn&&empGrid&&empBtn.parentElement!==empGrid)empGrid.appendChild(empBtn);
    if(empBtn){
      empBtn.textContent=master?'⇄ Voltar à visão Master':'⇄ Histórico de transferências';
      empBtn.setAttribute('aria-label',master?'Voltar à visão Master':'Abrir histórico de transferências');
      empBtn.onclick=master
        ?function(){toggleMode();}
        :function(){openEmployeeDashboardTarget('transfers');};
      const show=mobile&&employeeMode;
      empBtn.classList.toggle('is-visible',show);
      empBtn.style.setProperty('display',show?'flex':'none','important');
    }
    const masterBtn=document.getElementById('mobileHeroModeToggle');
    const profileBtn=document.getElementById('mobileHeroProfileAction');
    if(masterBtn){
      const show=mobile&&!employeeMode&&master;
      masterBtn.style.setProperty('display',show?'flex':'none','important');
    }
    if(profileBtn){
      profileBtn.innerHTML='<span class="mobile-mode-icon">⇄</span><span>Histórico de movimentações</span>';
      profileBtn.setAttribute('aria-label','Abrir histórico de movimentações');
      profileBtn.onclick=function(){go('movimentacoes');};
      const show=mobile&&!employeeMode&&!master;
      profileBtn.style.setProperty('display',show?'flex':'none','important');
    }
  }
  new MutationObserver(syncRoleActions).observe(document.body,{attributes:true,attributeFilter:['class']});
  window.addEventListener('resize',syncRoleActions,{passive:true});
  document.addEventListener('DOMContentLoaded',syncRoleActions);
  setTimeout(syncRoleActions,0);setTimeout(syncRoleActions,250);
})();
