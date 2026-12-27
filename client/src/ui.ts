import { randomName } from '../../shared/names.ts';
import { TOPICS, type ClientMessage, type CpuSkill, type Level, type PlayerSettings, type PlayerStats, type QuestionView, type ServerMessage, type Topic } from '../../shared/protocol.ts';
import { TARGETS } from '../../shared/castle.ts';
import type { Side } from '../../shared/constants.ts';
import { brickText, drawVisual, drawTile } from './visuals.ts';
import { TILE_CODE } from '../../shared/tiles.ts';
import { edition } from './edition.ts';

const TOPIC_NAMES: Record<Topic, string> = { times: 'Multiply & divide', addsub: 'Add & subtract', measure: 'Shapes, time & patterns', logic: 'Logic & pictures' };
/** How good the computer is at the game. This does not change the player's questions. */
const SKILLS: [CpuSkill, string, string][] = [['easy', 'Easy', 'Slow, wobbly aim'], ['medium', 'Medium', 'Faster, better aim'], ['hard', 'Hard', 'Quick, sharp aim']];
const LEVELS: [Level, string, string][] = [[1, 'Starter', 'Warm-up facts'], [2, 'Standard', 'The usual mix'], [3, 'Challenge', 'Bigger numbers']];
const STONES = ['#e8d2a6', '#dcc193', '#f1dfba', '#cfb386'];
const GOLD = ['#ffd95e', '#ffcb3a', '#ffe58c', '#f5b92e'];

type Result = Extract<ServerMessage, { t: 'result' }>;
type Hint = Extract<ServerMessage, { t: 'hint' }>;

const esc = (s: string) => s.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
/** Shows 3/4 as a stacked fraction, and tile codes as pictures. */
const math = (s: string) => esc(s).replace(TILE_CODE, drawTile).replace(/(\d+|\?)\/(\d+)/g, '<span class="frac" role="img" aria-label="$1 over $2"><i>$1</i><i>$2</i></span>');

/** All the HTML over the 3D view. It reports what the player does and knows nothing about the network. */
const BOLT = '<svg viewBox="0 0 12 18" aria-hidden="true"><path d="M7.5 0 0 10.5h4.6L3.5 18 12 6.8H7z"/></svg>';

export class UI {
  send: (m: ClientMessage) => void = () => {};
  onFire: () => void = () => {};
  onNudge: (key: string, down: boolean) => void = () => {};
  onLeave: () => void = () => {};
  onKey: () => void = () => {};
  onToggle: (what: 'sound' | 'music') => boolean = () => true;

  private root: HTMLElement;
  private me: PlayerSettings;
  private question: QuestionView | null = null;
  private typed = '';
  private locked = false;
  private toastTimer = 0;
  private side: Side = 0;

  constructor(root: HTMLElement) {
    this.root = root;
    let saved: Partial<PlayerSettings> = {};
    try { saved = JSON.parse(localStorage.getItem('player') ?? '{}') as Partial<PlayerSettings>; } catch { /* Start fresh. */ }
    this.me = { name: saved.name ?? randomName(), level: saved.level ?? 2, topics: saved.topics?.length ? saved.topics : [...TOPICS] };
    root.innerHTML = `
      <div id="hud" hidden>
        <div class="plate mine"><b></b><div class="wall"><span>Wall</span><i><em></em></i><strong class="boost" role="img" hidden></strong></div><div class="pips" role="img">${'<span></span>'.repeat(TARGETS)}</div></div>
        <div class="plate theirs"><b></b><div class="wall"><span>Wall</span><i><em></em></i><strong class="boost" role="img" hidden></strong></div><div class="pips" role="img">${'<span></span>'.repeat(TARGETS)}</div></div>
        <div id="inset"><span>Your castle</span></div>
        <div id="closeup"><span>Bullseye!</span></div>
      </div>
      <div id="screen"></div>
      <div id="panel" hidden></div>
      <div id="count" aria-live="assertive"></div>
      <div id="toast" role="status"></div>
      <div id="lost" role="alert" hidden>${edition.text.lost}</div>
      <div id="tools"><button data-tool="music" aria-label="Music">♫</button><button data-tool="sound" aria-label="Sound effects">${speaker}</button><button data-tool="full" hidden></button><button data-tool="pause" aria-label="Pause" title="Pause (P)" aria-keyshortcuts="P" hidden>${bars}</button><button data-tool="leave" aria-label="Leave battle" hidden>✕</button></div>`;
    root.addEventListener('click', e => this.click(e));
    // Escape also leaves full screen, so follow the browser instead of counting clicks.
    document.addEventListener('fullscreenchange', () => this.showFullScreen());
    this.showFullScreen();
    addEventListener('keydown', e => this.keydown(e));
    for (const [type, down] of [['pointerdown', true], ['pointerup', false], ['pointerleave', false], ['pointercancel', false]] as const) {
      root.addEventListener(type, e => { const k = (e.target as HTMLElement).closest?.<HTMLElement>('[data-nudge]')?.dataset.nudge; if (k) this.onNudge(k, down); }, true);
    }
  }

