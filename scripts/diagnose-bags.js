import { AccountStore } from '../src/accounts.js';
import { findProfilePages, evaluatePage } from '../src/chrome.js';
import { bagExpression } from '../src/bags.js';
const store = await new AccountStore('./data').load();
for (const account of store.accounts) {
  const pages = await findProfilePages(store.profile(account), account.browser);
  console.log(JSON.stringify({name: account.gameNickname, pages: pages.length}));
  for (const page of pages) {
    console.log('inspect', JSON.stringify(await evaluatePage(page, bagExpression('inspect', [], account.inventoryRules?.[account.inventoryMode]), {awaitPromise:true})));
    console.log('controls', JSON.stringify(await evaluatePage(page, `(() => {
      const f=[...document.querySelectorAll('iframe')].find(f=>{try{return new URL(f.src,location.href).pathname==='/jogo/jogo.html'}catch{return false}});
      const w=f?.contentWindow, g=w?.RI?.jogo, r=w?.RI, d=f?.contentDocument;
      return {origin:location.origin,path:location.pathname,game:!!g,cmd:typeof g?.cmd, paused:g?.parado,
       rawBags:g?.e?.bags?.length, viewBags:g?.v?.bags?.fila?.length, rawSpace:g?.e?.bolsa?.length,
       viewSpace:g?.v?.bolsa?.length, bagView:g?.v?.bags && {full:g.v.bags.cheia,blocked:g.v.bags.bag_esperando},
       abrirKeys:Object.keys(r?.abrir||{}), watcher:g?.ui?.achado ? true:false,
       controls:[...(d?.querySelectorAll('[data-k*="abrir"]')||[])].slice(0,30).map(e=>({key:e.getAttribute('data-k'),disabled:e.disabled}))};
    })()`)));
  }
}
