import { describe, expect, test } from 'bun:test';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT_DIR, readRuntimePart } from './helpers.ts';

const PANE_JS_SRC = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'pane.js'), 'utf8');
const DOCK_RENDER_SRC = fs.readFileSync(path.join(ROOT_DIR, 'core', 'pane', 'dock-render.js'), 'utf8');
const STATUS_MACHINE_SRC = readRuntimePart('40-status-machine.js');
const TELEMETRY_RENDER_SRC = readRuntimePart('45-telemetry-render.js');
const STUDIO_JS_SRC = fs.readFileSync(path.join(ROOT_DIR, 'core', 'studio', 'studio.js'), 'utf8');

type ListenerFn = (ev?: any) => void;

class MockClassList {
  private set: Set<string>;
  private sync: () => void;
  constructor(initial: string, sync: () => void) {
    this.set = new Set(initial.split(/\s+/).filter(Boolean));
    this.sync = sync;
  }
  setFromString(raw: string) {
    this.set = new Set(String(raw || '').split(/\s+/).filter(Boolean));
  }
  toString() {
    return Array.from(this.set).join(' ');
  }
  add(...tokens: string[]) {
    for (const t of tokens) if (t) this.set.add(t);
    this.sync();
  }
  remove(...tokens: string[]) {
    for (const t of tokens) this.set.delete(t);
    this.sync();
  }
  toggle(token: string, force?: boolean) {
    const on = force === undefined ? !this.set.has(token) : Boolean(force);
    if (on) this.set.add(token);
    else this.set.delete(token);
    this.sync();
    return on;
  }
  contains(token: string) {
    return this.set.has(token);
  }
}

type MockStyle = Record<string, string> & {
  setProperty: (k: string, v: string) => void;
  removeProperty: (k: string) => void;
  getPropertyValue: (k: string) => string;
};

type MiniDomNode = {
  nodeType: number;
  tagName: string;
  attrs: Map<string, string>;
  props: Map<string, string>;
  listeners: Map<string, ListenerFn[]>;
  childNodes: MiniDomNode[];
  parentNode: MiniDomNode | null;
  parentElement: MiniDomNode | null;
  isConnected: boolean;
  hidden: boolean;
  disabled: boolean;
  type: string;
  tabIndex: number;
  title: string;
  width: number;
  height: number;
  clientWidth: number;
  clientHeight: number;
  offsetWidth: number;
  offsetHeight: number;
  scrollTop: number;
  scrollLeft: number;
  scrollWidth: number;
  nodeValue: string;
  style: MockStyle;
  classList: MockClassList;
  id: string;
  className: string;
  textContent: string;
  innerHTML: string;
  innerHtmlWrites: number;
  readonly children: MiniDomNode[];
  readonly firstChild: MiniDomNode | null;
  setAttribute: (k: string, v: string) => void;
  getAttribute: (k: string) => string | null;
  removeAttribute: (k: string) => void;
  hasAttribute: (k: string) => boolean;
  appendChild: (child: MiniDomNode) => MiniDomNode;
  insertBefore: (child: MiniDomNode, ref: MiniDomNode | null) => MiniDomNode;
  replaceChildren: (...children: MiniDomNode[]) => void;
  remove: () => void;
  addEventListener: (type: string, fn: ListenerFn) => void;
  removeEventListener: (type: string, fn: ListenerFn) => void;
  dispatchEvent: (ev: Record<string, unknown>) => boolean;
  matches: (sel: string) => boolean;
  closest: (sel: string) => MiniDomNode | null;
  querySelector: (sel: string) => MiniDomNode | null;
  querySelectorAll: (sel: string) => MiniDomNode[];
  getBoundingClientRect: () => { left: number; top: number; right: number; bottom: number; width: number; height: number };
  getContext?: (kind: string, opts?: unknown) => any;
  insertAdjacentHTML?: (pos: string, html: string) => void;
  focus: () => void;
  [k: string]: any;
};

