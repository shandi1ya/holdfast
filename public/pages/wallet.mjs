export function mount({navigation,pageError,skeleton,Api,$,rs,fmtDate,esc,identify,busy,toast,route,current}, ...args) {
  /* ---------------- wallet ---------------- */
  function renderWallet() {
    skeleton();
    Api.call('GET', '/api/wallet').then(function (w) {
      if(!current()) return;
      $('#content').innerHTML = '<h1>Wallet</h1>' +
        '<div class="top-grid"><div class="panel"><div class="muted small">Available balance</div><div class="balance">' + rs(w.balance) + '</div>' +
        '<p class="small muted" style="margin:10px 0 0;max-width:60ch">' + (w.practiceMoney ? 'This is practice money. No real money moves yet. When payments launch, a licensed escrow partner will hold the money, not Holdfast.' : 'Card and bank payments are being connected. Until then, balances here can\'t be topped up or withdrawn.') + '</p></div>' +
        (w.practiceMoney ? '<div class="panel"><form id="topup"><label for="tu">Add practice money</label><div class="row" style="flex-wrap:nowrap"><div class="unit" style="flex:1"><input id="tu" name="amount" type="number" min="1" placeholder="5000"><span>₹</span></div><button class="btn primary">Add</button></div></form></div>' : '<div class="panel"><h3>Payments</h3><p class="small muted" style="margin:6px 0 0">Adding and withdrawing money will appear here once the payment partner is live.</p></div>') + '</div>' +
        '<div class="sec"><h2>History</h2></div><div class="panel" style="padding:4px 8px">' +
        '<div id="history"></div></div>';
      function fullHistory() {
        $('#history').innerHTML=w.txns.length ? '<table class="t stack-sm"><caption class="sr">Wallet history</caption><thead><tr><th>Date</th><th>What happened</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance</th></tr></thead><tbody>' +
          w.txns.map(function (t) {
            return '<tr><td class="muted small" style="white-space:nowrap">' + fmtDate(t.at) + '</td><td>' + (t.contractId ? '<a href="#c-' + esc(t.contractId) + '">' + esc(t.reason) + '</a>' : esc(t.reason)) + '</td>' +
              '<td class="num ' + (t.amount >= 0 ? 'pos' : 'neg') + '" style="text-align:right;white-space:nowrap">' + (t.amount >= 0 ? '+' : '−') + rs(Math.abs(t.amount)) + '</td><td class="num muted" style="text-align:right">' + rs(t.balance) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="muted" style="padding:14px">No transactions yet.</p>';
      }
      const state=navigation.wallet;
      if (w.txns.length<=40 || state.all) fullHistory();
      else {
        $('#history').innerHTML='<button class="btn sm" data-all>Show all '+w.txns.length+' transactions</button>'+
          '<div class="transactions" role="list" tabindex="0" aria-label="Wallet history"></div>';
        const box=$('.transactions');
        // Keep a small buffer on both sides. Full table mode supports find, print and keyboard traversal.
        const height=112;
        let first=-1;
        function paint() {
          const start=Math.max(0,Math.floor(box.scrollTop/height)-4);
          if (start===first) return;
          first=start;
          const end=Math.min(w.txns.length,start+Math.ceil(box.clientHeight/height)+9);
          box.style.setProperty('--space-before',start*height+'px');
          box.style.setProperty('--space-after',(w.txns.length-end)*height+'px');
          const focused=box.querySelector('a:focus')?.closest('[role=listitem]')?.getAttribute('aria-posinset');
          box.innerHTML=w.txns.slice(start,end).map((t,i)=>{
            const label=esc(t.reason);
            const why=t.contractId?'<a href="#c-'+esc(t.contractId)+'">'+label+'</a>':label;
            return '<div class="transaction" style="height:'+height+'px" role="listitem" aria-posinset="'+(start+i+1)+'" aria-setsize="'+w.txns.length+'">'+
              '<span class="small muted">'+fmtDate(t.at)+'</span><div title="'+label+'">'+why+'</div>'+
              '<span class="num">'+(t.amount>=0?'+':'−')+rs(Math.abs(t.amount))+'</span> · Balance '+rs(t.balance)+'</div>';
          }).join('');
          if (focused) (box.querySelector('[aria-posinset="'+focused+'"] a') || box).focus({preventScroll:true});
        }
        paint();
        box.scrollTop=state.offset;
        box.onscroll=()=>{ state.offset=box.scrollTop; paint(); };
        paint();
        $('[data-all]').onclick=()=>{
          state.all=true;
          fullHistory();
          const table=$('#history table');
          table.tabIndex=-1;
          table.focus();
        };
      }
      if ($('#topup')) $('#topup').onsubmit = function (e) {
        e.preventDefault();
        var amt = Number(e.target.amount.value);
        var form=e.target, btn=$('button',form), body={amount:amt};
        if (btn.disabled) return;
        identify(form,body);
        busy(btn,true);
        Api.call('POST', '/api/wallet/topup', body).then(function () { toast('Added ' + rs(amt)); route(); }).catch(function (er) { busy(btn,false); toast(er.message, true); });
      };
    }).catch(function (e) { if(!current()) return; pageError(e); });
  }
  return renderWallet(...args);
}
