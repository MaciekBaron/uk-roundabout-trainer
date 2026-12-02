import { CAT_LABEL, type Item, type Result } from './grader';
import { ordinal } from './util';
import type { Signal } from './vehicle';

export type Mode = 'coach' | 'test';

const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector(sel) as T;
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);

const ICON: Record<Item['status'], string> = { pending: '○', pass: '✓', fail: '✗', skip: '–' };

export class Hud {
  private debriefTimer = 0;
  private lastCoach = '';
  private cache = new Map<string, string>();

  /** Only touch the DOM when the content actually changes. */
  private put(sel: string, html: string) {
    if (this.cache.get(sel) === html) return;
    this.cache.set(sel, html);
    $(sel).innerHTML = html;
  }

  constructor() {
    $('#hud').innerHTML = `
      <div id="dest" class="panel"><div class="lbl">Head for</div><div class="name"></div><div class="sub"></div></div>
      <div id="coach" class="panel hidden"></div>
      <div id="toasts"></div>
      <div id="checklist" class="panel hidden"></div>
      <div id="debrief" class="panel hidden"></div>
      <div id="dash">
        <div id="ind-l" class="ind">◀</div>
        <div class="speedo"><div id="speed">0</div><div class="unit">mph</div><div id="target"></div></div>
        <div id="ind-r" class="ind">▶</div>
      </div>
      <div id="status" class="panel"></div>
      <div id="glance" class="hidden"></div>
      <div id="keys" class="panel">
        <div><kbd>↑</kbd><kbd>↓</kbd> speed up / slow down (tap or hold)</div>
        <div><kbd>←</kbd><kbd>→</kbd> change lane · <kbd>←</kbd> on roundabout = take next exit</div>
        <div><kbd>A</kbd> left mirror · <kbd>S</kbd> centre mirror · <kbd>D</kbd> right mirror</div>
        <div><kbd>Q</kbd> signal left · <kbd>E</kbd> signal right (press again to cancel)</div>
        <div><kbd>P</kbd> pause · <kbd>H</kbd> hide keys</div>
      </div>
      <div id="stats" class="panel hidden"></div>
      <div id="overlay"></div>`;
  }

  setDestination(name: string, count: number) {
    $('#dest .name').textContent = name;
    $('#dest .sub').textContent = `Roundabout ${count}`;
  }

  setCoach(html: string) {
    const el = $('#coach');
    el.classList.toggle('hidden', !html);
    if (html !== this.lastCoach) {
      el.innerHTML = html;
      this.lastCoach = html;
    }
  }

  setStatus(html: string) {
    this.put('#status', html);
  }

  setStats(html: string) {
    $('#stats').classList.toggle('hidden', !html);
    if (html) this.put('#stats', html);
  }

  setGlance(side: string | null) {
    const el = $('#glance');
    el.classList.toggle('hidden', !side);
    if (side) el.textContent = `Checking ${side} mirror`;
  }

  toast(msg: string, kind: 'bad' | 'good' | 'info') {
    const el = document.createElement('div');
    el.className = `toast ${kind}`;
    el.innerHTML = (kind === 'bad' ? '✗ ' : kind === 'good' ? '✓ ' : '') + esc(msg);
    $('#toasts').prepend(el);
    setTimeout(() => el.classList.add('fade'), kind === 'bad' ? 4200 : 2400);
    setTimeout(() => el.remove(), kind === 'bad' ? 5000 : 3200);
    const all = $('#toasts').children;
    while (all.length > 5) all[all.length - 1].remove();
  }

  setSpeed(mph: number, target: number) {
    this.put('#speed', String(Math.round(mph)));
    this.put('#target', `set ${Math.round(target)}`);
  }

  setIndicators(sig: Signal, on: boolean) {
    $('#ind-l').classList.toggle('on', sig === 'left' && on);
    $('#ind-r').classList.toggle('on', sig === 'right' && on);
  }

  setChecklist(items: Item[], visible: boolean) {
    const el = $('#checklist');
    el.classList.toggle('hidden', !visible);
    if (!visible) return;
    el.innerHTML = `<div class="lbl">Checklist</div>` + items.map((i) => `<div class="item ${i.status}"><span>${ICON[i.status]}</span>${esc(i.label)}</div>`).join('');
  }

  showDebrief(r: Result) {
    const el = $('#debrief');
    const perfect = r.failed === 0;
    el.innerHTML = `
      <div class="lbl">Roundabout ${r.number}: ${esc(r.dest)}, ${ordinal(r.exit)} exit (${CAT_LABEL[r.cat]})</div>
      <div class="score ${perfect ? 'good' : 'bad'}">${perfect ? 'Clean run!' : `${r.failed} fault${r.failed > 1 ? 's' : ''}`} · ${r.passed}/${r.passed + r.failed}</div>
      ${r.items
        .filter((i) => i.status !== 'skip')
        .map((i) => `<div class="item ${i.status}"><span>${ICON[i.status]}</span><div>${esc(i.label)}${i.status === 'fail' ? `<div class="note">${esc(i.note)}</div>` : ''}</div></div>`)
        .join('')}`;
    el.classList.remove('hidden');
    this.debriefTimer = 9;
  }

  tick(dt: number) {
    if (this.debriefTimer > 0) {
      this.debriefTimer -= dt;
      if (this.debriefTimer <= 0) $('#debrief').classList.add('hidden');
    }
  }

  toggleKeys() {
    $('#keys').classList.toggle('hidden');
  }

  showOverlay(html: string) {
    const el = $('#overlay');
    el.innerHTML = html;
    el.classList.add('show');
  }

  hideOverlay() {
    $('#overlay').classList.remove('show');
  }
}