function createMiniDom(opts: {
  onCanvasContext?: (canvas: MiniDomNode, kind: string, contextOpts?: unknown) => any;
} = {}) {
  const byId = new Map<string, MiniDomNode>();

  const indexTree = (node: MiniDomNode, connected: boolean) => {
    node.isConnected = connected;
    if (node.nodeType === 1) {
      const id = node.attrs.get('id');
      if (id) {
        if (connected) byId.set(id, node);
        else if (byId.get(id) === node) byId.delete(id);
      }
    }
    for (const c of node.childNodes) indexTree(c, connected);
  };

  const matchSimple = (el: MiniDomNode, sel: string): boolean => {
    if (el.nodeType !== 1) return false;
    const s = sel.trim();
    if (!s) return false;
    const parts = s.split(/\s+/);
    if (parts.length > 1) {
      const last = parts[parts.length - 1]!;
      if (!matchSimple(el, last)) return false;
      const ancestorSel = parts.slice(0, -1).join(' ');
      let cur = el.parentElement;
      while (cur) {
        if (matchSimple(cur, ancestorSel)) return true;
        cur = cur.parentElement;
      }
      return false;
    }

    // Handle :not(...) suffix lightly
    let base = s;
    const notMatches: string[] = [];
    base = base.replace(/:not\(([^)]+)\)/g, (_m, inner: string) => {
      notMatches.push(inner);
      return '';
    });
    for (const neg of notMatches) {
      if (neg.split(',').some((p) => matchSimple(el, p.trim()))) return false;
    }

    // Parse tag / #id / .class / [attr] / [attr="val"] tokens
    let rest = base;
    const tagMatch = rest.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
    if (tagMatch) {
      if (el.tagName !== tagMatch[0]!.toUpperCase()) return false;
      rest = rest.slice(tagMatch[0]!.length);
    }
    const tokenRe = /#([a-zA-Z0-9_-]+)|\.([a-zA-Z0-9_-]+)|\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]/g;
    let matchedLen = 0;
    let m: RegExpExecArray | null;
    while ((m = tokenRe.exec(rest)) !== null) {
      matchedLen += m[0]!.length;
      if (m[1]) {
        if (el.id !== m[1]) return false;
      } else if (m[2]) {
        if (!el.classList.contains(m[2])) return false;
      } else if (m[3]) {
        if (m[4] !== undefined) {
          if (el.getAttribute(m[3]) !== m[4]) return false;
        } else if (!el.hasAttribute(m[3])) {
          return false;
        }
      }
    }
    return matchedLen === rest.length;
  };

  const createTextNode = (value: string): MiniDomNode => {
    const node: MiniDomNode = {
      nodeType: 3,
      tagName: '#TEXT',
      attrs: new Map(),
      props: new Map(),
      listeners: new Map(),
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: false,
      hidden: false,
      disabled: false,
      type: '',
      tabIndex: -1,
      title: '',
      width: 0,
      height: 0,
      clientWidth: 0,
      clientHeight: 0,
      offsetWidth: 0,
      offsetHeight: 0,
      scrollTop: 0,
      scrollLeft: 0,
      scrollWidth: 0,
      nodeValue: String(value ?? ''),
      style: Object.assign({} as Record<string, string>, {
        setProperty() {},
        removeProperty() {},
        getPropertyValue: () => ''
      }),
      classList: new MockClassList('', () => {}),
      id: '',
      className: '',
      get textContent() { return node.nodeValue; },
      set textContent(v: string) { node.nodeValue = String(v ?? ''); },
      innerHTML: '',
      innerHtmlWrites: 0,
      get children() { return []; },
      get firstChild() { return null; },
      setAttribute() {},
      getAttribute: () => null,
      removeAttribute() {},
      hasAttribute: () => false,
      appendChild(c) { return c; },
      insertBefore(c) { return c; },
      replaceChildren() {},
      remove() {
        if (node.parentNode) {
          const idx = node.parentNode.childNodes.indexOf(node);
          if (idx !== -1) node.parentNode.childNodes.splice(idx, 1);
        }
        node.parentNode = null;
        node.parentElement = null;
        node.isConnected = false;
      },
      addEventListener() {},
      removeEventListener() {},
      dispatchEvent: () => true,
      matches: () => false,
      closest: () => null,
      querySelector: () => null,
      querySelectorAll: () => [],
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0 }),
      focus() {}
    };
    return node;
  };

  const parseLightHtmlInto = (parent: MiniDomNode, html: string) => {
    // Lightweight parser for static container templates rendered by pane.js / dock-render.js.
    parent.childNodes.forEach((c) => indexTree(c, false));
    parent.childNodes.length = 0;
    const stack: MiniDomNode[] = [parent];
    const re = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)([^>]*?)(\/?)>|([^<]+)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(html)) !== null) {
      if (m[5]) {
        stack[stack.length - 1]!.appendChild(createTextNode(m[5]));
        continue;
      }
      const isClose = m[1] === '/';
      const tag = m[2]!.toLowerCase();
      const rawAttrs = m[3] || '';
      const selfClose = m[4] === '/' || tag === 'br' || tag === 'hr' || tag === 'img' || tag === 'input' || tag === 'meta';
      if (isClose) {
        for (let i = stack.length - 1; i > 0; i--) {
          if (stack[i]!.tagName.toLowerCase() === tag) {
            stack.length = i;
            break;
          }
        }
        continue;
      }
      const el = createElement(tag);
      const attrRe = /([a-zA-Z0-9_:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g;
      let am: RegExpExecArray | null;
      while ((am = attrRe.exec(rawAttrs)) !== null) {
        const name = am[1]!;
        const val = am[2] !== undefined ? am[2] : am[3] !== undefined ? am[3] : '';
        if (name === 'hidden') el.hidden = true;
        else el.setAttribute(name, val);
      }
      stack[stack.length - 1]!.appendChild(el);
      if (!selfClose) stack.push(el);
    }
  };

  const createElement = (tag: string): MiniDomNode => {
    const attrs = new Map<string, string>();
    const props = new Map<string, string>();
    const listeners = new Map<string, ListenerFn[]>();
    let rawInnerHtml = '';

    const styleObj: MockStyle = Object.assign({} as Record<string, string>, {
      setProperty(k: string, v: string) {
        props.set(k, String(v));
        styleObj[k] = String(v);
      },
      removeProperty(k: string) {
        props.delete(k);
        delete styleObj[k];
      },
      getPropertyValue(k: string) {
        return props.get(k) || styleObj[k] || '';
      }
    });

    const el: MiniDomNode = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      attrs,
      props,
      listeners,
      childNodes: [],
      parentNode: null,
      parentElement: null,
      isConnected: false,
      hidden: false,
      disabled: false,
      type: '',
      tabIndex: -1,
      title: '',
      width: 300,
      height: 150,
      clientWidth: 320,
      clientHeight: 160,
      offsetWidth: 244,
      offsetHeight: 160,
      scrollTop: 0,
      scrollLeft: 0,
      scrollWidth: 320,
      nodeValue: '',
      style: styleObj,
      classList: null as unknown as MockClassList,
      innerHtmlWrites: 0,
      get id() { return attrs.get('id') || ''; },
      set id(v: string) {
        const prev = attrs.get('id');
        if (prev && byId.get(prev) === el) byId.delete(prev);
        if (v) {
          attrs.set('id', String(v));
          if (el.isConnected) byId.set(String(v), el);
        } else {
          attrs.delete('id');
        }
      },
      get className() { return attrs.get('class') || ''; },
      set className(v: string) {
        const s = String(v || '');
        if (s) attrs.set('class', s);
        else attrs.delete('class');
        el.classList.setFromString(s);
      },
      get textContent(): string {
        return el.childNodes.map((c) => c.textContent).join('');
      },
      set textContent(v: string) {
        for (const c of el.childNodes) indexTree(c, false);
        el.childNodes.length = 0;
        const s = String(v ?? '');
        if (s) el.appendChild(createTextNode(s));
      },
      get innerHTML(): string {
        return rawInnerHtml;
      },
      set innerHTML(v: string) {
        el.innerHtmlWrites++;
        rawInnerHtml = String(v ?? '');
        parseLightHtmlInto(el, rawInnerHtml);
      },
      get children() {
        return el.childNodes.filter((c) => c.nodeType === 1);
      },
      get firstChild() {
        return el.childNodes[0] ?? null;
      },
      setAttribute(k: string, v: string) {
        const val = String(v);
        if (k === 'id') {
          el.id = val;
          return;
        }
        if (k === 'class') {
          el.className = val;
          return;
        }
        attrs.set(k, val);
      },
      getAttribute(k: string) {
        return attrs.get(k) ?? null;
      },
      removeAttribute(k: string) {
        if (k === 'id') {
          el.id = '';
          return;
        }
        if (k === 'class') {
          el.className = '';
          return;
        }
        attrs.delete(k);
      },
      hasAttribute(k: string) {
        return attrs.has(k);
      },
      appendChild(child: MiniDomNode) {
        if (child.nodeType === 11) {
          const kids = child.childNodes.slice();
          for (const k of kids) el.appendChild(k);
          return child;
        }
        if (child.parentNode) child.remove();
        child.parentNode = el;
        child.parentElement = el.nodeType === 1 ? el : null;
        el.childNodes.push(child);
        if (el.isConnected) indexTree(child, true);
        return child;
      },
      insertBefore(child: MiniDomNode, ref: MiniDomNode | null) {
        if (child.parentNode) child.remove();
        child.parentNode = el;
        child.parentElement = el.nodeType === 1 ? el : null;
        const idx = ref ? el.childNodes.indexOf(ref) : -1;
        if (idx >= 0) el.childNodes.splice(idx, 0, child);
        else el.childNodes.push(child);
        if (el.isConnected) indexTree(child, true);
        return child;
      },
      replaceChildren(...children: MiniDomNode[]) {
        for (const c of el.childNodes) indexTree(c, false);
        el.childNodes.length = 0;
        for (const c of children) el.appendChild(c);
      },
      remove() {
        if (el.parentNode) {
          const idx = el.parentNode.childNodes.indexOf(el);
          if (idx !== -1) el.parentNode.childNodes.splice(idx, 1);
        }
        el.parentNode = null;
        el.parentElement = null;
        indexTree(el, false);
      },
      addEventListener(type: string, fn: ListenerFn) {
        const list = listeners.get(type) || [];
        list.push(fn);
        listeners.set(type, list);
      },
      removeEventListener(type: string, fn: ListenerFn) {
        const list = listeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      },
      dispatchEvent(ev: Record<string, unknown>) {
        const type = String(ev.type || '');
        const eventObj = {
          target: el,
          currentTarget: el,
          preventDefaultCalled: false,
          stopPropagationCalled: false,
          preventDefault() { this.preventDefaultCalled = true; },
          stopPropagation() { this.stopPropagationCalled = true; },
          ...ev
        };
        const list = listeners.get(type) || [];
        for (const fn of [...list]) fn(eventObj);
        return !eventObj.preventDefaultCalled;
      },
      matches(sel: string) {
        return sel.split(',').some((part) => matchSimple(el, part.trim()));
      },
      closest(sel: string) {
        let cur: MiniDomNode | null = el;
        while (cur) {
          if (cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel: string) {
        return el.querySelectorAll(sel)[0] ?? null;
      },
      querySelectorAll(sel: string) {
        const out: MiniDomNode[] = [];
        const walk = (n: MiniDomNode) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (c.matches(sel)) out.push(c);
              walk(c);
            }
          }
        };
        walk(el);
        return out;
      },
      getBoundingClientRect: () => ({ left: 0, top: 0, right: 320, bottom: 160, width: 320, height: 160 }),
      insertAdjacentHTML(_pos: string, html: string) {
        const temp = createElement('div');
        parseLightHtmlInto(temp, html);
        for (const c of temp.childNodes.slice()) el.appendChild(c);
      },
      focus() {}
    };

    el.classList = new MockClassList('', () => {
      const s = el.classList.toString();
      if (s) attrs.set('class', s);
      else attrs.delete('class');
    });

    if (tag.toLowerCase() === 'canvas') {
      el.getContext = (kind: string, contextOpts?: unknown) =>
        opts.onCanvasContext ? opts.onCanvasContext(el, kind, contextOpts) : null;
    }

    return el;
  };

  const createDocumentFragment = (): MiniDomNode => {
    const frag = createElement('#fragment');
    frag.nodeType = 11;
    return frag;
  };

  const htmlEl = createElement('html');
  htmlEl.isConnected = true;
  htmlEl.clientWidth = 360;
  htmlEl.clientHeight = 600;
  const headEl = createElement('head');
  const bodyEl = createElement('body');
  htmlEl.appendChild(headEl);
  htmlEl.appendChild(bodyEl);

  const docListeners = new Map<string, ListenerFn[]>();
  const document = {
    documentElement: htmlEl,
    head: headEl,
    body: bodyEl,
    hidden: false,
    createElement,
    createElementNS: (_ns: string, tag: string) => createElement(tag),
    createTextNode,
    createDocumentFragment,
    getElementById: (id: string) => byId.get(id) ?? null,
    querySelector: (sel: string) => htmlEl.querySelector(sel),
    querySelectorAll: (sel: string) => htmlEl.querySelectorAll(sel),
    addEventListener(type: string, fn: ListenerFn) {
      const list = docListeners.get(type) || [];
      list.push(fn);
      docListeners.set(type, list);
    },
    removeEventListener(type: string, fn: ListenerFn) {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx !== -1) list.splice(idx, 1);
    },
    dispatchEvent(ev: Record<string, unknown>) {
      const list = docListeners.get(String(ev.type || '')) || [];
      for (const fn of [...list]) fn(ev);
    }
  };

  return { document, htmlEl, headEl, bodyEl, byId, createElement };
}

