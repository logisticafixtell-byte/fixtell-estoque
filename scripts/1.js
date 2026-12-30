
/* FIXTELL: carrega o banco central somente depois do login no servidor. */
(function(){
  const nativeGet=Storage.prototype.getItem;
  Storage.prototype.getItem=function(key){
    if(key==='fixtell_stock_db_v2') return null;
    return nativeGet.call(this,key);
  };
})();
function fixtellServerRequest(method,url,body){
  const xhr=new XMLHttpRequest(); xhr.open(method,url,false);
  if(body!==undefined) xhr.setRequestHeader('Content-Type','application/json');
  xhr.send(body===undefined?null:JSON.stringify(body));
  let data={}; try{data=xhr.responseText?JSON.parse(xhr.responseText):{};}catch(e){}
  if(xhr.status<200||xhr.status>=300) throw new Error(data.detail||('Falha no servidor (HTTP '+xhr.status+').'));
  return data;
}