  private $<T extends HTMLElement = HTMLElement>(sel: string) { return this.root.querySelector<T>(sel)!; }
  /** iPhones do not allow pages to go full screen, so the button stays hidden there. */
  private showFullScreen() {
    const b = this.$('[data-tool=full]'), on = !!document.fullscreenElement, label = on ? 'Leave full screen' : 'Full screen';
    b.hidden = !document.fullscreenEnabled || matchMedia('(display-mode: standalone)').matches;
    b.innerHTML = corners(on);
    b.title = label;
    b.setAttribute('aria-label', label);
  }
  private toggleFullScreen() {
    // iPads leave full screen on any swipe down, which a page cannot stop, so aiming would end it. They call themselves Macs.
    if (/^(Mac|iPad)/.test(navigator.platform) && navigator.maxTouchPoints > 1) {
      this.toast('To fill the screen on an iPad, tap Share, then Add to Home Screen. Then play from the new icon.', 9000);
      return;
    }
    const change = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen({ navigationUI: 'hide' });
    change.catch(() => this.toast('Your browser would not change to full screen.'));
  }
  setTool(what: 'sound' | 'music', on: boolean) { const b = this.$(`[data-tool=${what}]`); b.classList.toggle('off', !on); b.setAttribute('aria-pressed', String(on)); }
  /** Height of the bottom panel, so the camera can keep the action clear of it. */
  get covered() { const p = this.$('#panel'); return p.hidden ? 0 : p.offsetHeight; }
  /** How far down the round buttons reach. */
  get buttons() { const t = this.$('#tools'); return t.offsetTop + t.offsetHeight; }
  get inset() { return this.$('#inset'); }
  get closeup() { return this.$('#closeup'); }

  // --- Menu and waiting room ---

  menu(joinCode = '') {
    this.battle(false);
    const { me } = this;
    this.$('#screen').innerHTML = `
      <main class="board menu">
        <h1>${brickText('COUNT', STONES)}${brickText('CANNON', GOLD)}</h1>
        <p class="lead">Answer maths questions to load your cannon. Break the walls and hit all 4 targets to topple the tower!</p>
        <div class="row name"><span>You are <b id="name">${esc(me.name)}</b></span><button class="chip" data-do="rename">New name</button></div>
        <fieldset><legend>Your questions</legend><div class="chips three">${LEVELS.map(([l, name, note]) => `<button class="chip" data-level="${l}" aria-pressed="${l === me.level}">${name}<small>${note}</small></button>`).join('')}</div></fieldset>
        <fieldset><legend>Practise</legend><div class="chips two">${TOPICS.map(t => `<button class="chip" data-topic="${t}" aria-pressed="${me.topics.includes(t)}">${TOPIC_NAMES[t]}</button>`).join('')}</div></fieldset>
        <fieldset><legend>Play the computer – pick how tough it is</legend><div class="chips three">${SKILLS.map(([s, name, note]) => `<button class="go" data-cpu="${s}">${name}<small>${note}</small></button>`).join('')}</div></fieldset>
        ${edition.hasOnlinePlay ? `<fieldset><legend>Play a person online</legend>
          <div class="chips two"><button class="go blue" data-do="create">Invite a friend</button><button class="go blue" data-do="quick">Find anyone</button></div>
          <form class="row join"><label for="code">Got a code?</label><input id="code" maxlength="4" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="ABCD" value="${esc(joinCode)}"><button class="go blue">Join</button></form>
        </fieldset>` : ''}
        <p class="error" role="alert"></p>
      </main>`;
    this.root.querySelector('.join')?.addEventListener('submit', e => {
      e.preventDefault();
      const code = this.$<HTMLInputElement>('#code').value.trim().toUpperCase();
      if (code.length === 4) this.send({ t: 'join', me: this.me, code });
      else this.error('A code has four letters.');
    });
  }

