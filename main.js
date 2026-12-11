// main.js ── 1次関数の式マスター
'use strict';

/* ===== 採点（DOM に触らない。回帰テスト regress/adapters/1ji-shiki.cjs からも呼ぶ） =====
   部品 GraderCore（grader-core.js）で判定する。問題文はどれも「…式を求めなさい」なので左右入れ替えは○。
   アプリ側で足す決まり:
   - y= の無い式（-2x+3 だけ）は ×「『y =』から書いて、式で表そう」
   - 1x・-1x は ×「式は合っています。1x は x と書こう」
   - 空欄・空の枠（\placeholder）は採点しない（status 'empty'。画面で書き直しを促す） */
const SHIKI_MESSAGES = {
  noEquals: '『y =』から書いて、式で表そう',
  oneCoef: '式は合っています。1x は x と書こう',
  unit: '単位は付けずに、式だけを書こう',
  emptySlot: '空いている枠（□）があるよ。数を入れてから決定しよう',
  empty: '式を入力してね！'
};
// 係数の 1 を書いた x（1x・-1x・1.0x・1·x・x·1・(-1)x）があるか。正規化した式（GraderCore.normalize の s）を見る。
// 11x・0.1x・1.05x・\frac{1}{2}x は含めない。値が正しいときだけ使う（未約分の \frac{2}{1}x などは部品が先に×にする）
function hasOneCoef(s) {
  s = String(s || '');
  return /(^|[^0-9.])1(?:\.0+)?\*?x/.test(s)          // 1x・1.0x・1*x（-1x もここ）
    || /x\*1(?:\.0+)?(?![0-9.])/.test(s)              // x*1
    || /[({]\s*[-+]?1(?:\.0+)?\s*[)}]\*?x/.test(s)    // (-1)x・(1)x・{1}x
    || /x\*[({]\s*[-+]?1(?:\.0+)?\s*[)}]/.test(s);   // x*(-1)
}
// 式の終わりに単位（円・cm・g・℃ など）を付けたか
const UNIT_TAIL = /(\\(?:text|mathrm|operatorname)\{[^{}]*\}|円|個|分|度|kg|km|mm|cm|m|g|L|\u2103|\u00B0C?|\^\{?\\(?:circ|degree)\}?C?|\\degree(?:\s*C)?)\s*$/; // ° は \degree・^{\degree}・{}^{\degree}・° のどれでも
function hasUnitTail(raw) {
  const s = String(raw || '').replace(/[\uFF01-\uFF5E]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
  return UNIT_TAIL.test(s);
}
// 中身の無い枠：空の {}（\frac{}{}・y={}x など。MathLive が \placeholder を出さずに返すことがある）、□（\square）。
// {}^{\degree} のような「添字の土台」の {} は枠ではないので除く
function hasEmptyFracBox(raw) {
  const s = String(raw || '');
  return /\{\s*\}(?!\s*[\^_])/.test(s) || /\\square(?![A-Za-z])|\u25A1/.test(s);
}
function gradeAnswer(q, raws) {
  const raw = raws && raws.length ? raws[0] : '';
  // 空の枠が残っている（分数の枠だけ出した場合も）→ 枠のことを言って書き直し。何も無い → 入力を促す
  if (GraderCore.hasEmptySlot(raw) || hasEmptyFracBox(raw)) return { status: 'empty', reason: 'emptySlot' };
  if (GraderCore.isBlank(raw)) return { status: 'empty', reason: 'empty' };
  const n = GraderCore.normalize(raw);
  if (n.s != null && n.s.indexOf('=') < 0) return { status: 'wrong', reason: 'noEquals' };
  const r = GraderCore.gradeEquation(raw, q.answerLatex, { mode: 'solved', vars: ['x', 'y'], allowSwap: true });
  if (r.status === 'correct' && hasOneCoef(n.s)) return { status: 'wrong', reason: 'oneCoef', swapped: r.swapped };
  if (r.status !== 'correct' && hasUnitTail(raw)) return { status: 'wrong', reason: 'unit' };
  return r;
}
function gradeMessage(r) {
  if (!r) return '';
  if (Object.prototype.hasOwnProperty.call(SHIKI_MESSAGES, r.reason)) return SHIKI_MESSAGES[r.reason];
  return GraderCore.message(r);
}

(function(){

/* ===== localStorage ===== */
const STORE_KEY = 'oniripi_shiki_v1';
const mem = {};
const store = {
  get(k){ try{ return localStorage.getItem(k); }catch(e){ return mem[k]??null; } },
  set(k,v){ try{ localStorage.setItem(k,v); }catch(e){ mem[k]=v; } },
  del(k){ try{ localStorage.removeItem(k); }catch(e){ delete mem[k]; } }
};
function loadData(){ try{ return JSON.parse(store.get(STORE_KEY))||{high:0,history:[]}; }catch(e){ return {high:0,history:[]}; } }
function saveData(d){ store.set(STORE_KEY, JSON.stringify(d)); }

/* ===== 状態 ===== */
let level=1, session=[], idx=0, score=0, hintStep=0, locked=false, results=[];
let fields=[];
let lastFocused=null;
const QN = 5;

/* ===== DOM ===== */
const $ = id=>document.getElementById(id);
const screens = { start:$('screen-start'), quiz:$('screen-quiz'), result:$('screen-result') };
function show(name){ Object.values(screens).forEach(s=>s.classList.remove('active')); screens[name].classList.add('active'); }
function typeset(el){ if(window.MathJax&&MathJax.typesetPromise) MathJax.typesetPromise(el?[el]:undefined).catch(()=>{}); }

/* ===== レベル選択 ===== */
document.querySelectorAll('.level-btn').forEach(btn=>{
  btn.onclick=()=>{ document.querySelectorAll('.level-btn').forEach(b=>b.classList.remove('active')); btn.classList.add('active'); level=+btn.dataset.level; };
});

/* ===== 履歴 ===== */
function renderHome(){
  const d=loadData();
  $('high-score').textContent=d.high||0;
  const list=$('history-list');
  if(!d.history||!d.history.length){ list.innerHTML='<p class="no-history">まだ記録がないよ！</p>'; return; }
  list.innerHTML=d.history.slice(-20).reverse().map(h=>{
    const pass=h.score>=Math.ceil(h.total*0.8);
    return `<div class="history-item"><span>${h.date} <small>Lv.${h.level}</small></span><span class="${pass?'pass':'fail'}">${h.score}/${h.total} ${pass?'合格':' '}</span></div>`;
  }).join('');
}

// 欄にカーソルを戻す。締め切り→解除のあと MathLive 0.98.4 の focus() が効かないことがあるので、
// 効かなかったときは欄の中の入力の受け口（keyboard-sink）に直接フォーカスする
function focusField(mf) {
  if (!mf) return;
  try { mf.focus(); } catch (e) {}
  if (document.activeElement !== mf) {
    const sink = mf.shadowRoot && mf.shadowRoot.querySelector('.ML__keyboard-sink');
    if (sink) { try { sink.focus(); } catch (e) {} }
  }
}
// 欄の Enter（物理キーボードの keydown は部品が受ける）と、仮想キーボードの ⏎ をまとめて1つの処理にする。
// MathLive 0.98.4 の仮想キーボードの ⏎ は keydown を出さず、beforeinput（inputType 'insertLineBreak'）だけが届く。
// 物理キーボードの Enter では beforeinput は届かないが、念のため 350ms 以内の2回目は受けない（二重採点よけ）。
function bindFieldEnter(mf, fn) {
  let last = 0;
  const run = () => { const t = Date.now(); if (t - last < 350) return; last = t; fn(); };
  GraderCore.setupMathField(mf, { onEnter: run });
  mf.addEventListener('beforeinput', e => { if (e.inputType === 'insertLineBreak') { e.preventDefault(); run(); } });
}
// 締め切ったら仮想キーボードを閉じる（「次へ」を隠さないように）
function closeVirtualKeyboard(mf) {
  try { if (window.mathVirtualKeyboard) window.mathVirtualKeyboard.hide(); } catch (e) {}
  try { if (mf) mf.blur(); } catch (e) {}
}

/* ===== 入力欄（1本だけ作り、問題ごとに中身を消して使い回す。Enter の設定は1回だけ） ===== */
const INPUT_NOTE='※「y =」から式を全部入力してね（分数は <span class="kbd">\\(\\frac{a}{b}\\)</span> ボタン。分数は約分して書こう。全角でも大丈夫）';
let answerField=null;
function ensureField(){
  if(answerField) return answerField;
  const row=$('answer-row'); row.innerHTML='';
  const wrap=document.createElement('span'); wrap.className='mf-inline eq-mode';
  const mf=document.createElement('math-field');
  mf.setAttribute('aria-label','1次関数の式');
  wrap.appendChild(mf); row.appendChild(wrap);
  mf.addEventListener('focus',()=>{ lastFocused=mf; });
  bindFieldEnter(mf,()=>{ if(locked) goNext(); else submit(); });
  answerField=mf;
  return mf;
}
function buildFields(q){
  const mf=ensureField();
  try{ mf.value=''; }catch(_){}
  setFieldLocked(mf,false);
  fields=[mf]; lastFocused=mf;
  clearTimeout(noteTimer);
  const note=document.querySelector('.input-note');
  note.innerHTML=INPUT_NOTE; note.style.color='';
  delete note.dataset.orig;
  typeset(note);
}
// 採点後・ギブアップ後は欄を書き換えられないようにする
function setFieldLocked(mf,on){
  if(!mf) return;
  try{ mf.readOnly=on; }catch(_){}
  if(on) mf.setAttribute('read-only',''); else mf.removeAttribute('read-only');
}
function getVal(mf){ return mf.getValue?mf.getValue('latex'):mf.value; }

/* ===== ヘルパーキー ===== */
document.querySelector('.helper-keys').addEventListener('click',e=>{
  const b=e.target.closest('.hkey'); if(!b||locked) return;
  const f=lastFocused||fields[0]; if(!f) return;
  if(b.dataset.cmd==='frac'){ try{ f.executeCommand(['insert','\\frac{#0}{#?}']); }catch(_){ try{ f.insert('\\frac{#0}{#?}'); }catch(__){} } }
  else if(b.dataset.cmd==='minus'){ try{ f.insert('-'); }catch(_){} }
  else if(b.dataset.cmd==='clear'){ f.value=''; }
  f.focus();
});

/* ===== ゲーム進行 ===== */
function startGame(reuse){
  if(!reuse) session=generateSession(level,QN);
  idx=0; score=0; results=[];
  $('level-tag').textContent='Lv.'+level;
  show('quiz'); loadQuestion();
}
function loadQuestion(){
  locked=false; hintStep=0;
  const q=session[idx];
  $('q-counter').textContent=`Q ${idx+1} / ${session.length}`;
  $('progress-fill').style.width=(idx/session.length*100)+'%';
  $('score-display').textContent=score+'点';
  $('question-label').innerHTML=q.label;
  $('question-display').innerHTML=q.display||'';
  $('question-extra').innerHTML=q.extra||'';
  $('feedback-box').className='feedback-box hidden';
  resetHints();
  $('hint-btn').classList.remove('hidden'); $('hint-btn').textContent='💡 ヒント'; $('hint-btn').disabled=false;
  $('submit-btn').classList.remove('hidden'); $('submit-btn').disabled=false;
  $('next-btn').classList.add('hidden');
  buildFields(q);
  setTimeout(()=>focusField(fields[0]),60);
  // メモは問題切替で消去＋クイズ画面表示後にcanvas解像度を取り直す
  setTimeout(()=>{ try{ if(window.clearMemo) window.clearMemo(); }catch(_){} },80);
  typeset(screens.quiz);
}

function submit(){
  if(locked) return;
  const q=session[idx];
  const val=getVal(fields[0]);
  const r=gradeAnswer(q,[val]);
  // 空欄・空の枠は採点しない（締め切らずに書き直しを促す）
  if(r.status==='empty'){ flashNote(gradeMessage(r)); return; }
  finishQuestion(r,[val]);
}
let noteTimer;
function flashNote(msg){
  const note=document.querySelector('.input-note');
  note.textContent=msg; note.style.color='var(--ng)';
  clearTimeout(noteTimer); noteTimer=setTimeout(()=>{ note.innerHTML=INPUT_NOTE; note.style.color=''; typeset(note); },1800);
}
function escapeHtml(v){ return String(v).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
// 生徒の入力（MathLive の LaTeX）を MathJax で出せる形にする。値は読み替えず、入力のまま見せる
function displayLatex(raw){
  return String(raw||'')
    .replace(/[\uFF01-\uFF5E]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)) // 全角は半角にそろえて見せる
    .replace(/[\u2212\u30FC\uFF70\u2010-\u2015]/g,'-')
    .replace(/\\mleft/g,'\\left').replace(/\\mright/g,'\\right')
    .replace(/(?:\{\s*\})?\^\{?\\degree\}?|\\degree(?![A-Za-z])/g, '^{\\circ}') // ° は MathJax が知る ^{\circ} で見せる
    .replace(/\\placeholder(?:\[[^\]]*\])?\{[^{}]*\}/g,'\\square')
    .replace(/(?<![0-9.])([0-9]+)\/([0-9]+)(?![0-9.])/g,'\\frac{$1}{$2}') // 1/2 は縦分数で見せる（採点では部品が同じ値として読む）
    .replace(/\\differentialD/g,'d').replace(/\\exponentialE/g,'e').replace(/\\imaginaryI/g,'i');
}
function userEqLatex(q,userVals){ return escapeHtml(displayLatex((userVals&&userVals[0])||'')); }
const MARK_HEAD={ correct:'⭕ 正解！', negDenominator:'🔺 おしい！（0点）' };

// 「決定」の連打で、同じ位置に出る「次へ」まで押してしまわないよう、締め切った直後の少しの間はクリックを受けない
const NEXT_GUARD_MS=400;
let nextReadyAt=0;
function finishQuestion(r,userVals,gaveUp){
  locked=true;
  nextReadyAt=Date.now()+NEXT_GUARD_MS;
  setFieldLocked(fields[0],true);
  closeVirtualKeyboard(fields[0]);
  const q=session[idx];
  const ok=!gaveUp&&r&&r.status==='correct';
  const tri=!gaveUp&&r&&r.status==='negDenominator';
  if(ok) score+=20;
  $('score-display').textContent=score+'点';
  results.push({ q, userVals, ok, status: gaveUp?'gaveUp':r.status });
  const fb=$('feedback-box');
  fb.className='feedback-box '+(ok?'ok':tri?'tri':'ng');
  if(ok){ fb.innerHTML='<div class="fb-row" style="font-weight:700;font-size:2.2vh">⭕ 正解！</div>'; }
  else{
    const msg=gaveUp?'':gradeMessage(r);
    const head=gaveUp?'🏳️ ギブアップ':(tri?MARK_HEAD.negDenominator:'❌ ざんねん…');
    const mine=userVals&&userVals[0]&&String(userVals[0]).trim()?`\\(${userEqLatex(q,userVals)}\\)`:'（なし）';
    fb.innerHTML=`<div class="fb-row" style="font-weight:700;font-size:2.2vh">${head}</div>
      ${msg?`<div class="fb-row fb-msg">${escapeHtml(msg)}</div>`:''}
      <div class="fb-row"><span class="fb-label">あなたの解答：</span> ${mine}</div>
      <div class="fb-row"><span class="fb-label">正しい答え：</span> \\(${q.answerLatex}\\)</div>
      <div class="fb-row"><span class="fb-label">解き方：</span> ${q.solution}</div>`;
  }
  fb.classList.remove('hidden');
  $('submit-btn').classList.add('hidden'); $('hint-btn').classList.add('hidden');
  $('next-btn').classList.remove('hidden');
  // 次の Enter は「次へ」が受ける（ギブアップ後も同じ）
  setTimeout(()=>{ try{ $('next-btn').focus(); }catch(_){} },0);
  typeset(fb);
  if(ok) try{ confetti({particleCount:60,spread:55,origin:{y:.7}}); }catch(_){}
}

/* ヒント（積み重ね式・右カラム固定） */
const HINT_PLACEHOLDER='<div class="hint-placeholder">💡 ヒントを押すと、ここに順番に出るよ</div>';
function resetHints(){
  const box=$('hint-text');
  // 右カラムは最初から表示（空でもプレースホルダーで埋める）
  box.className='hint-text';
  box.innerHTML=HINT_PLACEHOLDER;
}
// ヒントを下に追記する（answer=最後の答えブロック）
function appendHint(html,stepNo,isAnswer){
  const box=$('hint-text');
  box.classList.remove('hidden');
  // 最初のヒントが出たらプレースホルダーを消す
  const ph=box.querySelector('.hint-placeholder');
  if(ph) ph.remove();
  const block=document.createElement('div');
  block.className='hint-step'+(isAnswer?' hint-step--answer':'');
  const label=isAnswer?'答え':('ステップ'+stepNo);
  block.innerHTML='<span class="hint-step-no">'+label+'</span>'
    +'<span class="hint-step-body">'+html+'</span>';
  box.appendChild(block);
  typeset(box);
  box.scrollTop=box.scrollHeight;
}
$('hint-btn').onclick=async()=>{
  if(locked) return;
  const q=session[idx];
  if(hintStep>=q.hints.length-1){
    if(!(await showConfirm({title:'答えを見る？',message:'次のヒントは答えだよ！見ると不正解（ギブアップ）になります。',okText:'見る',danger:true}))) return;
    if(locked) return;
    appendHint(q.hints[q.hints.length-1], hintStep+1, true);
    const cur=fields.map(getVal);
    finishQuestion(false, cur.some(v=>v&&String(v).trim())?cur:null, true); return;
  }
  appendHint(q.hints[hintStep], hintStep+1, false);
  hintStep++;
  if(hintStep>=q.hints.length-1) $('hint-btn').textContent='⚠️ 答えを見る';
};

function goNext(){ if(!locked) return; idx++; if(idx>=session.length) showResult(); else loadQuestion(); }
// マウス・タッチのクリック（detail>0）だけ、締め切った直後の連打を受けない。Enter（detail=0）はそのまま進む
$('next-btn').onclick=e=>{ if(e&&e.detail>0&&Date.now()<nextReadyAt) return; goNext(); };

/* ===== 結果 ===== */
function showResult(){
  $('progress-fill').style.width='100%'; show('result');
  const total=session.length, max=total*20;
  $('result-score').textContent=`${score} / ${max} 点`;
  const pass=score>=Math.ceil(max*0.8);
  const msgs=pass?['🏆 おにリピ クリア！','🔥 完ぺき！式マスター！','⭐ すごい！この調子！']
                 :['📘 もう一回チャレンジ！','💪 おしい！復習しよう','🌱 まちがいは成長のチャンス'];
  $('result-badge').textContent=pick(msgs);
  if(pass) try{ burst(); }catch(_){}
  const d=loadData(); d.high=Math.max(d.high||0,score); d.history=d.history||[];
  d.history.push({ date:new Date().toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'}), score, total:max, level });
  if(d.history.length>50) d.history=d.history.slice(-50); saveData(d);
  const wrong=results.filter(r=>!r.ok);
  $('review-wrong-btn').classList.toggle('hidden',wrong.length===0);
  $('review-list').innerHTML=results.map((r,i)=>`<div class="review-item ${r.ok?'ok':r.status==='negDenominator'?'tri':'ng'}">
      <div class="ri-q">${r.ok?'⭕':r.status==='negDenominator'?'🔺':r.status==='gaveUp'?'🏳️':'❌'} 第${i+1}問　${r.q.label}</div>
      <div class="ri-cond">${r.q.display||''}</div>
      <div class="ri-ans">あなた: ${r.userVals&&r.userVals[0]&&String(r.userVals[0]).trim()?`\\(${userEqLatex(r.q,r.userVals)}\\)`:'なし'} ／ 正解: \\(${r.q.answerLatex}\\)</div></div>`).join('');
  typeset($('review-list'));
}
function pick(a){ return a[Math.floor(Math.random()*a.length)]; }
function burst(){ const end=Date.now()+800; (function f(){ confetti({particleCount:5,angle:60,spread:55,origin:{x:0}}); confetti({particleCount:5,angle:120,spread:55,origin:{x:1}}); if(Date.now()<end) requestAnimationFrame(f); })(); }

/* ===== ボタン ===== */
$('quit-btn').onclick=()=>{ showConfirm({title:'ホームに戻る？',message:'いまのチャレンジは記録されません。',okText:'戻る'}).then(ok=>{ if(ok){ renderHome(); show('start'); } }); };
$('submit-btn').onclick=submit;
$('start-btn').onclick=()=>startGame(false);
$('retry-btn').onclick=()=>startGame(false);
$('home-btn').onclick=()=>{ renderHome(); show('start'); };
$('review-wrong-btn').onclick=()=>{
  const wrong=results.filter(r=>!r.ok).map((r,i)=>({ ...r.q, id:i }));
  if(!wrong.length) return;
  session=wrong; idx=0; score=0; results=[]; $('level-tag').textContent='復習'; show('quiz'); loadQuestion();
};
$('reset-btn').onclick=()=>{ showConfirm({title:'履歴を消す？',message:'学習履歴と最高スコアを消すよ。',okText:'消す',danger:true}).then(ok=>{ if(ok){ store.del(STORE_KEY); renderHome(); } }); };

/* ===== 確認モーダル（confirm 置換） ===== */
function showConfirm({title,message,okText='OK',cancelText='キャンセル',danger=false}){
  return new Promise(resolve=>{
    const ov=$('modal-overlay'),card=$('modal-card');
    $('modal-title').textContent=title; $('modal-message').textContent=message;
    $('modal-ok').textContent=okText; $('modal-cancel').textContent=cancelText;
    $('modal-icon').textContent=danger?'⚠️':'❓'; card.classList.toggle('is-danger',danger);
    ov.classList.remove('hidden');
    const done=v=>{ov.classList.add('hidden');cleanup();resolve(v);};
    const onOk=()=>done(true),onCancel=()=>done(false),onBg=e=>{if(e.target===ov)done(false);};
    function cleanup(){$('modal-ok').removeEventListener('click',onOk);$('modal-cancel').removeEventListener('click',onCancel);ov.removeEventListener('click',onBg);}
    $('modal-ok').addEventListener('click',onOk);$('modal-cancel').addEventListener('click',onCancel);ov.addEventListener('click',onBg);
  });
}

/* ===== 手書き計算メモ（Canvas 2D + Pointer Events） ===== */
function initMemo(){
  const canvas=$('memo-canvas'); if(!canvas) return;
  const ctx=canvas.getContext('2d');
  // 書いた線の控え（欄がいちばん大きかったときの大きさで持つ。欄が縮んでも線を失わない）
  const store=document.createElement('canvas'); const sctx=store.getContext('2d');
  let drawing=false, last=null, curDpr=1;
  function setStyle(c,dpr){ c.setTransform(dpr,0,0,dpr,0,0); c.lineWidth=2.5; c.lineCap='round'; c.lineJoin='round'; c.strokeStyle='#334155'; }
  // 欄の見た目の大きさに、内部の大きさを合わせる（大きさが変わったときだけ。clear=true なら必ず消す）
  function fit(clear){
    const r=canvas.getBoundingClientRect();
    if(r.width<=0||r.height<=0) return;
    const dpr=window.devicePixelRatio||1;
    const w=Math.round(r.width*dpr), h=Math.round(r.height*dpr);
    if(!clear&&canvas.width===w&&canvas.height===h&&curDpr===dpr) return;
    if(clear){ store.width=w; store.height=h; }
    else{
      const k=dpr/curDpr;
      const sw=Math.max(Math.round(store.width*k),w), sh=Math.max(Math.round(store.height*k),h);
      if(sw!==store.width||sh!==store.height){
        const tmp=document.createElement('canvas'); tmp.width=store.width; tmp.height=store.height;
        tmp.getContext('2d').drawImage(store,0,0);
        store.width=sw; store.height=sh;
        sctx.drawImage(tmp,0,0,tmp.width*k,tmp.height*k);
      }
    }
    canvas.width=w; canvas.height=h;
    ctx.setTransform(1,0,0,1,0,0); ctx.drawImage(store,0,0);
    curDpr=dpr; setStyle(ctx,dpr); setStyle(sctx,dpr);
  }
  // ペン先の位置（見た目と内部の大きさがずれていても、倍率で補正する）
  function pos(e){
    const r=canvas.getBoundingClientRect();
    const sx=r.width>0?canvas.width/r.width/curDpr:1, sy=r.height>0?canvas.height/r.height/curDpr:1;
    return {x:(e.clientX-r.left)*sx,y:(e.clientY-r.top)*sy};
  }
  function line(c,a,b){ c.beginPath(); c.moveTo(a.x,a.y); c.lineTo(b.x,b.y); c.stroke(); }
  canvas.addEventListener('pointerdown',e=>{ fit(false); drawing=true; last=pos(e); try{canvas.setPointerCapture(e.pointerId);}catch(_){} e.preventDefault(); });
  canvas.addEventListener('pointermove',e=>{ if(!drawing) return; const p=pos(e); line(ctx,last,p); line(sctx,last,p); last=p; e.preventDefault(); });
  const stop=()=>{ drawing=false; last=null; };
  canvas.addEventListener('pointerup',stop); canvas.addEventListener('pointercancel',stop); canvas.addEventListener('pointerleave',stop);
  const wipe=c=>{ c.save(); c.setTransform(1,0,0,1,0,0); c.clearRect(0,0,c.canvas.width,c.canvas.height); c.restore(); };
  $('memo-clear').addEventListener('click',()=>{ wipe(ctx); wipe(sctx); });
  window.addEventListener('resize',()=>fit(false));
  if(window.ResizeObserver){ new ResizeObserver(()=>fit(false)).observe(canvas); }
  // クイズ表示時・問題切替時にサイズを取り直して消す
  window.clearMemo=()=>{ fit(true); };
  fit(true);
}

/* ===== 起動 ===== */
function boot(){ renderHome(); initMemo(); window.addEventListener('load',()=>typeset()); }
if(document.readyState==='loading') window.addEventListener('DOMContentLoaded',boot); else boot();

})();
