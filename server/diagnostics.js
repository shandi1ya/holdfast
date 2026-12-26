'use strict';
// Report only fixed categories. Discard arbitrary strings, paths, identifiers and payloads.
const pages=new Set(['admin','new','wallet','contract','settings','profile','home','other']);
const kinds=new Set(['page-load','script','promise']);
function diagnostics(log) {
  const counts=new Map();
  function record(source,kind,area) {
    const key=[source,kind,area].join('/');
    const entry=counts.get(key) || {source,kind,area,count:0};
    entry.count++;
    entry.lastAt=Date.now();
    counts.set(key,entry);
    if (entry.count===1 || entry.count%100===0) log('warn','Error group',{...entry});
  }
  return {
    browser(body) {
      if (!body || !pages.has(body.area) || !kinds.has(body.kind)) return false;
      record('browser',body.kind,body.area);
      return true;
    },
    api(url,res) {
      const route=url.split(/[/?]/,4)[2];
      const area=['contracts','admin','account','files','wallet','login','register'].includes(route)?route:'other';
      res.once('finish',()=>{
        if (res.statusCode>=500) record('api',res.statusCode===503?'unavailable':'server',area);
      });
    },
    recent(){return Array.from(counts.values()).sort((a,b)=>b.lastAt-a.lastAt).slice(0,8);}
  };
}
module.exports={diagnostics};
