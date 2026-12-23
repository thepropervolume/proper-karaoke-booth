/** Actual notification components with a disposable same-origin singer fixture, no external traffic. */
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium } from 'playwright-core';
import { createServer } from 'vite';

const evidence = resolve('release/mobile-notification-inbox');
await mkdir(evidence, { recursive: true });
await writeFile(resolve(evidence, 'index.html'), '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="root"></div><script type="module" src="./fixture.tsx"></script></body></html>');
await writeFile(resolve(evidence, 'fixture.tsx'), `
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {setupIonicReact, IonIcon} from '@ionic/react';
import {chevronBackOutline, notificationsOutline} from 'ionicons/icons';
import '../../src/mobile/typography.css';
import '../../src/mobile/mobile.css';
import {SingerNotificationBadge, SingerNotificationCenter, SingerNotificationToast, useSingerInbox} from '../../src/mobile/SingerInbox';
setupIonicReact({mode:'ios'});
document.documentElement.dataset.mobileVibe = 'pink';
const ids = ['a','b','c','d'].map(c=>c.repeat(64));
const events = [
 {id:ids[0],kind:'offer-received',body:'Sam requested Blue Moon for you.',createdAt:Date.now()-60_000,
   actor:{name:'Sam',profileSlug:'p'.repeat(43),message:'requested Blue Moon for you.'}},
 {id:ids[1],kind:'offer-accepted',body:'Taylor accepted your request for Dancing Queen.',createdAt:Date.now()-120_000},
 {id:ids[2],kind:'dj-alert',body:'Our next round starts at 8 PM. Get your songs ready!',createdAt:Date.now()-180_000},
 {id:ids[3],kind:'offer-declined',body:'Jamie declined your request for Valerie.',createdAt:Date.now()-240_000}
];
function Demo(){
 const [owner,setOwner]=useState('e'.repeat(64)),[sample,setSample]=useState(events.slice(1)),[tab,setTab]=useState('Catalog');
 const [joined,setJoined]=useState(true),[signedIn,setSignedIn]=useState(true),[roomKey,setRoomKey]=useState('test-room:gen1');
 const roomNotice={id:'1'.repeat(64),kind:'dj-alert',body:'Room-only notice',createdAt:Date.now()};
 const newNotice={id:'2'.repeat(64),kind:'system',body:'A new room message',createdAt:Date.now()};
 const accountNotice={id:'3'.repeat(64),kind:'dj-alert',body:'Signed-in room notice',createdAt:Date.now()};
 const inbox=useSingerInbox({ownerKey:signedIn?owner:undefined,accountToken:signedIn?owner.slice(0,43):undefined,accountPresent:signedIn,joined,roomKey,
   snapshot:joined?{showId:'test-show',hostEpoch:'epoch',singerId:'singer-a',singerName:'Taylor',revision:2,catalog:[],catalogNextOffset:null,requests:[],singerInbox:sample}:null,enabled:true});
 Object.assign(window,{demo(){setSample(events);},newOwner(){setOwner('f'.repeat(64));setJoined(false);},oldOwner(){setOwner('e'.repeat(64));setJoined(true);},
   enterGuest(){setSignedIn(false);setJoined(false);setTab('Catalog');setRoomKey('anonymous:gen2');},
   joinGuest(){setJoined(true);setSample([roomNotice]);},
   signInWhileJoined(){setOwner('9'.repeat(64));setSignedIn(true);setSample([roomNotice,newNotice]);},
   leaveGuestRoom(){setJoined(false);},
   joinAsAccount(){setRoomKey('signed-in:gen3');setJoined(true);setSample([accountNotice]);},
   removeAccount(){inbox.clearDeletedAccount();}});
 return <main style={{minHeight:'100%',maxWidth:'32rem',margin:'0 auto',padding:'1rem'}}>
   <header className="singer-screen-heading"><h1>{tab}</h1>
    <button type="button" style={{position:'relative',marginInlineStart:'auto',width:48,height:48,border:'none',background:'transparent'}} onClick={()=>{inbox.dismissToast();setTab('Notifications')}} aria-label={'Notifications, '+inbox.unreadCount+' unread'}>
    <IonIcon icon={notificationsOutline} style={{fontSize:26}}/><SingerNotificationBadge count={inbox.unreadCount}/></button>
   </header>
   {tab==='Notifications'? <SingerNotificationCenter controller={inbox} onOpenQueue={()=>setTab('Queue')}
      onOpenProfile={(slug)=>{window.openedProfile=slug;}}/>:
    <><label htmlFor="query" className="singer-visually-hidden">Song or artist</label><input id="query" placeholder="Song or artist"/>
       <p className="mobile-quiet">The Friday Show (tpv-demo)</p></>}
   <SingerNotificationToast controller={inbox} onOpenNotifications={()=>setTab('Notifications')}
     onOpenProfile={(slug)=>{window.openedProfile=slug;}}/>
 </main>
}
createRoot(document.getElementById('root')!).render(<Demo/>);
`);
const server = await createServer({ configFile: false, root: resolve('.'), server: { host: '127.0.0.1', port: 0, strictPort: true } });
await server.listen();
const address = server.httpServer?.address();
assert.ok(address && typeof address !== 'string');
const base = 'http://127.0.0.1:' + address.port;
const browser = await chromium.launch({ executablePath: process.env.TPV_CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 });
const errors: string[] = [];
page.on('pageerror', error => errors.push(error.message));
await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
try {
  await page.goto(base + '/release/mobile-notification-inbox/index.html');
  await page.getByRole('button', {name:'Notifications, 3 unread'}).waitFor();
  await page.getByRole('button', {name:'Dismiss notification'}).click();
  await page.setViewportSize({width:320,height:700});
  await page.evaluate(() => (window as any).demo());
  await page.getByRole('button', {name:'View Notifications'}).waitFor();
  assert.equal(await page.getByRole('button', {name:'View Sam’s profile'}).count(),1);
  assert.equal(await page.locator('body').evaluate(element => element.scrollWidth <= innerWidth), true);
  await page.screenshot({path:resolve(evidence,'toast-320.png')});
  await page.getByRole('button', {name:'View Notifications'}).click();
  await page.setViewportSize({width:390,height:844});
  await page.getByText('4 unread notifications').waitFor();
  assert.equal(await page.getByRole('button', {name:/Mark as read/}).count(),4);
  assert.equal(await page.getByRole('button', {name:'View Sam’s profile'}).count(),1);
  assert.equal(await page.locator('.singer-inbox-list button button').count(),0);
  await page.screenshot({path:resolve(evidence,'inbox-390.png')});
  await page.getByRole('button', {name:'View Sam’s profile'}).click();
  assert.equal(await page.evaluate(()=>(window as any).openedProfile),'p'.repeat(43));
  await page.getByText('3 unread notifications').waitFor();
  await page.getByRole('button',{name:'Mark All Read'}).click();
  await page.getByText('You’re all caught up.').waitFor();
  await page.reload();
  await page.getByRole('button', {name:'Notifications, 0 unread'}).waitFor();
  await page.getByRole('button', {name:'Notifications, 0 unread'}).click();
  assert.equal(await page.getByText('requested Blue Moon for you.',{exact:false}).count(),1);
  await page.evaluate(()=>(window as any).newOwner());
  await page.getByText('No notifications yet').waitFor();
  assert.equal(await page.getByText('requested Blue Moon for you.',{exact:false}).count(),0);
  await page.evaluate(()=>(window as any).oldOwner());
  await page.getByText('requested Blue Moon for you.',{exact:false}).waitFor();
  assert.equal(await page.getByRole('button', {name:/Mark as read/}).count(),0);
  assert.deepEqual(errors,[]);
  // An independent fresh installation exercises the inline actor action in the toast.
  const toastPage = await browser.newPage({ viewport: { width: 320, height: 700 }, deviceScaleFactor: 1 });
  await toastPage.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  await toastPage.goto(base + '/release/mobile-notification-inbox/index.html');
  await toastPage.getByRole('button',{name:'Notifications, 3 unread'}).waitFor();
  await toastPage.getByRole('button',{name:'Dismiss notification'}).click();
  await toastPage.evaluate(()=>(window as any).demo());
  await toastPage.getByRole('button',{name:'View Sam’s profile'}).click();
  assert.equal(await toastPage.evaluate(()=>(window as any).openedProfile),'p'.repeat(43));
  await toastPage.getByRole('button',{name:'Dismiss notification'}).waitFor({state:'hidden'});
  await toastPage.getByRole('button',{name:'Notifications, 3 unread'}).waitFor();
  await toastPage.close();
  const guestPage = await browser.newPage({ viewport: { width: 390, height: 844 } });
  guestPage.on('pageerror', error => errors.push(error.message));
  await guestPage.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
  await guestPage.goto(base + '/release/mobile-notification-inbox/index.html');
  await guestPage.getByRole('button',{name:'Notifications, 3 unread'}).waitFor();
  await guestPage.evaluate(()=>(window as any).enterGuest());
  await guestPage.getByRole('button',{name:'Notifications, 0 unread'}).waitFor();
  await guestPage.evaluate(()=>(window as any).joinGuest());
  await guestPage.getByRole('button',{name:'Notifications, 1 unread'}).waitFor();
  await guestPage.evaluate(()=>(window as any).signInWhileJoined());
  await guestPage.getByRole('button',{name:'Notifications, 2 unread'}).waitFor();
  await guestPage.getByRole('button',{name:'Notifications, 2 unread'}).click();
  await guestPage.getByText('Room notifications are available on this device.').waitFor();
  await guestPage.getByText('Room-only notice', {exact:true}).waitFor();
  await guestPage.getByText('A new room message', {exact:true}).waitFor();
  await guestPage.screenshot({path:resolve(evidence,'room-scoped-inbox-after-sign-in-390.png')});
  await guestPage.evaluate(()=>(window as any).leaveGuestRoom());
  await guestPage.getByText('No notifications yet',{exact:true}).waitFor();
  await guestPage.evaluate(()=>(window as any).joinAsAccount());
  await guestPage.locator('.singer-inbox-list').getByText('Signed-in room notice',{exact:true}).waitFor();
  assert.equal(await guestPage.getByText('Room-only notice',{exact:true}).count(),0);
  assert.equal(await guestPage.getByText('A new room message',{exact:true}).count(),0);
  const accountStorageKey = await guestPage.evaluate(async () => {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('account:' + '9'.repeat(64)));
    return 'tpv-singer-inbox-v1:' + [...new Uint8Array(digest)].map(byte => byte.toString(16).padStart(2,'0')).join('');
  });
  assert.ok(await guestPage.evaluate(key => localStorage.getItem(key), accountStorageKey));
  await guestPage.evaluate(()=>(window as any).enterGuest());
  await guestPage.getByRole('button',{name:'Notifications, 0 unread'}).waitFor();
  await guestPage.evaluate(()=>(window as any).joinGuest());
  await guestPage.getByRole('button',{name:'Notifications, 2 unread'}).waitFor();
  await guestPage.evaluate(()=>(window as any).signInWhileJoined());
  await guestPage.getByRole('button',{name:'Notifications, 2 unread'}).click();
  await guestPage.getByText('Room notifications are available on this device.').waitFor();
  await guestPage.evaluate(()=>(window as any).removeAccount());
  await guestPage.waitForFunction(key => localStorage.getItem(key) === null, accountStorageKey);
  await guestPage.getByText('No notifications yet',{exact:true}).waitFor();
  assert.deepEqual(errors, []);
  await guestPage.close();
  console.log('PASS 320x700 toast, 390x844 inbox, badge/read persistence, account switch and return, room-scoped guest sign-in and clean account rejoin, no page errors.');
} finally { await browser.close(); await server.close(); }
