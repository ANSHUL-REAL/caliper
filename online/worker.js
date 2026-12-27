importScripts('/engine/pyodide.js');
const engine=(async()=>{
 const py=await loadPyodide({indexURL:'/engine/'});
 await py.loadPackage('sqlite3');
 for(const name of ['caliper.py','checks.py','vocabulary.json','runtime.py']){
   const data=await fetch('/'+name);
   if(!data.ok)throw Error(name);
   py.FS.writeFile(name,await data.text());
 }
 py.runPython('from runtime import dispatch, json');
 return py;
})();
self.onmessage=async({data:{id,path,body,file}})=>{
 try{
   const py=await engine;
   if(file)py.FS.writeFile('input.zip',new Uint8Array(await file.arrayBuffer()));
   py.globals.set('route',path);
   py.globals.set('payload',body||'{}');
   const value=JSON.parse(py.runPython('json.dumps(dispatch(route,json.loads(payload)))'));
   if(file)py.FS.unlink('input.zip');
   postMessage({id,value});
 }catch(e){console.error(String(e).split('\n').pop().slice(0,90));postMessage({id,error:true});}
};