  waiting(code?: string) {
    this.battle(false);
    this.$('#screen').innerHTML = `<main class="board waiting">${code
      ? `<h2>Tell your friend this code</h2><p class="code">${[...code].map(c => `<b>${c}</b>`).join('')}</p><button class="go" data-do="copy" data-code="${code}">Copy an invite link</button><p>The battle starts when they join.</p>`
      : '<h2>Looking for an opponent…</h2><p>The battle starts as soon as someone else is ready.</p>'}
      <button class="chip" data-do="cancel">Back to menu</button></main>`;
  }

  error(message: string) {
    const e = this.root.querySelector('.menu .error');
    if (e) { e.textContent = message; e.scrollIntoView({ block: 'nearest' }); } else this.toast(message);
  }

  // --- Battle ---

  private battle(on: boolean) {
    this.$('#hud').hidden = !on;
    this.$('[data-tool=leave]').hidden = !on;
    this.canPause(false);
    this.paused(false);
    this.$('#screen').innerHTML = '';
    this.hidePanel();
    this.$('#count').innerHTML = '';
    clearTimeout(this.toastTimer);
    this.$('#toast').classList.remove('show');
  }

  start(side: Side, names: [string, string], cpu: boolean) {
    this.side = side;
    this.battle(true);
    this.canPause(cpu);
    // The pause menu has its own way out. Battles between two people have no pause, so they need the button.
    this.$('[data-tool=leave]').hidden = cpu;
    this.root.dataset.side = String(side);
    this.$('.mine b').textContent = `${names[side]} (you)`;
    this.$('.theirs b').textContent = names[1 - side]!;
    this.walls([1, 1]);
    for (const s of [0, 1] as const) { this.power(s, 0); this.targets(s, TARGETS); }
  }

  walls(walls: [number, number]) {
    for (const [sel, v] of [['.mine', walls[this.side]], ['.theirs', walls[1 - this.side]!]] as const) {
      this.$(`${sel} em`).style.width = `${Math.round(v * 100)}%`;
      this.$(`${sel} .wall`).setAttribute('aria-label', `Wall ${Math.round(v * 100)} percent standing`);
    }
  }

  targets(side: Side, left: number) {
    const pips = this.$(`${side === this.side ? '.mine' : '.theirs'} .pips`);
    pips.setAttribute('aria-label', `${left} of ${TARGETS} targets left`);
    [...pips.children].forEach((p, i) => p.classList.toggle('hit', i >= left));
  }

  power(side: Side, shots: number) {
    const b = this.$(`${side === this.side ? '.mine' : '.theirs'} .boost`);
    b.hidden = !shots;
    b.innerHTML = `${BOLT}${shots > 1 ? shots : ''}`;
    b.setAttribute('aria-label', shots > 1 ? `${shots} power shots ready` : 'Power shot ready');
    if (side === this.side) this.root.querySelector('.fire')?.classList.toggle('power', shots > 0);
  }

  count(text: string) {
    this.$('#count').innerHTML = text ? brickText(text, text === 'GO!' ? GOLD : STONES) : '';
  }

  toast(text: string, ms = 3200) {
    const t = this.$('#toast');
    t.textContent = text;
    t.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = window.setTimeout(() => t.classList.remove('show'), ms);
  }

  lost(on: boolean) { this.$('#lost').hidden = !on; }

  private panel(kind: string, html: string) {
    const p = this.$('#panel');
    p.className = kind;
    p.innerHTML = html;
    p.hidden = false;
  }
  hidePanel() { this.$('#panel').hidden = true; this.question = null; }

