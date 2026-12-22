/** Actual desktop alert dialog rendered with the app's styles and a disposable host bridge. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';
const evidence=resolve('release/desktop-dj-direct-alert');
await mkdir(evidence,{recursive:true});
await writeFile(resolve(evidence,'index.html'),'<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="./fixture.tsx"></script></body></html>');
await writeFile(resolve(evidence,'fixture.tsx'),`
import React from 'react';
import {createRoot} from 'react-dom/client';
import '@fontsource/nunito-sans/400.css';
import '@fontsource/nunito-sans/700.css';
import '@fontsource/nunito-sans/800.css';
import '../../src/styles/main.scss';
import '../../src/styles/settings.scss';
import '../../src/styles/tooltip.scss';
import {DjDirectAlertButton} from '../../src/renderer/DjDirectAlerts';
import {Icon} from '../../src/renderer/Icon';
const sent: unknown[]=[];
Object.assign(window,{sent});
const bridge={recipients:async()=>[{singerId:'demo-singer-1',name:'Taylor',roomLabel:'LAN'},{singerId:'demo-singer-2',name:'Taylor',roomLabel:'Internet'}],
 send:async(input:any)=>{sent.push(input);if(sent.length===1)throw new Error('Temporary network interruption. Try again.');return {recipients:input.target?1:2}}};
createRoot(document.getElementById('root')!).render(<div className="app"><header className="topbar"><div className="topbar__identity"><h1>Friday Night Karaoke</h1></div><div className="topbar__status">Player ready</div><div className="topbar__actions"><DjDirectAlertButton bridge={bridge}/><button className="icon-button" aria-label="Preferences"><Icon name="settings"/></button></div></header></div>);
`);
const server=await createServer({configFile:false,root:resolve('.'),server:{host:'127.0.0.1',port:0,strictPort:true}});
await server.listen();
const address=server.httpServer?.address(); assert.ok(address&&typeof address!=='string');
const base='http://127.0.0.1:'+address.port;
const browser=await chromium.launch({executablePath:process.env.TPV_CHROME??'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{
 const page=await browser.newPage({viewport:{width:1000,height:700},deviceScaleFactor:1});
 const errors:string[]=[];page.on('pageerror',err=>errors.push(err.message));
 await page.route('**/*',route=>route.request().url().startsWith(base+'/')?route.continue():route.abort());
 await page.goto(base+'/release/desktop-dj-direct-alert/index.html');
 await page.getByRole('button',{name:'DJ Direct Alerts'}).click();
 await page.getByRole('option',{name:'Taylor · LAN'}).waitFor({state:'attached'});
 await page.getByRole('option',{name:'Taylor · Internet'}).waitFor({state:'attached'});
 await page.getByLabel('Message').fill('Our next round starts at 8 PM. Get your songs ready!');
 await page.screenshot({path:resolve(evidence,'all-night-1000.png')});
 await page.getByRole('button',{name:'Send Alert'}).click();
 await page.getByRole('alert').waitFor();
 await page.getByRole('button',{name:'Send Alert'}).click();
 await page.getByText('Alert saved for 2 room recipients.').waitFor();
 const sent=await page.evaluate(()=> (window as any).sent);
 assert.equal(sent.length,2);assert.equal(sent[0].commandId,sent[1].commandId);assert.equal(sent[0].target,null);
 await page.getByRole('button',{name:'Close'}).click();
 await page.evaluate(()=>document.documentElement.dataset.theme='day');
 await page.setViewportSize({width:780,height:600});
 await page.getByRole('button',{name:'DJ Direct Alerts'}).click();
 await page.getByLabel('Send to').selectOption('demo-singer-1');
 await page.getByLabel('Message').fill('Taylor, your next song is ready.');
 await page.screenshot({path:resolve(evidence,'individual-day-780.png')});
 await page.getByRole('button',{name:'Send Alert'}).click();
 await page.getByText('Alert saved for 1 room recipient.').waitFor();
 assert.equal(await page.evaluate(()=> (window as any).sent[2].target),'demo-singer-1');
 assert.deepEqual(errors,[]);console.log('PASS all/individual alert, recoverable failure keeps same receipt key, Day/Night actual dialog screenshots.');
}finally{await browser.close();await server.close();}