function sampleMetricsPayload(cid: string, sig = 'sig-1') {
  const history = [
    { n: 1, turn: 1, model: 'Gemini 3.1 Pro', ttft: 1.0, gen: 4.0, dur: 5.0, tps: 90, in: 1000, cw: 0, cr: 19000, ctx: 20000, out: 400, think: 150, resp: 250, hit: 95 },
    { n: 2, turn: 1, model: 'Gemini 3.1 Pro', ttft: 1.2, gen: 4.8, dur: 6.0, tps: 88, in: 800, cw: 0, cr: 23200, ctx: 24000, out: 480, think: 180, resp: 300, hit: 96.7 }
  ];
  return {
    cid,
    sig,
    hasData: true,
    view: {
      cacheMode: 'session',
      last: history[1],
      ctx: { used: 24000, limit: 200000, pct: 12, level: 'ok', remain: 176000, cached: 23200, fresh: 800, compacting: false, compactions: 0, peak: 24000 },
      turn: { index: 1, calls: 2, steps: 2, in: 1800, cr: 42200, out: 880, think: 330, resp: 550, streamDur: 8.8, dur: 11.0, hit: 95.9 },
      session: { turns: 1, calls: 2, errors: 0, in: 1800, cw: 0, cr: 42200, prompt: 44000, out: 880, think: 330, resp: 550, streamDur: 8.8, dur: 11.0, hit: 95.9, ttftMed: 1.1, tpsMed: 89 },
      history
    }
  };
}

