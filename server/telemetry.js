'use strict';
const {SpanKind,SpanStatusCode} = require('@opentelemetry/api');

// Keep all path parameters, headers, identities and bodies out of spans.
const groups = new Set(['account','admin','auth','contracts','files','login','logout','me','notifications','password','register','reports','users','verify','wallet']);
function monitor(log,endpoint,clock=()=>performance.now()) {
  let provider,tracer;
  if (endpoint) {
    const url = new URL(endpoint);
    if (url.username || url.password || !(url.protocol==='https:' || (url.protocol==='http:' && ['localhost','[::1]','127.0.0.1'].includes(url.hostname))))
      throw new Error('Use HTTPS for remote tracing');
    const {NodeTracerProvider,BatchSpanProcessor} = require('@opentelemetry/sdk-trace-node');
    const {OTLPTraceExporter} = require('@opentelemetry/exporter-trace-otlp-http');
    const exporter = new OTLPTraceExporter({url:endpoint,timeoutMillis:3000});
    provider = new NodeTracerProvider({spanProcessors:[new BatchSpanProcessor(exporter,{maxQueueSize:512,maxExportBatchSize:64})]});
    tracer = provider.getTracer('holdfast');
  }
  const samples=[];
  let count=0,last=0;
  function stats() {
    const sorted = samples.slice().sort((a,b)=>a-b);
    return {samples:sorted.length,p95Ms:sorted.length?Math.ceil(sorted[Math.ceil(sorted.length*.95)-1]):null};
  }
  const timer=setInterval(()=>{
    if (count!==last) {
      const data=stats();
      log(data.samples>=20 && data.p95Ms>1000?'warn':'info','API latency',data);
      last=count;
    }
  },60000).unref();
  function observe(req,res) {
    const group=req.url.split(/[/?]/,4)[2];
    if (['events','health','healthz','readyz'].includes(group)) return;
    const start=clock();
    const method=['POST','GET','HEAD'].includes(req.method)?req.method:'OTHER';
    const span=tracer?.startSpan(method+' /api/'+(groups.has(group)?group:'other'),{kind:SpanKind.SERVER});
    function done() {
      res.off('finish',done);
      res.off('close',done);
      samples[count++%1024]=clock()-start;
      const status=res.writableFinished?res.statusCode:499;
      span?.setAttribute('http.response.status_code',status);
      if (status>=500 || status===499) span?.setStatus({code:SpanStatusCode.ERROR});
      span?.end();
    }
    res.once('finish',done);
    res.once('close',done);
  }
  return {observe,stats,async close(){clearInterval(timer); await provider?.shutdown();}};
}
module.exports = {monitor};
