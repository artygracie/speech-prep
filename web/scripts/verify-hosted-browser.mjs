import {chromium,expect} from '@playwright/test';
import {readFileSync,writeFileSync} from 'node:fs';
const s=JSON.parse(readFileSync('/tmp/speechprep-release-test.json','utf8'));
const b=await chromium.launch();const c=await b.newContext();await c.addCookies(s.cookies.map(x=>({name:x.name,value:x.value,url:s.base,httpOnly:false,secure:true,sameSite:'Lax'})));
await c.addInitScript(()=>{
 let startAudio;
 Object.defineProperty(Object.getPrototypeOf(navigator.mediaDevices),'getUserMedia',{value:async()=>{
  const ctx=new AudioContext(),destination=ctx.createMediaStreamDestination(),source=ctx.createBufferSource();
  source.buffer=await ctx.decodeAudioData(await (await fetch('/demo/example.mp3')).arrayBuffer());source.connect(destination);
  startAudio=()=>{void ctx.resume();source.start();};return destination.stream;
 }});
 const original=MediaRecorder.prototype.start;
 MediaRecorder.prototype.start=function(...args){original.apply(this,args);if(startAudio){startAudio();startAudio=null;}};
});
const p=await c.newPage();
try {
 await p.goto(`${s.base}/app/speeches/${s.speechId}/sessions/${s.sessionId}`);
 await p.getByRole('link',{name:/Practice this section/}).click();await p.waitForURL(/\/record\?/);
 if(await p.getByRole('button',{name:/Got it/}).isVisible())await p.getByRole('button',{name:/Got it/}).click();
 console.log('Recorder buttons:',await p.getByRole('button').allTextContents());
 await p.screenshot({path:'../docs/verification/hosted-recorder.png',fullPage:true});
 const start=p.getByRole('button',{name:/^Start/}).first();await start.click();
 await expect(p.getByRole('button',{name:/^Stop$/}).first()).toBeVisible({timeout:15000});
 console.log('Native recorder started with the public synthesized fixture.');
 await p.waitForTimeout(19000);
 await p.getByRole('button',{name:/^Stop$/}).first().click();
 await p.waitForURL(/\/sessions\//,{timeout:60000});
 await expect(p.getByText('Compared with your last attempt',{exact:true})).toBeVisible({timeout:45000});
 await expect(p.getByText('Finishing the coaching note',{exact:false})).toBeHidden({timeout:45000});
 const audio=p.getByLabel('Rehearsal recording');
 await expect.poll(()=>audio.evaluate(a=>a.readyState),{timeout:20000}).toBeGreaterThan(0);
 await p.getByRole('button',{name:/Hear this moment/}).click();
 await expect.poll(()=>audio.evaluate(a=>a.currentTime)).toBeGreaterThan(9);
 await p.screenshot({path:'../docs/verification/hosted-browser-retry.png',fullPage:true});
 console.log('Hosted record/upload/finalize/report/comparison passed:',p.url());
 writeFileSync('../docs/verification/hosted-browser.json',JSON.stringify({at:new Date().toISOString(),recordingToReport:true,comparisonVisible:true,playbackVerified:true,fixture:'synthesized public demo through native MediaRecorder',browser:'Chromium',sessionPath:new URL(p.url()).pathname},null,2));
} finally {await b.close();}
