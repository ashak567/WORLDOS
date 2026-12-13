import { chromium } from 'playwright';
import fs from 'node:fs/promises';
const out = new URL('../../.performance/', import.meta.url);
await fs.mkdir(out, {recursive:true});
const browser = await chromium.launch({channel:'chrome',headless:true,proxy:process.env.HTTPS_PROXY?{server:process.env.HTTPS_PROXY,bypass:'localhost,127.0.0.1'}:undefined,args:['--enable-precise-memory-info']});
const context=await browser.newContext({viewport:{width:1440,height:900},ignoreHTTPSErrors:true});
const page=await context.newPage();
const errors=[]; page.on('pageerror',e=>errors.push(e.message));
await page.addInitScript(()=>{
  performance.setResourceTimingBufferSize(20000);
  window.__profile={commits:0,fetches:[],longTasks:[],frames:[]};
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__={supportsFiber:true,inject:()=>1,onCommitFiberRoot:()=>window.__profile.commits++,onCommitFiberUnmount:()=>{}};
  new PerformanceObserver(list=>window.__profile.longTasks.push(...list.getEntries().map(e=>({start:e.startTime,duration:e.duration})))).observe({type:'longtask',buffered:true});
  Response.prototype.json=async function(){const start=performance.now(),body=await this.text(),t=performance.now();const data=JSON.parse(body);window.__profile.fetches.push({url:this.url.split('?')[0],bodyReadMs:t-start,parseMs:performance.now()-t,count:Array.isArray(data)?data.length:data?.vehicles?.length});return data;};
});
await page.goto(process.env.WORLDOS_URL||'https://worldos-two.vercel.app',{waitUntil:'domcontentloaded',timeout:60000});
await page.waitForTimeout(12000);
const result=await page.evaluate(()=>{
  const nodes=[...document.querySelectorAll('*')];
  for(const el of nodes){const k=Object.keys(el).find(k=>k.startsWith('__reactFiber'));if(!k)continue;let f=el[k];for(let n=0;f&&n<8;n++,f=f.return){let h=f.memoizedState;for(let i=0;h&&i<160;i++,h=h.next){if(h.memoizedState?.current?.scene?.globe){window.__viewer=h.memoizedState.current;window.__globeFiber=f;return {found:true,text:document.body.innerText.slice(0,2200),renderer:(()=>{const gl=window.__viewer.scene.context._gl;const ext=gl.getExtension('WEBGL_debug_renderer_info');return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER);})()};}}}}
  return {found:false,text:document.body.innerText.slice(0,3000)};
});
console.log(JSON.stringify(result));
if(!result.found){await browser.close();process.exit(1);}
const cdp=await context.newCDPSession(page);await cdp.send('Performance.enable');await cdp.send('HeapProfiler.enable');
await cdp.send('Profiler.enable');await cdp.send('Profiler.start');
const hardware=await browser.newBrowserCDPSession();const gpu=await hardware.send('SystemInfo.getInfo');
const report={url:page.url().split('?')[0],at:new Date().toISOString(),gpu:gpu.gpu,scenes:[],errors};
for(const quality of ['high','medium','low']){
  // Use the exact user profile callback from the current App fiber.
  await page.evaluate(q=>{const k=Object.keys(document.getElementById('root')).find(k=>k.startsWith('__reactContainer'));let root=document.getElementById('root')[k].stateNode.current;let queue=[root];while(queue.length){const f=queue.pop();if(f.memoizedProps?.onChangeQualityProfile){f.memoizedProps.onChangeQualityProfile(q);return;}if(f.child)queue.push(f.child);if(f.sibling)queue.push(f.sibling);}throw Error('quality callback missing');},quality);
  for(const [scene,height] of [['global',18000000],['regional',180000],['city',1500]]){
    await page.evaluate(h=>{const v=window.__viewer;v.camera.setView({destination:v.scene.globe.ellipsoid.cartographicToCartesian({longitude:24.94*Math.PI/180,latitude:60.17*Math.PI/180,height:h}),orientation:{heading:0,pitch:-Math.PI/2,roll:0}});v.scene.requestRender();},height);
    await page.waitForTimeout(2500);
    const before=await cdp.send('Performance.getMetrics');
    const sample=await page.evaluate(async()=>{
      const v=window.__viewer,p=window.__profile,start=performance.now(),commits=p.commits,longs=p.longTasks.length,parses=p.fetches.length;
      const frames=[],cpu=[],gpuMs=[],queries=[];let previous=performance.now(),t0=0,activeQuery;
      const gl=v.scene.context._gl, timer=gl.getExtension('EXT_disjoint_timer_query_webgl2');
      const pre=()=>{const now=performance.now();frames.push(now-previous);previous=now;t0=now;
        if(timer&&!gl.getQuery(timer.TIME_ELAPSED_EXT,gl.CURRENT_QUERY)){activeQuery=gl.createQuery();gl.beginQuery(timer.TIME_ELAPSED_EXT,activeQuery);}
      };const post=()=>{cpu.push(performance.now()-t0);if(activeQuery){gl.endQuery(timer.TIME_ELAPSED_EXT);queries.push(activeQuery);activeQuery=undefined;}
        while(queries.length&&gl.getQueryParameter(queries[0],gl.QUERY_RESULT_AVAILABLE)){const query=queries.shift();if(!gl.getParameter(timer.GPU_DISJOINT_EXT))gpuMs.push(gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6);gl.deleteQuery(query);}
      };
      v.scene.preRender.addEventListener(pre);v.scene.postRender.addEventListener(post);
      await new Promise(r=>setTimeout(r,6500));v.scene.preRender.removeEventListener(pre);v.scene.postRender.removeEventListener(post);queries.forEach(q=>gl.deleteQuery(q));
      frames.shift();const sorted=frames.toSorted((a,b)=>a-b),avg=a=>a.reduce((s,x)=>s+x,0)/Math.max(1,a.length);
      const primitives=[];for(let i=0;i<v.scene.primitives.length;i++){const x=v.scene.primitives.get(i);primitives.push({type:x.constructor.name,length:x.length,bytes:x.totalMemoryUsageInBytes});}
      const dataSources=[];for(let i=0;i<v.dataSources.length;i++){const x=v.dataSources.get(i);dataSources.push({name:x.name,entities:x.entities.values.length});}
      return {fps:1000/avg(frames),frameMs:avg(frames),p95FrameMs:sorted[Math.floor(sorted.length*.95)],cesiumCpuMs:avg(cpu),gpuTimerSupported:Boolean(timer),gpuRenderMs:gpuMs.length?avg(gpuMs):null,gpuSamples:gpuMs.length,commits:p.commits-commits,longTasks:p.longTasks.slice(longs),parse:p.fetches.slice(parses),heap:performance.memory?{used:performance.memory.usedJSHeapSize,total:performance.memory.totalJSHeapSize}:null,entities:v.entities.values.length,primitives,dataSources,commands:v.scene._frameState.commandList.length,textureCount:v.scene.context.textureCache.numberOfTextures,shaderCount:v.scene.context.shaderCache.numberOfShaders,resolutionScale:v.resolutionScale,canvas:[v.canvas.width,v.canvas.height],clouds:[...Array(v.scene.postProcessStages.length)].map((_,i)=>{const x=v.scene.postProcessStages.get(i);return {name:x.name,enabled:x.enabled,scale:x.textureScale,children:x.length?[...Array(x.length)].map((_,i)=>({name:x.get(i).name,scale:x.get(i).textureScale,ready:x.get(i).ready})):undefined};}),requests:performance.getEntriesByType('resource').filter(x=>x.startTime>start).map(x=>({url:x.name.split('?')[0],duration:x.duration,bytes:x.transferSize,decoded:x.decodedBodySize}))};
    });
    const after=await cdp.send('Performance.getMetrics');const a=Object.fromEntries(after.metrics.map(x=>[x.name,x.value])),b=Object.fromEntries(before.metrics.map(x=>[x.name,x.value]));
    report.scenes.push({quality,scene,...sample,jsMs:(a.ScriptDuration-b.ScriptDuration)*1000,taskMs:(a.TaskDuration-b.TaskDuration)*1000});
    console.log(JSON.stringify({quality,scene,fps:sample.fps,p95:sample.p95FrameMs,cpu:sample.cesiumCpuMs,entities:sample.entities}));
    if(quality==='high') await page.screenshot({path:new URL((process.env.LABEL||'baseline')+'-'+scene+'.png',out).pathname.replace(/^\/(\w:)/,'$1')});
    await fs.writeFile(new URL((process.env.LABEL||'baseline')+'.json',out),JSON.stringify(report,null,2));
  }
}
const profile=await cdp.send('Profiler.stop');await fs.writeFile(new URL((process.env.LABEL||'baseline')+'.cpuprofile',out),JSON.stringify(profile.profile));
await page.screenshot({path:new URL((process.env.LABEL||'baseline')+'.png',out).pathname.replace(/^\/(\w:)/,'$1')});
await browser.close();
