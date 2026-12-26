export function mount({skeleton,Api,$,rs,fmtDate,esc,identify,busy,toast,route,current}, ...args) {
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
        (w.txns.length ? '<table class="t stack-sm"><caption class="sr">Wallet history</caption><thead><tr><th>Date</th><th>What happened</th><th style="text-align:right">Amount</th><th style="text-align:right">Balance</th></tr></thead><tbody>' +
          w.txns.map(function (t) {
            return '<tr><td class="muted small" style="white-space:nowrap">' + fmtDate(t.at) + '</td><td>' + (t.contractId ? '<a href="#c-' + t.contractId + '">' + esc(t.reason) + '</a>' : esc(t.reason)) + '</td>' +
              '<td class="num ' + (t.amount >= 0 ? 'pos' : 'neg') + '" style="text-align:right;white-space:nowrap">' + (t.amount >= 0 ? '+' : '−') + rs(Math.abs(t.amount)) + '</td><td class="num muted" style="text-align:right">' + rs(t.balance) + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="muted" style="padding:14px">No transactions yet.</p>') + '</div>';
      if ($('#topup')) $('#topup').onsubmit = function (e) {
        e.preventDefault();
        var amt = Number(e.target.amount.value);
        var form=e.target, btn=$('button',form), body={amount:amt};
        if (btn.disabled) return;
        identify(form,body);
        busy(btn,true);
        Api.call('POST', '/api/wallet/topup', body).then(function () { toast('Added ' + rs(amt)); route(); }).catch(function (er) { busy(btn,false); toast(er.message, true); });
      };
    }).catch(function (e) { if(!current()) return; $('#content').innerHTML = '<div class="err">' + esc(e.message) + '</div>'; });
  }
  return renderWallet(...args);
}