  ask(q: QuestionView) {
    this.question = q;
    this.typed = '';
    this.locked = false;
    const input = q.choices
      ? `<div class="choices">${q.choices.map((c, i) => `<button class="key" data-choice="${esc(c)}" aria-keyshortcuts="${LETTERS[i]} ${i + 1}"><kbd aria-hidden="true">${LETTERS[i]}</kbd>${math(c)}</button>`).join('')}</div>`
      : `<div class="answer"><output id="typed" aria-label="Your answer"></output>${q.unit ? `<span>${esc(q.unit)}</span>` : ''}</div>
         <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="key" data-digit="${n}">${n}</button>`).join('')}<button class="key alt" data-digit="back" aria-label="Rub out">⌫</button><button class="key" data-digit="0">0</button><button class="key ok" data-digit="enter" aria-label="Check answer">✓</button></div>`;
    this.panel(`board question ${q.choices ? 'pick' : 'type'}`, `
      <div class="ask"><p class="prompt ${q.visual?.type === 'scales' || q.prompt.replace(TILE_CODE, '#').length > 34 ? 'long' : ''}" aria-live="polite">${math(q.prompt)}</p><div class="picture">${q.visual ? drawVisual(q.visual) : ''}</div><p class="feedback" aria-live="polite"><button class="chip" data-do="hint" title="Hint (H)" aria-keyshortcuts="H">Hint</button></p></div>
      <div class="respond">${input}</div>`);
  }

  /** Puts a message under the question, in place of the Hint button. */
  private say(html: string) { const f = this.$('.feedback'); f.innerHTML = html; f.className = 'feedback hint'; }

  private askHint() {
    const b = this.root.querySelector<HTMLButtonElement>('[data-do=hint]');
    if (!b || b.disabled || this.locked || !this.question) return;
    b.disabled = true;
    this.onKey();
    this.send({ t: 'hint', id: this.question.id });
  }
  hint(h: Hint) {
    // An answer sent in the meantime matters more than the hint.
    if (this.locked || this.question?.id !== h.id) return;
    if (h.visual) this.$('.picture').innerHTML = drawVisual(h.visual);
    this.say(math(h.hint));
  }

  result(r: Result) {
    const p = this.$('#panel');
    // After a right answer the question makes way for the aiming controls.
    if (r.correct || p.hidden || !p.classList.contains('question')) return;
    p.classList.remove('wobble'); void p.offsetWidth; p.classList.add('wobble');
    if (r.visual) this.$('.picture').innerHTML = drawVisual(r.visual);
    if (r.final) {
      this.locked = true;
      this.$('.respond').innerHTML = `<div class="reveal"><span>The answer is</span><b>${math(r.answer!)}</b></div>`;
      this.say(math(r.hint ?? ''));
    } else {
      this.say(`Not quite. ${math(r.hint ?? '')}`);
      this.typed = '';
      this.locked = false;
      this.showTyped();
    }
  }

  aiming(tip: string, power: boolean) {
    this.question = null;
    const nudge = (k: string, label: string, sign: string) => `<button class="key" data-nudge="${k}" aria-label="${label}">${sign}</button>`;
    this.panel('aim', `${tip ? `<p class="tip">${tip}</p>` : ''}<div class="controls">${nudge('ArrowLeft', 'Turn their castle left', '◀')}<div class="stack">${nudge('ArrowUp', 'Aim higher', '▲')}${nudge('ArrowDown', 'Aim lower', '▼')}</div>${nudge('ArrowRight', 'Turn their castle right', '▶')}<button class="fire${power ? ' power' : ''}" data-do="fire">FIRE!</button></div>`);
  }

  results(won: boolean, reason: 'tower' | 'left', mine: PlayerStats, theirs: PlayerStats, cpu: boolean) {
    this.hidePanel();
    this.$('[data-tool=leave]').hidden = true;
    const topics = TOPICS.filter(t => mine.byTopic[t]).map(t => { const s = mine.byTopic[t]!; return `<li><span>${TOPIC_NAMES[t]}</span><i><em style="width:${(s.firstTry / s.asked) * 100}%"></em></i><b>${s.firstTry} of ${s.asked}</b></li>`; }).join('');
    const missed = [...new Map(mine.missed.map(m => [m.prompt + m.answer, m])).values()].slice(0, 6);
    const line = reason === 'left' ? 'Your opponent left the battle.' : won ? 'Their tower came crashing down.' : 'Your tower fell this time. Every question makes you stronger.';
    this.$('#screen').innerHTML = `
      <main class="board results">
        <h1>${brickText(won ? 'VICTORY!' : 'GOOD TRY!', won ? GOLD : STONES)}</h1>
        <p class="lead">${line}</p>
        <dl><div><dt>Right first time</dt><dd>${mine.firstTry} of ${mine.asked}</dd></div><div><dt>Best streak</dt><dd>${mine.bestStreak}</dd></div><div><dt>Shots on target</dt><dd>${mine.hits} of ${mine.shots}</dd></div><div><dt>Their shots on target</dt><dd>${theirs.hits} of ${theirs.shots}</dd></div></dl>
        ${topics ? `<h2>Right first time, by topic</h2><ul class="topics">${topics}</ul>` : ''}
        ${missed.length ? `<h2>Worth another look</h2><ul class="missed">${missed.map(m => `<li><span>${math(m.prompt)}</span><b>${math(m.answer)}</b></li>`).join('')}</ul>` : ''}
        <div class="chips two"><button class="go" data-do="rematch" ${reason === 'left' ? 'hidden' : ''}>${cpu ? 'Play again' : 'Ask for a rematch'}</button><button class="chip" data-do="home">Back to menu</button></div>
        <p class="note" role="status"></p>
      </main>`;
  }

  rematchNote(text: string, canRematch = true) {
    const n = this.root.querySelector('.results .note');
    if (n) n.textContent = text;
    if (!canRematch) this.root.querySelector<HTMLElement>('[data-do=rematch]')?.setAttribute('hidden', '');
  }

  canPause(on: boolean) { this.$('[data-tool=pause]').hidden = !on; }

  /** Covers the battle while it is paused. The question is hidden too, so pausing gives no extra time to think. */
  paused(on: boolean) {
    const open = this.root.querySelector<HTMLDialogElement>('dialog.pause');
    this.root.classList.toggle('paused', on);
    if (!on) { open?.remove(); return; }
    if (open) return;
    this.root.querySelector('dialog')?.remove();
    const d = document.createElement('dialog');
    d.className = 'board pause';
    d.innerHTML = '<h2>Paused</h2><p>The battle will wait for you.</p><div class="chips two"><button class="go" value="stay">Keep playing</button><button class="chip" value="go">Leave battle</button></div>';
    d.addEventListener('click', e => { const v = (e.target as HTMLElement).closest('button')?.value; if (v) d.close(v); });
    d.addEventListener('keydown', e => { if (e.key.toLowerCase() === 'p' && !e.repeat) { e.stopPropagation(); d.close('stay'); } });
    // Escape closes it too. The battle then says when it is moving again.
    d.addEventListener('close', () => { d.remove(); if (d.returnValue === 'go') this.onLeave(); else this.send({ t: 'pause', on: false }); });
    this.root.append(d);
    d.showModal();
  }

  private confirmLeave() {
    if (this.root.querySelector('dialog')) return;
    const d = document.createElement('dialog');
    d.className = 'board';
    d.innerHTML = '<h2>Leave this battle?</h2><p>Your opponent will win.</p><div class="chips two"><button class="go" value="stay">Keep playing</button><button class="chip" value="go">Leave</button></div>';
    d.addEventListener('click', e => { const v = (e.target as HTMLElement).closest('button')?.value; if (v) d.close(v); });
    d.addEventListener('close', () => { d.remove(); if (d.returnValue === 'go') this.onLeave(); });
    this.root.append(d);
    d.showModal();
  }

  // --- Input ---

  private save() { localStorage.setItem('player', JSON.stringify(this.me)); }

  private click(e: MouseEvent) {
    const b = (e.target as HTMLElement).closest('button');
    if (!b) return;
    const d = b.dataset;
    // Leave focus on the page, so Enter and Space go to the game and not to the last button used.
    if (d.digit || d.nudge || d.do === 'fire' || d.do === 'hint' || d.tool) b.blur();
    if (d.digit) this.digit(d.digit);
    else if (d.choice !== undefined) this.choose(b);
    else if (d.cpu) this.send({ t: 'cpu', me: this.me, skill: d.cpu as CpuSkill });
    else if (d.level) {
      this.me.level = Number(d.level) as Level;
      this.root.querySelectorAll<HTMLElement>('[data-level]').forEach(x => x.setAttribute('aria-pressed', String(x === b)));
      this.save();
    } else if (d.topic) {
      const t = d.topic as Topic, next = this.me.topics.includes(t) ? this.me.topics.filter(x => x !== t) : [...this.me.topics, t];
      if (!next.length) { this.error('Keep at least one topic switched on.'); return; }
      this.me.topics = next;
      b.setAttribute('aria-pressed', String(next.includes(t)));
      this.error('');
      this.save();
    } else if (d.tool === 'leave') this.confirmLeave();
    else if (d.tool === 'pause') this.send({ t: 'pause', on: true });
    else if (d.tool === 'full') this.toggleFullScreen();
    else if (d.tool) { const w = d.tool as 'sound' | 'music'; this.setTool(w, this.onToggle(w)); }
    else switch (d.do) {
      case 'rename': this.me.name = randomName(); this.$('#name').textContent = this.me.name; this.save(); break;
      case 'create': this.send({ t: 'create', me: this.me }); break;
      case 'quick': this.send({ t: 'quick', me: this.me }); break;
      case 'cancel': case 'home': this.onLeave(); break;
      case 'fire': this.onFire(); break;
      case 'hint': this.askHint(); break;
      case 'rematch': this.send({ t: 'rematch' }); b.disabled = true; break;
      case 'copy': void this.copyInvite(d.code!); break;
    }
  }

  private async copyInvite(code: string) {
    const link = `${location.origin}/?join=${code}`;
    try { await navigator.clipboard.writeText(link); this.toast('Invite link copied. Send it to your friend!'); }
    catch { this.toast(`Copy this link: ${link}`, 12_000); }
  }

  private choose(b: HTMLButtonElement) {
    if (this.locked || !this.question) return;
    this.locked = true;
    b.classList.add('chosen');
    this.onKey();
    this.send({ t: 'answer', id: this.question.id, value: b.dataset.choice! });
  }

  private digit(k: string) {
    if (this.locked || !this.question || this.question.choices) return;
    if (k === 'enter') {
      if (!this.typed) return;
      this.locked = true;
      this.send({ t: 'answer', id: this.question.id, value: this.typed });
      return;
    }
    this.onKey();
    this.typed = k === 'back' ? this.typed.slice(0, -1) : (this.typed + k).slice(0, 5);
    this.showTyped();
  }
  private showTyped() { const o = this.root.querySelector('#typed'); if (o) o.textContent = this.typed; }

  private keydown(e: KeyboardEvent) {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.target instanceof HTMLInputElement || this.root.querySelector('dialog')) return;
    if (e.key.toLowerCase() === 'p' && !this.$('[data-tool=pause]').hidden) { this.send({ t: 'pause', on: true }); return; }
    if (this.question) {
      if (e.key.toLowerCase() === 'h') { this.askHint(); return; }
      if (this.question.choices) {
        // Letters or numbers both work: B or 2 picks the second answer.
        const at = e.key.length === 1 ? LETTERS.indexOf(e.key.toUpperCase()) : -1;
        const b = this.root.querySelectorAll<HTMLButtonElement>('[data-choice]')[at >= 0 ? at : Number(e.key) - 1];
        if (b) this.choose(b);
        return;
      }
      const k = /^\d$/.test(e.key) ? e.key : e.key === 'Backspace' ? 'back' : e.key === 'Enter' ? 'enter' : '';
      if (k) { e.preventDefault(); this.digit(k); }
    } else if ((e.key === ' ' || e.key === 'Enter') && this.$('#panel').classList.contains('aim') && !this.$('#panel').hidden) {
      e.preventDefault();
      this.onFire();
    }
  }
}

/** Names the answers to a multiple choice question. */
const LETTERS = 'ABCDEF';
/** Four corners, pointing outwards to maximize or inwards to restore. */
const corners = (inward: boolean) => `<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="${inward ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'}" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const bars = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M8 5v14M16 5v14" stroke="currentColor" stroke-width="4" stroke-linecap="round"/></svg>';
const speaker = '<svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9z" fill="currentColor"/><path d="M16 8.5a5 5 0 0 1 0 7M18.5 6a8.5 8.5 0 0 1 0 12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