describe('core/pane/pane.js behavioral suite', () => {
  type PaneFetchRes = { ok: boolean; status?: number; headers?: Record<string, string>; text: string };
  type TimerEntry = { id: number; ms: number; cb: () => void; cleared: boolean };
  type RafEntry = { id: number; cb: () => void; cancelled: boolean };

  function bootPane(opts: {
    search?: string;
    uiTokenMeta?: string;
    fetchHandler?: (url: string, init?: { headers?: Record<string, string> }) => Promise<PaneFetchRes>;
  } = {}) {
    const dom = createMiniDom();
    if (opts.uiTokenMeta) {
      const meta = dom.createElement('meta');
      meta.setAttribute('name', 'ag-ui-token');
      meta.setAttribute('content', opts.uiTokenMeta);
      dom.headEl.appendChild(meta);
    }

    const postedToHost: unknown[] = [];
    const hostParent = { postMessage: (msg: unknown) => postedToHost.push(msg) };
    const winListeners = new Map<string, ListenerFn[]>();
    const timers: TimerEntry[] = [];
    const rafs: RafEntry[] = [];
    const fetchCalls: Array<{ url: string; headers?: Record<string, string> }> = [];
    const resizeObservers: Array<{ observed: unknown[]; disconnected: boolean; cb: (entries: unknown[]) => void }> = [];
    const eventSources: Array<{
      url: string;
      closed: boolean;
      listeners: Map<string, ListenerFn[]>;
      onerror: ListenerFn | null;
      emit: (type: string, data?: unknown) => void;
    }> = [];
    let nextTimerId = 1;
    let nextRafId = 1;
    let computedStyleReads = 0;
    let currentBarRadius = '3px';

    class MockEventSource {
      url: string;
      closed = false;
      listeners = new Map<string, ListenerFn[]>();
      onerror: ListenerFn | null = null;
      constructor(url: string) {
        this.url = url;
        eventSources.push(this);
      }
      addEventListener(type: string, fn: ListenerFn) {
        const list = this.listeners.get(type) || [];
        list.push(fn);
        this.listeners.set(type, list);
      }
      close() {
        this.closed = true;
      }
      emit(type: string, data?: unknown) {
        for (const fn of [...(this.listeners.get(type) || [])]) fn({ type, data });
      }
    }

    class MockResizeObserver {
      observed: unknown[] = [];
      disconnected = false;
      cb: (entries: unknown[]) => void;
      constructor(cb: (entries: unknown[]) => void) {
        this.cb = cb;
        resizeObservers.push(this);
      }
      observe(target: unknown) {
        this.observed.push(target);
      }
      disconnect() {
        this.disconnected = true;
      }
    }

    const fetchMock = (url: string, init?: { headers?: Record<string, string> }) => {
      fetchCalls.push({ url, headers: init?.headers });
      const handler =
        opts.fetchHandler ||
        (async () => ({ ok: true, status: 200, headers: {}, text: '' }));
      return handler(url, init).then((res) => ({
        ok: res.ok,
        status: res.status ?? (res.ok ? 200 : 500),
        headers: {
          get(name: string) {
            const want = name.toLowerCase();
            for (const [k, v] of Object.entries(res.headers || {})) {
              if (k.toLowerCase() === want) return v;
            }
            return null;
          }
        },
        text: async () => res.text,
        json: async () => JSON.parse(res.text || '{}')
      }));
    };

    const win: Record<string, any> = {
      location: {
        href: `http://127.0.0.1:43210/${opts.search || ''}`,
        origin: 'http://127.0.0.1:43210',
        pathname: '/',
        search: opts.search || '',
        hash: ''
      },
      history: { replaceState() {} },
      parent: hostParent,
      innerWidth: 360,
      innerHeight: 600,
      matchMedia: () => ({ matches: false }),
      getComputedStyle: () => {
        computedStyleReads++;
        return {
          getPropertyValue: (name: string) =>
            name === '--ag-dk-bar-radius' || name === '--ag-theme-bar-radius' ? currentBarRadius : ''
        };
      },
      addEventListener(type: string, fn: ListenerFn) {
        const list = winListeners.get(type) || [];
        list.push(fn);
        winListeners.set(type, list);
      },
      removeEventListener(type: string, fn: ListenerFn) {
        const list = winListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      },
      dispatchEvent(ev: Record<string, unknown>) {
        const list = winListeners.get(String(ev.type || '')) || [];
        for (const fn of [...list]) fn(ev);
      },
      setTimeout(cb: () => void, ms = 0) {
        const rec: TimerEntry = { id: nextTimerId++, ms, cb, cleared: false };
        timers.push(rec);
        return rec.id;
      },
      clearTimeout(id: number) {
        const rec = timers.find((t) => t.id === id);
        if (rec) rec.cleared = true;
      },
      requestAnimationFrame(cb: () => void) {
        const rec: RafEntry = { id: nextRafId++, cb, cancelled: false };
        rafs.push(rec);
        return rec.id;
      },
      cancelAnimationFrame(id: number) {
        const rec = rafs.find((r) => r.id === id);
        if (rec) rec.cancelled = true;
      }
    };
    win.window = win;

    const sessionStore = new Map<string, string>();
    const sandbox: Record<string, any> = {
      window: win,
      document: dom.document,
      URL,
      URLSearchParams,
      AbortController,
      EventSource: MockEventSource,
      ResizeObserver: MockResizeObserver,
      fetch: fetchMock,
      sessionStorage: {
        getItem: (k: string) => sessionStore.get(k) ?? null,
        setItem: (k: string, v: string) => sessionStore.set(k, String(v))
      },
      setTimeout: win.setTimeout,
      clearTimeout: win.clearTimeout,
      requestAnimationFrame: win.requestAnimationFrame,
      cancelAnimationFrame: win.cancelAnimationFrame,
      getComputedStyle: win.getComputedStyle,
      console: { log() {}, warn() {}, error() {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(
      `${STATUS_MACHINE_SRC}\n${TELEMETRY_RENDER_SRC}\n${DOCK_RENDER_SRC}\n(function () {\n${PANE_JS_SRC}\n})();`,
      sandbox
    );

    const flushTimers = (ms?: number) => {
      for (const t of [...timers]) {
        if (t.cleared) continue;
        if (ms !== undefined && t.ms !== ms) continue;
        t.cleared = true;
        t.cb();
      }
    };
    const flushRafs = () => {
      for (const r of [...rafs]) {
        if (r.cancelled) continue;
        r.cancelled = true;
        r.cb();
      }
    };
    const sendHostMessage = (data: unknown, origin = 'vscode-file://vscode-app', source: unknown = hostParent) => {
      win.dispatchEvent({ type: 'message', source, origin, data });
    };

    return {
      dom,
      win,
      hostParent,
      postedToHost,
      timers,
      rafs,
      fetchCalls,
      resizeObservers,
      eventSources,
      getComputedStyleReads: () => computedStyleReads,
      resetComputedStyleReads: () => { computedStyleReads = 0; },
      setBarRadius: (v: string) => { currentBarRadius = v; },
      flushTimers,
      flushRafs,
      sendHostMessage
    };
  }

  test('bootInitialTheme bootstraps theme, preset, and CSS in a single /api/themes/css?scope=pane request', async () => {
    const pane = bootPane({
      uiTokenMeta: 'tok-secret-1',
      fetchHandler: async (url) => {
        if (url === '/api/themes/css?scope=pane') {
          return {
            ok: true,
            headers: { 'X-AgyTheme-Theme': 'washi', 'X-AgyTheme-Preset': 'dark' },
            text: 'html[data-ag-theme="washi"] { --ag-dk-bar-radius: 4px; }'
          };
        }
        return { ok: false, status: 404, text: '' };
      }
    });

    expect(pane.postedToHost).toEqual([{ type: 'agytheme:ready' }]);
    expect(pane.fetchCalls).toHaveLength(0);

    // Fire 150ms boot fallback timer -> single GET to /api/themes/css?scope=pane with UI + token headers.
    pane.flushTimers(150);
    await new Promise((r) => setTimeout(r, 0));

    expect(pane.fetchCalls).toHaveLength(1);
    expect(pane.fetchCalls[0]?.url).toBe('/api/themes/css?scope=pane');
    expect(pane.fetchCalls[0]?.headers?.['X-AgyTheme-UI']).toBe('1');
    expect(pane.fetchCalls[0]?.headers?.['x-sidecar-token']).toBe('tok-secret-1');
    expect(pane.dom.htmlEl.getAttribute('data-ag-theme')).toBe('washi');
    expect(pane.dom.htmlEl.getAttribute('data-ag-theme-mode')).toBe('dark');
    expect(pane.dom.bodyEl.classList.contains('dark')).toBe(true);
    expect(pane.dom.byId.get('ag-theme-pack')?.textContent).toContain('--ag-dk-bar-radius: 4px');
  });

  test('host-first agytheme:theme and agytheme:state cancel or override stale bootInitialTheme fetches', async () => {
    // 1. Host agytheme:theme arriving before 150ms cancels bootThemeTimer completely.
    const hostFirst = bootPane({
      fetchHandler: async (url) => ({
        ok: true,
        headers: { 'X-AgyTheme-Theme': 'eclipse', 'X-AgyTheme-Preset': 'light' },
        text: url.includes('theme=eclipse') ? 'html[data-ag-theme="eclipse"] { --eclipse-pane: 1; }' : ''
      })
    });
    hostFirst.sendHostMessage({ type: 'agytheme:theme', theme: 'eclipse', mode: 'dark', css: '' });
    hostFirst.flushTimers(150);
    await new Promise((r) => setTimeout(r, 0));

    expect(hostFirst.fetchCalls.some((c) => c.url === '/api/themes/css?scope=pane')).toBe(false);
    expect(hostFirst.fetchCalls.map((c) => c.url)).toEqual(['/api/themes/css?theme=eclipse&scope=pane']);
    expect(hostFirst.dom.htmlEl.getAttribute('data-ag-theme')).toBe('eclipse');
    expect(hostFirst.dom.htmlEl.getAttribute('data-ag-theme-mode')).toBe('dark');

    // 2. Stale in-flight bootInitialTheme fetch resolving AFTER host agytheme:theme is ignored.
    let resolveStaleBoot!: (res: PaneFetchRes) => void;
    const racePane = bootPane({
      fetchHandler: (url) => {
        if (url === '/api/themes/css?scope=pane') {
          return new Promise<PaneFetchRes>((res) => { resolveStaleBoot = res; });
        }
        return Promise.resolve({
          ok: true,
          text: 'html[data-ag-theme="monolith"] { --monolith-pane: 1; }'
        });
      }
    });
    racePane.flushTimers(150);
    expect(racePane.fetchCalls[0]?.url).toBe('/api/themes/css?scope=pane');

    racePane.sendHostMessage({ type: 'agytheme:theme', theme: 'monolith', mode: 'light', css: '' });
    await new Promise((r) => setTimeout(r, 0));
    expect(racePane.dom.htmlEl.getAttribute('data-ag-theme')).toBe('monolith');
    expect(racePane.dom.byId.get('ag-theme-pack')?.textContent).toContain('--monolith-pane: 1');

    // Now resolve the older bootInitialTheme request with stale washi/dark headers -> must not clobber monolith/light.
    resolveStaleBoot({
      ok: true,
      headers: { 'X-AgyTheme-Theme': 'washi', 'X-AgyTheme-Preset': 'dark' },
      text: 'html[data-ag-theme="washi"] { --stale-washi: 1; }'
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(racePane.dom.htmlEl.getAttribute('data-ag-theme')).toBe('monolith');
    expect(racePane.dom.htmlEl.getAttribute('data-ag-theme-mode')).toBe('light');
    expect(racePane.dom.byId.get('ag-theme-pack')?.textContent).toContain('--monolith-pane: 1');
    expect(racePane.dom.byId.get('ag-theme-pack')?.textContent).not.toContain('--stale-washi');

    // 3. Host agytheme:state mode pins modeFromHost so bootInitialTheme preset cannot overwrite host mode.
    const stateFirst = bootPane({
      fetchHandler: async () => ({
        ok: true,
        headers: { 'X-AgyTheme-Theme': 'washi', 'X-AgyTheme-Preset': 'light' },
        text: 'html[data-ag-theme="washi"] { --washi-pane: 1; }'
      })
    });
    stateFirst.sendHostMessage({ type: 'agytheme:state', cid: '', theme: 'dark', snap: null });
    stateFirst.flushTimers(150);
    await new Promise((r) => setTimeout(r, 0));
    expect(stateFirst.dom.htmlEl.getAttribute('data-ag-theme-mode')).toBe('dark');
    expect(stateFirst.dom.htmlEl.getAttribute('data-ag-theme')).toBe('washi');
  });

  test('isHostCraftCss rejects polluted host craft CSS while accepting clean TokenCSS fallback', async () => {
    const pane = bootPane({
      fetchHandler: async () => ({ ok: false, status: 503, text: '' })
    });

    // Host CraftCSS selectors must be rejected from #ag-theme-pack.
    pane.sendHostMessage({
      type: 'agytheme:theme',
      theme: 'washi',
      mode: 'light',
      css: 'html[data-ag-theme="washi"] .surface-composer { border: 1px solid red; }'
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(pane.dom.byId.get('ag-theme-pack')?.textContent || '').toBe('');

    pane.sendHostMessage({
      type: 'agytheme:theme',
      theme: '',
      mode: 'light',
      css: 'html[data-ag-theme="washi"] svg[data-ag-icon="pin"] { opacity: 0; }'
    });
    expect(pane.dom.byId.get('ag-theme-pack')?.textContent || '').toBe('');

    // Clean TokenCSS fallback is accepted when /api/themes/css fails.
    pane.sendHostMessage({
      type: 'agytheme:theme',
      theme: 'eclipse',
      mode: 'dark',
      css: 'html[data-ag-theme="eclipse"] { --background: #080A0F; }'
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(pane.dom.byId.get('ag-theme-pack')?.textContent).toContain('--background: #080A0F');
  });

  test('renderSafeNoteHtml prevents XSS innerHTML injection, allowlists noteClass, and rejects remote origins', () => {
    const pane = bootPane();
    const alertEl = pane.dom.byId.get('ag-dock-alert')!;
    const headerEl = pane.dom.byId.get('ag-dock-header')!;
    expect(alertEl).toBeDefined();

    // Remote origin message is completely rejected even when source === window.parent.
    pane.sendHostMessage(
      {
        type: 'agytheme:state',
        cid: 'cid-evil',
        theme: 'dark',
        snap: { noteClass: 'is-visible is-error', noteHtml: '<strong>evil</strong>' }
      },
      'https://attacker.example'
    );
    expect(pane.dom.htmlEl.getAttribute('data-ag-theme-mode')).toBe('light');
    expect(headerEl.hidden).toBe(true);
    expect(alertEl.textContent).toBe('');

    // Allowed host origin sanitizes noteClass and builds DOM safely with zero innerHTML writes.
    const writesBefore = alertEl.innerHtmlWrites;
    pane.sendHostMessage(
      {
        type: 'agytheme:state',
        cid: '',
        theme: 'light',
        snap: {
          noteClass: 'is-visible evil-class is-error "onclick=1"',
          noteHtml:
            '<span class="ag-tt-note-row evil-span" onclick="alert(1)"><strong>等待响应</strong> ' +
            '<img src=x onerror=alert(1)><script>globalThis.__xss=1</script>' +
            '<code>&lt;model&gt;</code><br><span class="ag-tt-note-sub">超过 60 秒</span></span>'
        }
      },
      'vscode-file://vscode-app'
    );

    expect(alertEl.innerHtmlWrites).toBe(writesBefore);
    expect(headerEl.hidden).toBe(false);
    expect(alertEl.className).toBe('ag-dk-alert ag-tt-wait-note is-visible is-error');
    expect(alertEl.querySelectorAll('script')).toHaveLength(0);
    expect(alertEl.querySelectorAll('img')).toHaveLength(0);

    const rowSpan = alertEl.querySelector('span.ag-tt-note-row');
    expect(rowSpan).not.toBeNull();
    expect(rowSpan?.className).toBe('ag-tt-note-row');
    expect(rowSpan?.getAttribute('onclick')).toBeNull();
    expect(alertEl.querySelector('strong')?.textContent).toBe('等待响应');
    expect(alertEl.querySelector('code')?.textContent).toBe('<model>');
    expect(alertEl.querySelector('span.ag-tt-note-sub')?.textContent).toBe('超过 60 秒');
    expect(alertEl.querySelectorAll('br')).toHaveLength(1);
  });

  test('applyState mode switch triggers repaintChartsForTheme even without new payload or prefs', () => {
    const cid = '11111111-2222-3333-4444-555555555555';
    const pane = bootPane();

    pane.sendHostMessage({
      type: 'agytheme:state',
      cid,
      theme: 'light',
      snap: null,
      payload: sampleMetricsPayload(cid, 'sig-a')
    });
    pane.flushRafs();
    pane.resetComputedStyleReads();
    const pendingBefore = pane.rafs.filter((r) => !r.cancelled).length;
    expect(pendingBefore).toBe(0);

    // Mode-only agytheme:state switch (no payload, no prefsChanged) must still schedule repaintChartsForTheme().
    pane.setBarRadius('6px');
    pane.sendHostMessage({
      type: 'agytheme:state',
      cid,
      theme: 'dark',
      snap: null
    });
    expect(pane.dom.htmlEl.getAttribute('data-ag-theme-mode')).toBe('dark');
    expect(pane.rafs.filter((r) => !r.cancelled).length).toBeGreaterThan(0);

    pane.flushRafs();
    expect(pane.getComputedStyleReads()).toBeGreaterThan(0);
  });

  test('SSE replaced eviction closes active EventSource and reconnects when pane becomes active again', () => {
    const cid = '22222222-3333-4444-5555-666666666666';
    const pane = bootPane({ search: `?conversationId=${cid}` });

    expect(pane.eventSources).toHaveLength(1);
    const es1 = pane.eventSources[0]!;
    expect(es1.url).toContain(`/api/metrics/stream?cid=${cid}`);
    expect(es1.closed).toBe(false);

    // Heartbeat ping posts agytheme:hb to host.
    es1.emit('ping');
    expect(pane.postedToHost).toContainEqual({ type: 'agytheme:hb' });

    // Server eviction ('replaced') closes the stream cleanly without tight reconnect loops.
    es1.emit('replaced');
    expect(es1.closed).toBe(true);
    expect(pane.eventSources).toHaveLength(1);

    // Focusing the pane later re-establishes a fresh SSE stream.
    pane.win.dispatchEvent({ type: 'focus' });
    expect(pane.eventSources).toHaveLength(2);
    expect(pane.eventSources[1]!.closed).toBe(false);
  });

  test('pagehide cleans up SSE stream, ResizeObservers, RAFs, and timers', () => {
    const cid = '33333333-4444-5555-6666-777777777777';
    const pane = bootPane({ search: `?conversationId=${cid}` });

    // Mount metrics so chartRo attaches, plus trigger focus timer and theme repaint RAF.
    pane.sendHostMessage({
      type: 'agytheme:state',
      cid,
      theme: 'dark',
      snap: null,
      payload: sampleMetricsPayload(cid, 'sig-teardown')
    });
    pane.sendHostMessage({ type: 'agytheme:focus', sec: 'ctx' });

    const bootTimer = pane.timers.find((t) => t.ms === 150 && !t.cleared);
    const focusTimer = pane.timers.find((t) => t.ms === 45 && !t.cleared);
    const pendingRafsBefore = pane.rafs.filter((r) => !r.cancelled);
    expect(bootTimer).toBeDefined();
    expect(focusTimer).toBeDefined();
    expect(pendingRafsBefore.length).toBeGreaterThan(0);
    expect(pane.eventSources[0]!.closed).toBe(false);
    expect(pane.resizeObservers.length).toBeGreaterThanOrEqual(2);
    expect(pane.resizeObservers.every((ro) => !ro.disconnected)).toBe(true);

    pane.win.dispatchEvent({ type: 'pagehide' });

    expect(pane.eventSources[0]!.closed).toBe(true);
    expect(bootTimer!.cleared).toBe(true);
    expect(focusTimer!.cleared).toBe(true);
    expect(pane.rafs.every((r) => r.cancelled)).toBe(true);
    expect(pane.resizeObservers.every((ro) => ro.disconnected)).toBe(true);
  });
});

describe('core/studio/studio.js behavioral suite', () => {
  type TimerEntry = { id: number; ms: number; cb: () => void; cleared: boolean };
  type IntervalEntry = { id: number; ms: number; cb: () => void; cleared: boolean };
  type RafEntry = { id: number; cb: (ts: number) => void; cancelled: boolean };

  const SAMPLE_THEMES = [
    {
      id: 'washi',
      name: '宣墨',
      description: '宋瓷宣纸',
      order: 1,
      accent: { dark: '#F67D62', light: '#B03016' },
      swatches: { dark: ['#141417', '#1C1B20', '#24232A', '#F67D62'], light: ['#ECE6DA', '#FAF7F0', '#FFFFFF', '#B03016'] }
    },
    {
      id: 'eclipse',
      name: '星空',
      description: '暗蚀深空',
      order: 2,
      accent: { dark: '#F2C97D', light: '#C48A18' },
      swatches: { dark: ['#080A0F', '#10131B', '#181D28', '#F2C97D'], light: ['#E7EBF1', '#F8F9FB', '#FFFFFF', '#C48A18'] }
    },
    {
      id: 'monolith',
      name: '印象厚涂',
      description: '日光花园',
      order: 3,
      accent: { dark: '#F25547', light: '#D93629' },
      swatches: { dark: ['#090C13', '#111622', '#1A2031', '#F25547'], light: ['#EAE4DA', '#FAF8F4', '#FFFFFF', '#D93629'] }
    },
    {
      id: 'classic',
      name: '原生纯净',
      description: '克制中性',
      order: 4,
      accent: { dark: '#4C8DFF', light: '#1A6AE8' },
      swatches: { dark: ['#0E0F12', '#15161A', '#1E2026', '#4C8DFF'], light: ['#EBECEF', '#F9FAFB', '#FFFFFF', '#1A6AE8'] }
    }
  ];

  function makeOpenStudioPayload(overrides: Record<string, any> = {}) {
    const baseSettings = {
      version: '0.4.0',
      rollbackAvailable: false,
      config: {
        theme: 'washi',
        preset: 'light',
        autoUpdate: false,
        telemetryLayout: 'compact',
        telemetryCacheMode: 'session',
        dynamicBackground: true,
        modules: { theme: true, i18n: true, metrics: true, zoomShortcuts: true, customCss: true, customJs: true }
      },
      themes: SAMPLE_THEMES,
      update: { phase: 'idle', currentVersion: '0.4.0' }
    };
    return {
      tab: 'gallery',
      ...overrides,
      settings: { ...baseSettings, ...(overrides.settings || {}) },
      doctor: overrides.doctor ?? { ok: true, summary: '运行正常', cdpReachable: true },
      themeCss: overrides.themeCss ?? 'html[data-ag-theme="washi"] { --st-accent: #B03016; }'
    };
  }

  function createStudioHarness(opts: {
    noSdk?: boolean;
    metaVersion?: string;
    hostTheme?: 'light' | 'dark';
    connectReject?: Error;
    initialToolResult?: Record<string, unknown> | null;
    callToolHandler?: (name: string, args: Record<string, unknown>) => Promise<Record<string, unknown>>;
    enableWebGL?: boolean;
    sceneHooks?: Record<string, (ctx: any) => unknown>;
  } = {}) {
    let glLost = false;
    let glLoseContextCalls = 0;
    let glDraws = 0;
    let arch2dRectDraws = 0;
    let glCanvasRef: MiniDomNode | null = null;
    const canvasBlits = new Map<MiniDomNode, Array<{ kind: string; modeTag?: string }>>();

    const createMock2d = (canvas: MiniDomNode) => ({
      fillStyle: '',
      strokeStyle: '',
      lineWidth: 1,
      lineCap: 'butt',
      lineJoin: 'miter',
      shadowColor: '',
      shadowBlur: 0,
      shadowOffsetY: 0,
      save() {},
      restore() {},
      beginPath() {},
      closePath() {},
      moveTo() {},
      lineTo() {},
      arcTo() {},
      arc() {},
      fill() {},
      stroke() {},
      fillRect() {
        arch2dRectDraws++;
        canvas.__agArch2d = true;
      },
      createRadialGradient: () => ({ addColorStop() {} }),
      drawImage(src: MiniDomNode) {
        if (src.__agRenderTag) canvas.__agRenderTag = src.__agRenderTag;
        if (src.__agArch2d) canvas.__agArch2d = true;
        const list = canvasBlits.get(canvas) || [];
        list.push({
          kind: src.__agArch2d ? 'arch2d' : 'webgl',
          modeTag: src.__agRenderTag
        });
        canvasBlits.set(canvas, list);
      }
    });

    const createMockGl = (canvas: MiniDomNode) => {
      glCanvasRef = canvas;
      let lastDark = 0;
      const glObj: Record<string, any> = {
        ARRAY_BUFFER: 1,
        STATIC_DRAW: 2,
        FLOAT: 3,
        TRIANGLES: 4,
        TEXTURE0: 100,
        TEXTURE_2D: 5,
        FRAMEBUFFER: 6,
        isContextLost: () => glLost,
        getExtension: (name: string) => {
          if (name === 'WEBGL_lose_context') {
            return { loseContext: () => { glLoseContextCalls++; glLost = true; } };
          }
          return null;
        },
        createVertexArray: () => ({}),
        bindVertexArray() {},
        deleteVertexArray() {},
        createBuffer: () => ({}),
        bindBuffer() {},
        bufferData() {},
        deleteBuffer() {},
        enableVertexAttribArray() {},
        vertexAttribPointer() {},
        viewport() {},
        useProgram() {},
        uniform2f() {},
        uniform1f(loc: { name?: string } | null, v: number) {
          if (loc && loc.name === 'uDark') lastDark = v;
        },
        uniform1i() {},
        activeTexture() {},
        bindTexture() {},
        deleteTexture() {},
        bindFramebuffer() {},
        drawArrays() {
          glDraws++;
          canvas.__agRenderTag = lastDark === 1 ? 'dark' : 'light';
          canvas.__agArch2d = false;
        }
      };
      return glObj;
    };

    const dom = createMiniDom({
      onCanvasContext(canvas, kind) {
        if (kind === 'webgl2') {
          if (opts.enableWebGL === false || glLost) return null;
          return createMockGl(canvas);
        }
        return createMock2d(canvas);
      }
    });

    if (opts.metaVersion) {
      const meta = dom.createElement('meta');
      meta.setAttribute('name', 'ag-version');
      meta.setAttribute('content', opts.metaVersion);
      dom.headEl.appendChild(meta);
    }

    const timers: TimerEntry[] = [];
    const intervals: IntervalEntry[] = [];
    const rafs: RafEntry[] = [];
    const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [];
    const appCtorCalls: Array<{ info: unknown; caps: unknown; opts: unknown }> = [];
    let appInstance: any = null;
    let nextTimerId = 1;
    let nextIntervalId = 1;
    let nextRafId = 1;

    class MockApp {
      onteardown: (() => Promise<Record<string, unknown>>) | null = null;
      ontoolinput: ((p: unknown) => void) | null = null;
      ontoolresult: ((r: unknown) => void) | null = null;
      onhostcontextchanged: ((c: unknown) => void) | null = null;
      constructor(info: unknown, caps: unknown, options: unknown) {
        appCtorCalls.push({ info, caps, opts: options });
        appInstance = this;
      }
      async connect() {
        if (opts.connectReject) throw opts.connectReject;
        if (opts.initialToolResult !== null && opts.initialToolResult !== undefined && this.ontoolresult) {
          this.ontoolresult(opts.initialToolResult);
        }
      }
      getHostContext() {
        return { theme: opts.hostTheme || 'light' };
      }
      async callServerTool(req: { name: string; arguments: Record<string, unknown> }) {
        toolCalls.push(req);
        if (opts.callToolHandler) {
          return opts.callToolHandler(req.name, req.arguments);
        }
        return { structuredContent: {} };
      }
    }

    const mockGlCore = {
      createKit: () => ({}),
      supportsStaticFloat: () => false,
      linkProgram: (_g: unknown, frag: string) => ({ p: { frag }, loc: Object.create(null) }),
      programReady: () => true,
      uniformLoc: (_g: unknown, entry: { loc: Record<string, { name: string }> }, name: string) => {
        if (!entry.loc[name]) entry.loc[name] = { name };
        return entry.loc[name];
      },
      deleteEntry() {},
      uploadTo: () => ({})
    };

    const winListeners = new Map<string, ListenerFn[]>();
    const win: Record<string, any> = {
      __AG_MCP_APP_SDK__: opts.noSdk ? undefined : { App: MockApp },
      __AG_LIVE_SCENE_CORE__: mockGlCore,
      __AG_STUDIO_SCENE_HOOKS__: opts.sceneHooks || {},
      matchMedia: () => ({ matches: opts.hostTheme === 'dark' }),
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      addEventListener(type: string, fn: ListenerFn) {
        const list = winListeners.get(type) || [];
        list.push(fn);
        winListeners.set(type, list);
      },
      removeEventListener(type: string, fn: ListenerFn) {
        const list = winListeners.get(type);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx !== -1) list.splice(idx, 1);
      },
      dispatchEvent(ev: Record<string, unknown>) {
        for (const fn of [...(winListeners.get(String(ev.type || '')) || [])]) fn(ev);
      }
    };

    const setTimeoutMock = (cb: () => void, ms = 0) => {
      const rec: TimerEntry = { id: nextTimerId++, ms, cb, cleared: false };
      timers.push(rec);
      return rec.id;
    };
    const clearTimeoutMock = (id: number) => {
      const rec = timers.find((t) => t.id === id);
      if (rec) rec.cleared = true;
    };
    const setIntervalMock = (cb: () => void, ms = 0) => {
      const rec: IntervalEntry = { id: nextIntervalId++, ms, cb, cleared: false };
      intervals.push(rec);
      return rec.id;
    };
    const clearIntervalMock = (id: number) => {
      const rec = intervals.find((t) => t.id === id);
      if (rec) rec.cleared = true;
    };
    const rafMock = (cb: (ts: number) => void) => {
      const rec: RafEntry = { id: nextRafId++, cb, cancelled: false };
      rafs.push(rec);
      return rec.id;
    };
    const cancelRafMock = (id: number) => {
      const rec = rafs.find((r) => r.id === id);
      if (rec) rec.cancelled = true;
    };

    const sandbox: Record<string, any> = {
      window: win,
      document: dom.document,
      URL,
      URLSearchParams,
      Map,
      Set,
      WeakMap,
      Object,
      Array,
      String,
      Number,
      Boolean,
      Date,
      Math,
      RegExp,
      Error,
      Promise,
      JSON,
      Float32Array,
      parseInt,
      parseFloat,
      isNaN,
      performance: { now: () => 1000 },
      setTimeout: setTimeoutMock,
      clearTimeout: clearTimeoutMock,
      setInterval: setIntervalMock,
      clearInterval: clearIntervalMock,
      requestAnimationFrame: rafMock,
      cancelAnimationFrame: cancelRafMock,
      console: { log() {}, warn() {}, error() {} }
    };
    vm.createContext(sandbox);
    vm.runInContext(`(function () {\n${STUDIO_JS_SRC}\n})();`, sandbox);

    const drainRenderQueue = (maxSteps = 40) => {
      for (let step = 0; step < maxSteps; step++) {
        const nextRaf = rafs.find((r) => !r.cancelled);
        if (nextRaf) {
          nextRaf.cancelled = true;
          nextRaf.cb(1000 + step * 16);
          continue;
        }
        const nextZeroTimer = timers.find((t) => !t.cleared && t.ms === 0);
        if (nextZeroTimer) {
          nextZeroTimer.cleared = true;
          nextZeroTimer.cb();
          continue;
        }
        break;
      }
    };

    return {
      dom,
      win,
      timers,
      intervals,
      rafs,
      toolCalls,
      appCtorCalls,
      canvasBlits,
      getApp: () => appInstance,
      getGlCanvas: () => glCanvasRef,
      getGlDraws: () => glDraws,
      getArch2dRectDraws: () => arch2dRectDraws,
      getGlLoseContextCalls: () => glLoseContextCalls,
      setGlLost: (v: boolean) => { glLost = v; },
      drainRenderQueue
    };
  }

  test('missing __AG_MCP_APP_SDK__ shows MCP environment empty state cleanly', () => {
    const studio = createStudioHarness({ noSdk: true });
    expect(studio.dom.byId.get('ag-st-grid')?.textContent).toBe('未检测到 MCP App 运行环境');
  });

  test('connect() rejection shows disconnected empty state cleanly', async () => {
    const studio = createStudioHarness({ connectReject: new Error('stdio pipe broken') });
    await new Promise((r) => setTimeout(r, 0));
    expect(studio.dom.byId.get('ag-st-grid')?.textContent).toBe('未连接到本地服务');
  });

  test('ontoolresult with isError: true surfaces error toast without hydrating', async () => {
    const studio = createStudioHarness({
      initialToolResult: {
        isError: true,
        content: [{ type: 'text', text: JSON.stringify({ error: '读取主题列表失败' }) }]
      }
    });
    await new Promise((r) => setTimeout(r, 0));

    const toast = studio.dom.byId.get('ag-st-toast')!;
    expect(toast.textContent).toBe('读取主题列表失败');
    expect(toast.classList.contains('is-on')).toBe(true);
    expect(toast.classList.contains('is-err')).toBe(true);
  });

  test('reads <meta name="ag-version"> and constructs App with { autoResize: false }', async () => {
    const studio = createStudioHarness({
      metaVersion: '1.9.4',
      initialToolResult: { structuredContent: makeOpenStudioPayload() }
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(studio.appCtorCalls).toHaveLength(1);
    expect(studio.appCtorCalls[0]?.info).toEqual({ name: 'AgyTheme Studio', version: '1.9.4' });
    expect(studio.appCtorCalls[0]?.opts).toEqual({ autoResize: false });
  });

  test('per-card light/dark thumbnail toggles resubscribe canvas cleanly and prevent async light/dark clobber', async () => {
    let washiRequestSync: (() => void) | null = null;
    const studio = createStudioHarness({
      hostTheme: 'light',
      enableWebGL: true,
      sceneHooks: {
        washi: (ctx: any) => {
          const api = ctx.createLiveScene(ctx, {
            id: 'washi',
            fragment: (m: string) => `void main() { /* ${m} */ }`,
            build: () => ({ tex: {}, uni: {} })
          });
          washiRequestSync = api.requestSync;
          return api;
        }
      },
      initialToolResult: { structuredContent: makeOpenStudioPayload() }
    });
    await new Promise((r) => setTimeout(r, 0));

    const washiCard = studio.dom.document.querySelector('.ag-st-card[data-theme-id="washi"]')!;
    expect(washiCard).not.toBeNull();
    const stage = washiCard.querySelector('.ag-st-stage')!;
    const mainCanvas = washiCard.querySelector('.ag-st-stage-canvas')!;
    const subEl = washiCard.querySelector('.ag-st-card-sub')!;
    const lightBtn = washiCard.querySelector('button[data-thumb-mode="light"]')!;
    const darkBtn = washiCard.querySelector('button[data-thumb-mode="dark"]')!;
    const lightThumbCanvas = lightBtn.querySelector('canvas')!;

    expect(stage.getAttribute('data-scene-mode')).toBe('light');
    expect(lightBtn.getAttribute('aria-pressed')).toBe('true');
    expect(darkBtn.getAttribute('aria-pressed')).toBe('false');

    // Toggle card preview to dark mode via its thumbnail button.
    darkBtn.dispatchEvent({ type: 'click' });
    expect(stage.getAttribute('data-scene-mode')).toBe('dark');
    expect(darkBtn.getAttribute('aria-pressed')).toBe('true');
    expect(lightBtn.getAttribute('aria-pressed')).toBe('false');
    expect(subEl.textContent).toBe('古卷泼墨 · 松烟流金');

    // Drain initial render queue -> mainCanvas gets dark artwork (never overwritten by light).
    studio.drainRenderQueue();
    const mainBlitsAfterSwitch = studio.canvasBlits.get(mainCanvas) || [];
    expect(mainBlitsAfterSwitch.length).toBeGreaterThan(0);
    expect(mainBlitsAfterSwitch[mainBlitsAfterSwitch.length - 1]?.modeTag).toBe('dark');

    // Simulate async Washi WOFF2 font load calling hookApi.requestSync() -> re-renders washi:light.
    // Because mainCanvas unsubscribed from washi:light on toggle, it must NOT be clobbered with light pixels!
    mainBlitsAfterSwitch.length = 0;
    const lightThumbBlits = studio.canvasBlits.get(lightThumbCanvas) || [];
    lightThumbBlits.length = 0;
    expect(washiRequestSync).not.toBeNull();
    washiRequestSync!();
    studio.drainRenderQueue();

    expect(lightThumbBlits.some((b) => b.modeTag === 'light')).toBe(true);
    expect(mainBlitsAfterSwitch).toHaveLength(0);
  });

  test('StudioSceneEngine falls back to renderArchitecturalCanvas when WebGL2 is unavailable or webglcontextlost fires', async () => {
    // 1. WebGL2 unavailable from start -> Canvas2D architectural fallback renders ready canvases.
    const noGlStudio = createStudioHarness({
      enableWebGL: false,
      sceneHooks: {
        washi: (ctx: any) =>
          ctx.createLiveScene(ctx, {
            id: 'washi',
            fragment: () => 'void main() {}',
            build: () => ({ tex: {}, uni: {} })
          })
      },
      initialToolResult: { structuredContent: makeOpenStudioPayload() }
    });
    await new Promise((r) => setTimeout(r, 0));
    noGlStudio.drainRenderQueue();

    const noGlStageCanvas = noGlStudio.dom.document.querySelector('.ag-st-card[data-theme-id="washi"] .ag-st-stage-canvas')!;
    expect(noGlStudio.getGlDraws()).toBe(0);
    expect(noGlStudio.getArch2dRectDraws()).toBeGreaterThan(0);
    expect(noGlStageCanvas.classList.contains('is-ready')).toBe(true);
    expect(noGlStudio.canvasBlits.get(noGlStageCanvas)?.some((b) => b.kind === 'arch2d')).toBe(true);

    // 2. Active WebGL2 context encounters webglcontextlost -> preventDefault() + seamless Canvas2D fallback on next job.
    const lostStudio = createStudioHarness({
      enableWebGL: true,
      sceneHooks: {
        washi: (ctx: any) =>
          ctx.createLiveScene(ctx, {
            id: 'washi',
            fragment: () => 'void main() {}',
            build: () => ({ tex: {}, uni: {} })
          }),
        eclipse: (ctx: any) =>
          ctx.createLiveScene(ctx, {
            id: 'eclipse',
            fragment: () => 'void main() {}',
            build: () => ({ tex: {}, uni: {} })
          })
      },
      initialToolResult: { structuredContent: makeOpenStudioPayload() }
    });
    await new Promise((r) => setTimeout(r, 0));

    // Step queued RAFs (syncAccentContrast + first StudioSceneEngine job) so shared WebGL2 canvas initializes.
    for (let i = 0; i < 6 && lostStudio.getGlDraws() === 0; i++) {
      const r = lostStudio.rafs.find((item) => !item.cancelled);
      if (!r) break;
      r.cancelled = true;
      r.cb(1000 + i * 16);
    }
    expect(lostStudio.getGlDraws()).toBeGreaterThan(0);

    // Dispatch webglcontextlost on shared glCanvas -> marks context lost & falls back to Canvas2D for remaining jobs.
    const glCanvas = lostStudio.getGlCanvas()!;
    let prevented = false;
    glCanvas.dispatchEvent({
      type: 'webglcontextlost',
      preventDefault() { prevented = true; }
    });
    expect(prevented).toBe(true);

    const glDrawsBeforeLoss = lostStudio.getGlDraws();
    // Toggle washi card (already drawn first via WebGL2 in FIFO order) to uncached dark mode so post-loss renders exercise Canvas2D fallback on both cards.
    lostStudio.dom.document
      .querySelector('.ag-st-card[data-theme-id="washi"] button[data-thumb-mode="dark"]')!
      .dispatchEvent({ type: 'click' });
    lostStudio.drainRenderQueue();
    expect(lostStudio.getGlDraws()).toBe(glDrawsBeforeLoss);
    const washiMainCanvas = lostStudio.dom.document.querySelector('.ag-st-card[data-theme-id="washi"] .ag-st-stage-canvas')!;
    const eclipseMainCanvas = lostStudio.dom.document.querySelector('.ag-st-card[data-theme-id="eclipse"] .ag-st-stage-canvas')!;
    expect(washiMainCanvas.classList.contains('is-ready')).toBe(true);
    expect(lostStudio.canvasBlits.get(washiMainCanvas)?.some((b) => b.kind === 'arch2d')).toBe(true);
    expect(eclipseMainCanvas.classList.contains('is-ready')).toBe(true);
    expect(lostStudio.canvasBlits.get(eclipseMainCanvas)?.some((b) => b.kind === 'arch2d')).toBe(true);
  });

  test('selectTheme delays data-ag-theme flip on uncached switch and rolls back cleanly on studio_save_settings error', async () => {
    let resolveSave!: (res: Record<string, unknown>) => void;
    let rejectSave!: (err: Error) => void;
    let saveMode: 'defer-ok' | 'reject' = 'defer-ok';

    const studio = createStudioHarness({
      initialToolResult: { structuredContent: makeOpenStudioPayload() },
      callToolHandler: (name, args) => {
        if (name === 'studio_save_settings') {
          if (saveMode === 'defer-ok') {
            return new Promise((res) => { resolveSave = res; });
          }
          return new Promise((_res, rej) => { rejectSave = rej; });
        }
        if (name === 'studio_get_theme_css') {
          return Promise.resolve({ structuredContent: { css: `html[data-ag-theme="${args.theme}"] { --fetched: 1; }` } });
        }
        return Promise.resolve({ structuredContent: {} });
      }
    });
    await new Promise((r) => setTimeout(r, 0));

    expect(studio.dom.htmlEl.getAttribute('data-ag-theme')).toBe('washi');
    const eclipseCard = studio.dom.document.querySelector('.ag-st-card[data-theme-id="eclipse"]')!;
    const monolithCard = studio.dom.document.querySelector('.ag-st-card[data-theme-id="monolith"]')!;

    // 1. Clicking uncached 'eclipse' updates card active badge but delays data-ag-theme flip until themeCss arrives.
    eclipseCard.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 0));
    expect(eclipseCard.getAttribute('data-active')).toBe('true');
    expect(studio.dom.htmlEl.getAttribute('data-ag-theme')).toBe('washi');

    resolveSave({
      structuredContent: {
        ...makeOpenStudioPayload().settings,
        config: { ...makeOpenStudioPayload().settings.config, theme: 'eclipse' },
        themeCss: 'html[data-ag-theme="eclipse"] { --st-accent: #F2C97D; }'
      }
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(studio.dom.htmlEl.getAttribute('data-ag-theme')).toBe('eclipse');
    expect(studio.dom.byId.get('ag-theme-pack')?.textContent).toContain('--st-accent: #F2C97D');

    // 2. Failing studio_save_settings rolls back active card, data-ag-theme, CSS, and displays error toast.
    saveMode = 'reject';
    monolithCard.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 0));
    expect(monolithCard.getAttribute('data-active')).toBe('true');

    rejectSave(new Error('写入配置失败'));
    await new Promise((r) => setTimeout(r, 0));

    expect(studio.dom.htmlEl.getAttribute('data-ag-theme')).toBe('eclipse');
    expect(eclipseCard.getAttribute('data-active')).toBe('true');
    expect(monolithCard.getAttribute('data-active')).toBe('false');
    expect(studio.dom.byId.get('ag-theme-pack')?.textContent).toContain('--st-accent: #F2C97D');
    const toast = studio.dom.byId.get('ag-st-toast')!;
    expect(toast.textContent).toBe('写入配置失败');
    expect(toast.classList.contains('is-err')).toBe(true);
  });

  test('studio_rollback requires two-step confirmation, updates version, clears stale error, and shows 已回滚', async () => {
    const studio = createStudioHarness({
      initialToolResult: {
        structuredContent: makeOpenStudioPayload({
          settings: {
            version: '0.4.0',
            rollbackAvailable: true,
            update: {
              phase: 'error',
              currentVersion: '0.4.0',
              error: '上次下载校验失败',
              message: '旧更新消息'
            }
          }
        })
      },
      callToolHandler: async (name) => {
        if (name === 'studio_rollback') {
          return {
            structuredContent: {
              ok: true,
              version: '0.3.9',
              prevVersion: '0.4.0',
              restoredTo: '0.3.9',
              metadataSynced: true
            }
          };
        }
        return { structuredContent: {} };
      }
    });
    await new Promise((r) => setTimeout(r, 0));

    const rbBtn = studio.dom.byId.get('ag-st-rb-btn')!;
    const verEl = studio.dom.byId.get('ag-st-ver')!;
    const updNote = studio.dom.byId.get('ag-st-upd-note')!;

    expect(rbBtn.style.display).toBe('inline-flex');
    expect(rbBtn.textContent).toBe('回滚');
    expect(verEl.textContent).toBe('v0.4.0');
    expect(updNote.textContent).toBe('上次下载校验失败');
    expect(updNote.classList.contains('is-err')).toBe(true);

    // Step 1: First click enters confirmation state without calling studio_rollback.
    rbBtn.dispatchEvent({ type: 'click' });
    expect(studio.toolCalls.some((c) => c.name === 'studio_rollback')).toBe(false);
    expect(rbBtn.textContent).toBe('确认回滚？');
    expect(rbBtn.classList.contains('is-confirm')).toBe(true);

    // Step 2: Second click invokes studio_rollback, updates version, hides rollback button, clears error, shows 已回滚.
    rbBtn.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 0));

    expect(studio.toolCalls.filter((c) => c.name === 'studio_rollback')).toHaveLength(1);
    expect(verEl.textContent).toBe('v0.3.9');
    expect(rbBtn.style.display).toBe('none');
    expect(updNote.textContent).toBe('已回滚');
    expect(updNote.classList.contains('is-err')).toBe(false);
  });

  test('app.onteardown clears all timers, polling intervals, RAFs, and releases WebGL2 context', async () => {
    const studio = createStudioHarness({
      enableWebGL: true,
      sceneHooks: {
        washi: (ctx: any) =>
          ctx.createLiveScene(ctx, {
            id: 'washi',
            fragment: () => 'void main() {}',
            build: () => ({ tex: {}, uni: {} })
          })
      },
      initialToolResult: {
        structuredContent: makeOpenStudioPayload({
          settings: {
            version: '0.4.0',
            rollbackAvailable: true,
            update: { phase: 'downloading', currentVersion: '0.4.0', latestVersion: '0.5.0', percent: 40 }
          }
        })
      }
    });
    await new Promise((r) => setTimeout(r, 0));

    // Step queued RAFs until StudioSceneEngine allocates the shared WebGL2 context, plus arm rollbackTimer.
    for (let i = 0; i < 20 && studio.getGlDraws() === 0; i++) {
      const r = studio.rafs.find((item) => !item.cancelled);
      if (!r) break;
      r.cancelled = true;
      r.cb(1000 + i * 16);
    }
    expect(studio.getGlDraws()).toBeGreaterThan(0);
    studio.dom.byId.get('ag-st-rb-btn')!.dispatchEvent({ type: 'click' });

    // Trigger a toast error so toastTimer is also armed.
    studio.getApp().ontoolresult({ isError: true, content: [{ type: 'text', text: '临时提示' }] });

    expect(studio.intervals.some((i) => !i.cleared)).toBe(true);
    expect(studio.timers.some((t) => !t.cleared)).toBe(true);
    expect(studio.getGlLoseContextCalls()).toBe(0);

    const app = studio.getApp();
    expect(typeof app.onteardown).toBe('function');
    const res = await app.onteardown();
    expect(res).toEqual({});

    expect(studio.intervals.every((i) => i.cleared)).toBe(true);
    expect(studio.timers.every((t) => t.cleared)).toBe(true);
    expect(studio.rafs.every((r) => r.cancelled)).toBe(true);
    expect(studio.getGlLoseContextCalls()).toBe(1);
  });

  test('top bar renders single master switch on Windows/Linux and 3-way fused control with floating tooltips on macOS', async () => {
    const winCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const baseWin = makeOpenStudioPayload();
    const winStudio = createStudioHarness({
      initialToolResult: {
        structuredContent: {
          ...baseWin,
          settings: {
            ...baseWin.settings,
            platform: 'windows',
            config: { ...baseWin.settings.config, enabled: true }
          }
        }
      },
      callToolHandler: (name, args) => {
        winCalls.push({ name, args });
        if (name === 'studio_save_settings' && typeof args.enabled === 'boolean') {
          return Promise.resolve({
            structuredContent: {
              ...baseWin.settings,
              platform: 'windows',
              config: { ...baseWin.settings.config, enabled: args.enabled }
            }
          });
        }
        return Promise.resolve({ structuredContent: {} });
      }
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(winStudio.dom.byId.get('ag-st-master-darwin')?.hidden).toBe(true);
    expect(winStudio.dom.byId.get('ag-st-master-other')?.hidden).toBe(false);
    winStudio.dom.byId.get('ag-st-master-sw')!.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 0));
    expect(winCalls.some((c) => c.name === 'studio_save_settings' && c.args.enabled === false)).toBe(true);
    expect(winStudio.dom.byId.get('ag-st-theme-notice')?.hidden).toBe(false);

    const calls: Array<{ name: string; args: Record<string, unknown> }> = [];
    const basePayload = makeOpenStudioPayload();
    let currentLaunchMode = 'auto-relaunch';
    let currentEnabled = true;
    const macStudio = createStudioHarness({
      initialToolResult: {
        structuredContent: {
          ...basePayload,
          settings: {
            ...basePayload.settings,
            platform: 'darwin',
            config: { ...basePayload.settings.config, enabled: true, launchMode: 'auto-relaunch' }
          }
        }
      },
      callToolHandler: (name, args) => {
        calls.push({ name, args });
        if (name === 'studio_save_settings' && typeof args.launchMode === 'string') {
          currentLaunchMode = args.launchMode;
          currentEnabled = args.launchMode !== 'off';
          return Promise.resolve({
            structuredContent: {
              ...basePayload.settings,
              platform: 'darwin',
              launcherPath: currentLaunchMode === 'launcher' ? '/Users/test/Applications/Antigravity (AgyTheme).app' : '',
              config: { ...basePayload.settings.config, enabled: currentEnabled, launchMode: currentLaunchMode }
            }
          });
        }
        if (name === 'studio_reveal_launcher') {
          return Promise.resolve({ structuredContent: { ok: true, path: '/Users/test/Applications/Antigravity (AgyTheme).app' } });
        }
        return Promise.resolve({ structuredContent: {} });
      }
    });
    await new Promise((r) => setTimeout(r, 0));

    const masterDarwin = macStudio.dom.byId.get('ag-st-master-darwin')!;
    const masterOther = macStudio.dom.byId.get('ag-st-master-other')!;
    const infoBtn = macStudio.dom.byId.get('ag-st-launch-info-btn')!;
    const tipAll = macStudio.dom.byId.get('ag-st-launch-tip-all')!;
    const launchRec = macStudio.dom.byId.get('ag-st-launch-rec')!;
    const revealBtn = macStudio.dom.byId.get('ag-st-launch-reveal-btn')!;
    const seg = macStudio.dom.document.querySelector('[data-set-seg="launchMode"]')!;
    const launcherBtn = seg.querySelector('button[data-val="launcher"]')!;
    const offBtn = seg.querySelector('button[data-val="off"]')!;

    expect(masterDarwin.hidden).toBe(false);
    expect(masterOther.hidden).toBe(true);
    expect(tipAll.classList.contains('is-show')).toBe(false);
    expect(launchRec.style.display).toBe('inline');
    expect(revealBtn.style.display).toBe('none');

    // Floating hover tooltip on info icon
    infoBtn.dispatchEvent({ type: 'mouseenter' });
    expect(tipAll.classList.contains('is-show')).toBe(true);
    infoBtn.dispatchEvent({ type: 'mouseleave' });
    expect(tipAll.classList.contains('is-show')).toBe(false);

    // Switch to launcher -> hides recommendation tip, shows 定位快捷方式, and invokes studio_reveal_launcher
    seg.dispatchEvent({ type: 'click', target: launcherBtn });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.some((c) => c.name === 'studio_save_settings' && c.args.launchMode === 'launcher')).toBe(true);
    expect(launchRec.style.display).toBe('none');
    expect(revealBtn.style.display).toBe('inline-flex');

    revealBtn.dispatchEvent({ type: 'click' });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.some((c) => c.name === 'studio_reveal_launcher')).toBe(true);

    // Switch to off -> acts as master off switch, hides both tip and 定位快捷方式, shows gallery disabled notice
    seg.dispatchEvent({ type: 'click', target: offBtn });
    await new Promise((r) => setTimeout(r, 0));
    expect(calls.some((c) => c.name === 'studio_save_settings' && c.args.launchMode === 'off')).toBe(true);
    expect(launchRec.style.display).toBe('none');
    expect(revealBtn.style.display).toBe('none');
    expect(macStudio.dom.byId.get('ag-st-theme-notice')?.hidden).toBe(false);
  });
});
