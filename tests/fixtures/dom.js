// The retained tree and React run in Node. This fixture provides the DOM
// operations they use, with deterministic geometry and no browser process.
export function installDOM(t) {
  let document;
  class Node extends EventTarget {
    parentNode = null;
    childNodes = [];
    constructor(type, name) {
      super();
      this.nodeType = type;
      this.nodeName = name;
      this.ownerDocument = document;
    }
    get children() { return this.childNodes.filter(n => n.nodeType === 1); }
    get firstChild() { return this.childNodes[0] || null; }
    get lastChild() { return this.childNodes.at(-1) || null; }
    get isConnected() { return this.getRootNode() === document; }
    getRootNode() { return this.parentNode?.getRootNode() || this; }
    contains(node) { return node === this || this.childNodes.some(child => child.contains(node)); }
    append(...nodes) { for (const node of nodes) this.appendChild(node); }
    appendChild(node) { return this.insertBefore(node, null); }
    insertBefore(node, anchor) {
      node.remove();
      this.childNodes.splice(anchor ? this.childNodes.indexOf(anchor) : this.childNodes.length, 0, node);
      node.parentNode = this;
      return node;
    }
    removeChild(node) {
      if (node.contains(document.activeElement)) document.activeElement = document.body;
      this.childNodes.splice(this.childNodes.indexOf(node), 1);
      node.parentNode = null;
      return node;
    }
    remove() { this.parentNode?.removeChild(this); }
    set textContent(value) {
      for (const child of [...this.childNodes]) child.remove();
      if (value) this.append(document.createTextNode(value));
    }
    get textContent() { return this.childNodes.map(node => node.textContent).join(''); }
    querySelectorAll(selector) {
      const matches = [];
      const visit = node => {
        for (const child of node.children) {
          if (child.matches(selector)) matches.push(child);
          visit(child);
        }
      };
      visit(this);
      return matches;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }
  class Element extends Node {
    attributes = new Map();
    style = {setProperty: (name,value) => { this.style[name] = value; }};
    clientWidth = 800;
    clientHeight = 600;
    scrollTop = 0;
    scrollHeight = 600;
    offsetHeight = 52;
    constructor(name, ns = 'http://www.w3.org/1999/xhtml') {
      super(1, ns.endsWith('xhtml') ? name.toUpperCase() : name);
      this.localName = name;
      this.tagName = this.nodeName;
      this.namespaceURI = ns;
      this.dataset = new Proxy({}, {
        get: (_, key) => this.getAttribute('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase())) ?? undefined,
        set: (_, key, value) => { this.setAttribute('data-' + key.replace(/[A-Z]/g, c => '-' + c.toLowerCase()), value); return true; },
      });
      this.classList = {
        contains: name => this.className.split(/\s+/).includes(name),
        toggle: (name, force = !this.classList.contains(name)) => {
          const next = this.className.split(/\s+/).filter(c => c && c !== name);
          if (force) next.push(name);
          this.className = next.join(' ');
        },
        add: name => this.classList.toggle(name, true),
        remove: name => this.classList.toggle(name, false),
      };
    }
    get id() { return this.getAttribute('id') || ''; }
    set id(value) { this.setAttribute('id', value); }
    get className() { return this.getAttribute('class') || ''; }
    set className(value) { this.setAttribute('class', value); }
    get name() { return this.getAttribute('name') || ''; }
    set name(value) { this.setAttribute('name', value); }
    get disabled() { return this.hasAttribute('disabled'); }
    set disabled(value) { if (value) this.setAttribute('disabled', ''); else this.removeAttribute('disabled'); }
    get hidden() { return this.hasAttribute('hidden'); }
    set hidden(value) { if (value) this.setAttribute('hidden', ''); else this.removeAttribute('hidden'); }
    get type() { return this.getAttribute('type') || ''; }
    set type(value) { this.setAttribute('type', value); }
    get options() { return this.querySelectorAll('option'); }
    get open() { return this.hasAttribute('open'); }
    set open(value) { if (value) this.setAttribute('open', ''); else this.removeAttribute('open'); }
    showModal() { this.open = true; }
    close() { this.open = false; }
    setAttribute(name, value) { this.attributes.set(name, String(value)); }
    setAttributeNS(_ns, name, value) { this.setAttribute(name, value); }
    getAttribute(name) { return this.attributes.get(name) ?? null; }
    hasAttribute(name) { return this.attributes.has(name); }
    removeAttribute(name) { this.attributes.delete(name); }
    focus() { document.activeElement = this; this.onfocus?.(); }
    matches(selector) {
      return selector.split(',').some(branch => {
        const parts = branch.trim().replace(/\s*>\s*/g, ' > ').split(/\s+/);
        const last = parts.pop();
        const excluded = last.match(/:not\(([^)]+)\)$/);
        if (excluded && this.matches(excluded[1])) return false;
        const part = excluded ? last.slice(0, excluded.index) : last;
        if (parts.pop() === '>') {
          if (!this.parentNode?.matches?.(parts.join(' '))) return false;
        } else if (branch.trim().split(/\s+/).length > 1) {
          const ancestor = branch.trim().slice(0, -part.length).trim();
          if (!this.parentNode?.closest?.(ancestor)) return false;
        }
        const simple = part.replace(/\[[^\]]+\]/g, '');
        const tag = simple.match(/^[a-z][\w-]*/i)?.[0];
        const id = simple.match(/#([\w-]+)/)?.[1];
        if (tag && this.localName !== tag || id && this.id !== id) return false;
        for (const [, cls] of simple.matchAll(/\.([\w-]+)/g)) if (!this.classList.contains(cls)) return false;
        for (const [, attr, value] of part.matchAll(/\[([\w-]+)(?:=["']?([^"'\]]+)["']?)?\]/g)) {
          if (!this.hasAttribute(attr) || value !== undefined && this.getAttribute(attr) !== value) return false;
        }
        if (part.includes(':checked') && !this.checked) return false;
        if (part.includes(':first-of-type') && this.parentNode.children.find(n => n.localName === this.localName) !== this) return false;
        return true;
      });
    }
    closest(selector) { return this.matches(selector) ? this : this.parentNode?.closest?.(selector) || null; }
    getBoundingClientRect() {
      const attr = name => Number(this.getAttribute(name));
      let left = 12, top = 20, width = this.clientWidth, height = this.clientHeight;
      if (this.localName === 'rect') [left, top, width, height] = ['x','y','width','height'].map(attr);
      if (this.localName === 'polygon') {
        const points = this.getAttribute('points').split(' ').map(point => point.split(',').map(Number));
        const xs = points.map(([x]) => x), ys = points.map(([, y]) => y);
        left = Math.min(...xs);
        top = Math.min(...ys);
        width = Math.max(...xs) - left;
        height = Math.max(...ys) - top;
      }
      if (this.localName === 'circle') {
        const radius = attr('r');
        [left, top, width, height] = [attr('cx') - radius, attr('cy') - radius, radius * 2, radius * 2];
      }
      return {left, top, width, height, right: left + width, bottom: top + height};
    }
    getClientRects() { return this.hidden ? [] : [this.getBoundingClientRect()]; }
    set innerHTML(markup) {
      this.textContent = '';
      const stack = [this];
      for (const [token, close, name, attrs, empty] of markup.matchAll(/<(\/?)([\w-]+)((?:"[^"]*"|'[^']*'|[^"'<>])*?)(\/?)>|[^<]+/g)) {
        if (!name) { stack.at(-1).append(document.createTextNode(token)); continue; }
        if (close) { stack.pop(); continue; }
        const el = document.createElementNS(this.namespaceURI, name);
        for (const [, key, value] of attrs.matchAll(/([\w:-]+)(?:="([^"]*)")?/g)) el.setAttribute(key, value ?? '');
        stack.at(-1).append(el);
        if (!empty) stack.push(el);
      }
    }
  }

  document = Object.assign(new Node(9, '#document'), {
    createElement: name => new Element(name),
    createElementNS: (ns,name) => new Element(name, ns),
    getElementById: id => document.querySelector('#' + id),
    fonts: {ready: Promise.resolve()},
    hidden: false,
  });
  document.createTextNode = text => {
    const node = new Node(3, '#text');
    Object.defineProperty(node, 'textContent', {get: () => node.nodeValue});
    node.nodeValue = text;
    return node;
  };
  document.documentElement = document.createElement('html');
  document.body = document.createElement('body');
  document.append(document.documentElement);
  document.documentElement.append(document.body);
  document.activeElement = document.body;
  const window = Object.assign(new EventTarget(), {document, HTMLElement: Element, HTMLIFrameElement: class {}});
  document.defaultView = window;
  const values = {
    document, window, visualViewport: null, innerWidth: 1440, innerHeight: 900,
    ResizeObserver: class { observe() {} disconnect() {} },
    requestAnimationFrame: () => 1, cancelAnimationFrame: () => {},
    matchMedia: () => Object.assign(new EventTarget(), {matches: false}),
    getComputedStyle: () => ({getPropertyValue: () => '', display: 'block'}),
  };
  for (const [key, value] of Object.entries(values)) mockGlobal(t, key, value);
  return document;
}

export function mockGlobal(t, key, value) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, key);
  Object.defineProperty(globalThis, key, {configurable: true, writable: true, value});
  t.after(() => descriptor ? Object.defineProperty(globalThis, key, descriptor) : delete globalThis[key]);
}
