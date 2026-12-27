const snapshot=fetch('/results.json').then(r=>r.json());
let worker,loaded=false,next=0;
const pending=new Map();
function engineCall(path,body,file){
 if(!worker){
  worker=new Worker('/worker.js');
  worker.onmessage=({data:{id,value,error}})=>{
   const {resolve,reject}=pending.get(id);
   pending.delete(id);
   if(error)reject(Error('Check the official ZIP, browser memory or query fields.'));
   else resolve(value);
  };
  worker.onerror=()=>{for(const x of pending.values())x.reject(Error('Browser engine unavailable. Try a desktop browser.'));pending.clear();worker=null;};
 }
 return new Promise((resolve,reject)=>{
  pending.set(++next,{resolve,reject});worker.postMessage({id:next,path,body,file});
 });
}
window.caliperOnline=async(path,options)=>{
 const snap=await snapshot;
 if(path==='/api/drugs')return snap.drugs;
 if(!loaded){
  if(path==='/api/overview')return snap.overview;
  if(path==='/api/verify-study')return snap.verify;
  if(path==='/api/cohort'||path==='/api/plan'){
   const key=JSON.parse(options.body);
   const result=snap.searches.find(x=>Object.keys({...key,...x.query}).every(k=>key[k]===x.query[k]));
   if(!result)throw Error('Import the official ZIP above to run custom filters. The study and three shortcuts work without it.');
   return path==='/api/plan'?result.plan:result.result;
  }
 }
 return engineCall(path,options?.body);
};
document.getElementById('openZip').onclick=()=>document.getElementById('zip').click();
document.getElementById('zip').onchange=async event=>{
 const file=event.target.files[0]; if(!file)return;
 event.target.value='';
 if(file.size>85000000){$('mode').textContent='Choose the original Dumroo ZIP under 85 MB.';return;}
 $('openZip').disabled=true;
 const start=Date.now();
 const timer=setInterval(()=>{$('mode').textContent='Building SQLite in this tab · '+Math.floor((Date.now()-start)/1000)+' seconds. Keep this tab open.';},500);
 try{
  await engineCall('import',null,file);
  loaded=true;
  $('mode').textContent='Live local import · closing this tab clears the store and query history.';
  $('openZip').hidden=true;
  $('verify-study').textContent='Verify study';
  $('crosscheck').hidden=true;
  $('answer').textContent='Checking…';studyReceipt=null;$('download').hidden=true;
  for(const id of ['sources','metrics','quality-story'])$(id).replaceChildren();
  $('ledger').replaceChildren(element('summary','Compare all four files'));
  $('receipt-import-status').textContent='';
  await overview();applyPreset();
 }catch(e){$('mode').textContent=e.message+' Saved demo still active.';$('openZip').disabled=false;}
 finally{clearInterval(timer);}
};
